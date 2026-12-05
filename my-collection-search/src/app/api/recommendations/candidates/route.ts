/**
 * Recommendation Candidates API
 * GET /api/recommendations/candidates
 *
 * Retrieves candidate tracks from multiple embedding indexes
 * (identity, audio vibe) for recommendation.
 *
 * Query params:
 * - track_id (required): Seed track ID
 * - friend_id (required): Seed track's friend ID
 * - mode (optional, default combined): combined | identity | audio
 * - limit_identity (optional, default 200): Max identity candidates
 * - limit_audio (optional, default 200): Max audio vibe candidates
 * - ivfflat_probes (optional, default 10): Accuracy/speed tradeoff
 * - scope (optional): library | all; omitted, the library's saved setting
 * - library_friend_id (optional): the library `scope=library` keeps to;
 *   defaults to the seed's library
 * - breakdown (optional): attach each candidate's ranking breakdown (#1191);
 *   never reorders or filters
 * - ranker (optional, with breakdown): a preset (default | beatmatcher |
 *   selector), a built-in config (blend | mixable | strict) or a stored
 *   profile id; omitted, the library's active `recommendations` profile
 *
 * Example:
 * GET /api/recommendations/candidates?track_id=123&friend_id=1&limit_identity=300&limit_audio=150
 */

import { NextRequest, NextResponse } from "next/server";
import {
  retrieveCandidates,
  retrieveCandidatesForSeedTracks,
  hasEmbeddings,
  hasEmbeddingsForSeedTracks,
} from "@/lib/recommendation-candidate-retriever";
import { analytics } from "@/lib/analytics/server";
import { settingsService } from "@/server/services/settingsService";
import { attachRankingBreakdown } from "@/server/services/recommendationRankingService";
import { RankingProfileError } from "@/server/services/rankingProfileService";
import {
  recommendationsQuerySchema,
  recommendationsBatchBodySchema,
  recommendationsResponseSchema,
} from "@/api-contract/schemas";
import { resolveRatingViewer } from "@/server/services/trackRatingService";

export async function GET(request: NextRequest) {
  try {
    const parsedQuery = recommendationsQuerySchema.safeParse(
      Object.fromEntries(request.nextUrl.searchParams.entries()),
    );
    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          error: "Invalid recommendation query parameters",
          details: parsedQuery.error.flatten(),
        },
        { status: 400 },
      );
    }

    const {
      track_id,
      friend_id,
      mode,
      limit_identity,
      limit_audio,
      ivfflat_probes,
      scope: requestedScope,
      library_friend_id,
      breakdown,
      ranker,
    } = parsedQuery.data;
    const friendIdNum = friend_id;
    let limitIdentity = limit_identity;
    let limitAudio = limit_audio;
    const ivfflatProbes = ivfflat_probes;

    if (mode === "identity") {
      limitAudio = 0;
    } else if (mode === "audio") {
      limitIdentity = 0;
    }

    // Validate limits
    if (limitIdentity < 0 || limitIdentity > 1000) {
      return NextResponse.json(
        { error: "limit_identity must be between 0 and 1000" },
        { status: 400 },
      );
    }
    if (limitAudio < 0 || limitAudio > 1000) {
      return NextResponse.json(
        { error: "limit_audio must be between 0 and 1000" },
        { status: 400 },
      );
    }

    // Check if seed track has embeddings
    const embeddings = await hasEmbeddings(track_id, friendIdNum);

    if (!embeddings.identity && !embeddings.audio) {
      return NextResponse.json(
        {
          error: "Seed track has no embeddings",
          message: `Track ${track_id} (friend_id: ${friendIdNum}) has neither identity nor audio vibe embeddings. Run backfill first.`,
          embeddings,
        },
        { status: 404 },
      );
    }

    const { scope, libraryFriendId } = await settingsService.resolveRecommendationScope(
      library_friend_id ?? friendIdNum,
      requestedScope,
    );

    // Candidates carry, and rank by, the current profile's ratings (#1283).
    const viewer = await resolveRatingViewer(request);
    const result = await retrieveCandidates(track_id, friendIdNum, {
      limitIdentity,
      limitAudio,
      ivfflatProbes,
      libraryFriendId: libraryFriendId ?? undefined,
      ratingViewerId: viewer.id,
      includeWanted: viewer.include_wanted,
    });
    analytics.track(
      "recommendations_requested",
      { mode, seed_count: 1, result_count: result.candidates.length },
      { request },
    );

    // Add embeddings info to response
    const ranked = breakdown
      ? await attachRankingBreakdown(result, {
          seed: { trackId: track_id, friendId: friendIdNum },
          ranker,
          libraryFriendId: library_friend_id ?? friendIdNum,
          ratingViewerId: viewer.id,
        })
      : result;
    const response = {
      ...ranked,
      seedEmbeddings: embeddings,
      scope,
      libraryFriendId,
    };
    const validated = recommendationsResponseSchema.parse(response);
    return NextResponse.json(validated);
  } catch (error) {
    if (error instanceof RankingProfileError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[Recommendation Candidates] Error:", error);
    return NextResponse.json(
      {
        error: "Failed to retrieve recommendation candidates",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const parsedBody = recommendationsBatchBodySchema.safeParse(await request.json());
    if (!parsedBody.success) {
      return NextResponse.json(
        {
          error: "Invalid recommendation body",
          details: parsedBody.error.flatten(),
        },
        { status: 400 },
      );
    }

    const {
      tracks,
      limit_identity,
      limit_audio,
      ivfflat_probes,
      scope: requestedScope,
      library_friend_id,
      breakdown,
      ranker,
      ranking_config,
      era_year,
    } = parsedBody.data;

    if (limit_identity < 1 || limit_identity > 1000) {
      return NextResponse.json(
        { error: "limit_identity must be between 1 and 1000" },
        { status: 400 },
      );
    }
    if (limit_audio < 1 || limit_audio > 1000) {
      return NextResponse.json(
        { error: "limit_audio must be between 1 and 1000" },
        { status: 400 },
      );
    }

    const seedTracks = tracks.map((track) => ({
      trackId: track.track_id,
      friendId: track.friend_id,
    }));

    const embeddings = await hasEmbeddingsForSeedTracks(seedTracks);
    if (!embeddings.identity && !embeddings.audio) {
      return NextResponse.json(
        {
          error: "No embeddings found for provided seed tracks",
          message: "None of the provided tracks have identity or audio vibe embeddings.",
          embeddings,
        },
        { status: 404 },
      );
    }

    const { scope, libraryFriendId } = await settingsService.resolveRecommendationScope(
      library_friend_id ?? seedTracks[0].friendId,
      requestedScope,
    );

    const viewer = await resolveRatingViewer(request);
    const result = await retrieveCandidatesForSeedTracks(seedTracks, {
      limitIdentity: limit_identity,
      limitAudio: limit_audio,
      ivfflatProbes: ivfflat_probes,
      libraryFriendId: libraryFriendId ?? undefined,
      ratingViewerId: viewer.id,
      includeWanted: viewer.include_wanted,
      eraYear: era_year,
    });
    analytics.track(
      "recommendations_requested",
      {
        mode: "combined",
        seed_count: seedTracks.length,
        result_count: result.candidates.length,
      },
      { request },
    );

    // A batch is a playlist: its candidates are scored against its last track.
    const ranked = breakdown
      ? await attachRankingBreakdown(result, {
          seed: seedTracks.at(-1)!,
          ranker,
          libraryFriendId: library_friend_id ?? seedTracks[0].friendId,
          config: ranking_config,
          ratingViewerId: viewer.id,
          eraYear: era_year,
        })
      : result;
    const response = {
      ...ranked,
      seedEmbeddings: embeddings,
      scope,
      libraryFriendId,
    };
    const validated = recommendationsResponseSchema.parse(response);
    return NextResponse.json(validated);
  } catch (error) {
    if (error instanceof RankingProfileError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[Recommendation Candidates POST] Error:", error);
    return NextResponse.json(
      {
        error: "Failed to retrieve recommendation candidates",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
