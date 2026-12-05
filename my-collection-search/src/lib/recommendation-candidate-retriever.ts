/**
 * Recommendation Candidate Retriever - Phase 1
 *
 * Retrieves candidate tracks from multiple embedding indexes (identity, audio_vibe)
 * and unions them into a deduplicated candidate set with similarity scores preserved.
 *
 * This is Phase 1 of the multi-vector recommendation system.
 * Reranking and scoring will be implemented in Phase 2.
 */

import {
  recommendationRepository,
  type RecommendationCandidateRow,
} from "@/server/repositories/recommendationRepository";
import { embeddingsRepository } from "@/server/repositories/embeddingsRepository";
import { getServingModel } from "@/lib/embeddings/config";
import { calculateEnergy, computeEraBucket, type EraYear } from "@/lib/ranking/features";
import { ratingKey, trackRatingRepository } from "@/server/repositories/trackRatingRepository";

/**
 * Options for candidate retrieval
 */
export interface RetrieveCandidatesOptions {
  /** Limit for identity similarity query (default: 200) */
  limitIdentity?: number;

  /** Limit for audio vibe similarity query (default: 200) */
  limitAudio?: number;

  /** Optional filters (not implemented in Phase 1) */
  filters?: {
    minBpm?: number;
    maxBpm?: number;
    keys?: string[];
    minRating?: number;
    // Add more filters as needed
  };

  /** IVFFlat probes for accuracy/speed tradeoff (default: 10) */
  ivfflatProbes?: number;

  /** Only candidates from this library; omitted, every library is searched. */
  libraryFriendId?: number;

  /**
   * The household profile whose ratings candidates carry and rank by (#1283).
   * Omitted, every candidate is unrated.
   */
  ratingViewerId?: string;
  includeWanted?: boolean;

  /** Which year each candidate's `eraBucket` comes from (#1338, #1365); default `pressing`. */
  eraYear?: EraYear;
}

/** Sets each candidate's `starRating` to the viewer's rating, 0 when unrated (as the column read). One query. */
async function applyViewerRatings(
  candidates: CandidateTrack[],
  viewerId: string | undefined,
): Promise<void> {
  if (!viewerId || candidates.length === 0) return;
  const ratings = await trackRatingRepository.forTracks(
    candidates.map((c) => ({ track_id: c.trackId, friend_id: c.friendId })),
    viewerId,
  );
  for (const candidate of candidates) {
    candidate.metadata.starRating =
      ratings.get(ratingKey(candidate.trackId, candidate.friendId))?.rating ?? 0;
  }
}

export interface SeedTrackRef {
  trackId: string;
  friendId: number;
}

/**
 * A taxonomy genre id with its immediate parent, carried alongside a track so
 * genre-overlap scoring can compare by id and treat a parent/child pair as
 * related (#486), instead of the raw `local_tags`/`styles` strings it used to
 * compare.
 */
export interface GenreRef {
  id: string;
  parentId: string | null;
}

/**
 * Candidate track with similarity scores and metadata
 */
export interface CandidateTrackMetadata {
  bpm: number | null;
  key: string | null;
  keyConfidence: number | null;
  tempoConfidence: number | null;
  eraBucket: string | null;
  /**
   * Free-text local_tags, split on commas — mood words and genre spellings
   * mixed together (#368's baseline). Kept for the identity-search tag
   * filter, which matches mood words like "warm" that have no taxonomy id;
   * genre-overlap scoring uses `genreRefs` instead (#486), never this.
   */
  tags: string[];
  /** Taxonomy genres (direct track_genres links plus styles resolved onto the taxonomy), for genre-overlap scoring. */
  genreRefs: GenreRef[];
  styles: string[];
  energy: number | null;
  danceability: number | null;
  title: string;
  artist: string;
  album: string;
  albumThumbnail: string | null;
  albumOwnership?: "owned" | "wanted" | "passed";
  year: string | null;
  genres: string[];
  starRating: number | null;
  moodHappy: number | null;
  moodSad: number | null;
  moodRelaxed: number | null;
  moodAggressive: number | null;
}

export interface CandidateTrack {
  trackId: string;
  friendId: number;

  /** Identity similarity [0..1], null if not in identity results */
  simIdentity: number | null;

  /** Audio vibe similarity [0..1], null if not in audio results */
  simAudio: number | null;

  /** Track metadata for reranking */
  metadata: CandidateTrackMetadata;
}

/**
 * Result of candidate retrieval
 */
export interface RetrieveCandidatesResult {
  seedTrackId: string;
  seedFriendId: number;
  candidates: CandidateTrack[];
  stats: {
    identityCount: number;
    audioCount: number;
    unionCount: number;
    timingMs: {
      identityQuery: number;
      audioQuery: number;
      total: number;
    };
  };
}

/**
 * Internal: Result from a single embedding query
 */
type EmbeddingQueryResult = RecommendationCandidateRow;

/**
 * Convert cosine distance [0..2] to similarity [0..1]
 * pgvector cosine distance: 0 = identical, 2 = opposite
 * similarity: 1 = identical, 0 = opposite
 */
function distanceToSimilarity(distance: number): number {
  return 1 - distance / 2;
}

/**
 * Parse tags from comma-separated string
 */
function parseTags(localTags: string): string[] {
  if (!localTags) return [];
  return localTags
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

async function queryIdentitySimilar(
  seedTrackId: string,
  seedFriendId: number,
  limit: number,
  ivfflatProbes: number,
  libraryFriendId?: number,
  includeWanted?: boolean,
): Promise<EmbeddingQueryResult[]> {
  const { model, dims, templateVersion } = await getServingModel("identity");
  const rows = await recommendationRepository.findIdentitySimilar({
    seedTrackId,
    seedFriendId,
    model,
    templateVersion,
    dims,
    limit,
    ivfflatProbes,
    libraryFriendId,
    includeWanted,
  });
  if (rows.length === 0) {
    console.warn(
      `[RecommendationCandidateRetriever] No identity embedding for seed track ${seedTrackId}`,
    );
  }
  return rows;
}

async function queryIdentitySimilarByCentroid(
  seedTracks: SeedTrackRef[],
  limit: number,
  ivfflatProbes: number,
  libraryFriendId?: number,
  includeWanted?: boolean,
): Promise<EmbeddingQueryResult[]> {
  const { model, dims, templateVersion } = await getServingModel("identity");
  return recommendationRepository.findIdentitySimilarByCentroid({
    seedTracks,
    model,
    templateVersion,
    dims,
    limit,
    ivfflatProbes,
    libraryFriendId,
    includeWanted,
  });
}

async function queryAudioSimilar(
  seedTrackId: string,
  seedFriendId: number,
  limit: number,
  ivfflatProbes: number,
  libraryFriendId?: number,
  includeWanted?: boolean,
): Promise<EmbeddingQueryResult[]> {
  const { model, dims, templateVersion } = await getServingModel("audio_vibe");
  const rows = await recommendationRepository.findAudioSimilar({
    seedTrackId,
    seedFriendId,
    model,
    templateVersion,
    dims,
    limit,
    ivfflatProbes,
    libraryFriendId,
    includeWanted,
  });
  if (rows.length === 0) {
    console.warn(
      `[RecommendationCandidateRetriever] No audio_vibe embedding for seed track ${seedTrackId}`,
    );
  }
  return rows;
}

async function queryAudioSimilarByCentroid(
  seedTracks: SeedTrackRef[],
  limit: number,
  ivfflatProbes: number,
  libraryFriendId?: number,
  includeWanted?: boolean,
): Promise<EmbeddingQueryResult[]> {
  const { model, dims, templateVersion } = await getServingModel("audio_vibe");
  return recommendationRepository.findAudioSimilarByCentroid({
    seedTracks,
    model,
    templateVersion,
    dims,
    limit,
    ivfflatProbes,
    libraryFriendId,
    includeWanted,
  });
}

/**
 * Convert query result to candidate track metadata
 */
export function buildCandidateMetadata(
  row: EmbeddingQueryResult,
  eraYear: EraYear = "pressing",
): CandidateTrackMetadata {
  const yearOf = (year: number | null) => (year === null ? null : String(year));
  const eraSource =
    eraYear === "original"
      ? yearOf(row.effective_year)
      : eraYear === "original_earlier"
        ? yearOf(row.earlier_year)
        : row.year;
  return {
    bpm: row.bpm,
    key: row.key,
    keyConfidence: null, // Not available in current schema
    tempoConfidence: null, // Not available in current schema
    eraBucket: computeEraBucket(eraSource),
    tags: parseTags(row.local_tags),
    genreRefs: (row.track_genre_ids || []).map((g) => ({ id: g.id, parentId: g.parent_id })),
    styles: row.styles || [],
    energy: calculateEnergy(row.danceability, row.mood_aggressive),
    danceability: row.danceability,
    title: row.title,
    artist: row.artist,
    album: row.album,
    year: row.year,
    genres: row.genres || [],
    // The viewer's rating, set by `applyViewerRatings` (#1283).
    starRating: null,
    albumThumbnail: row.album_thumbnail,
    albumOwnership: row.album_ownership,
    moodHappy: row.mood_happy,
    moodSad: row.mood_sad,
    moodRelaxed: row.mood_relaxed,
    moodAggressive: row.mood_aggressive,
  };
}

/**
 * Retrieve candidate tracks from multiple embedding indexes
 *
 * @param seedTrackId - The track ID to find recommendations for
 * @param seedFriendId - The friend ID of the seed track
 * @param options - Retrieval options (limits, filters, etc.)
 * @returns Deduplicated union of candidates with similarity scores
 */
export async function retrieveCandidates(
  seedTrackId: string,
  seedFriendId: number,
  options: RetrieveCandidatesOptions = {},
): Promise<RetrieveCandidatesResult> {
  const startTime = Date.now();

  const { limitIdentity = 200, limitAudio = 200, ivfflatProbes = 10, libraryFriendId } = options;

  console.log(`[RecommendationCandidateRetriever] Retrieving candidates for track ${seedTrackId}`);
  console.log(`[RecommendationCandidateRetriever] Options:`, {
    limitIdentity,
    limitAudio,
    ivfflatProbes,
  });

  // Query identity similar tracks
  const identityStartTime = Date.now();
  const identityResults = await queryIdentitySimilar(
    seedTrackId,
    seedFriendId,
    limitIdentity,
    ivfflatProbes,
    libraryFriendId,
    options.includeWanted,
  );
  const identityTime = Date.now() - identityStartTime;
  console.log(
    `[RecommendationCandidateRetriever] Identity query returned ${identityResults.length} tracks in ${identityTime}ms`,
  );

  // Query audio vibe similar tracks
  const audioStartTime = Date.now();
  const audioResults = await queryAudioSimilar(
    seedTrackId,
    seedFriendId,
    limitAudio,
    ivfflatProbes,
    libraryFriendId,
    options.includeWanted,
  );
  const audioTime = Date.now() - audioStartTime;
  console.log(
    `[RecommendationCandidateRetriever] Audio query returned ${audioResults.length} tracks in ${audioTime}ms`,
  );

  // Build union with deduplication
  // Use Map to track unique tracks by composite key
  const candidateMap = new Map<string, CandidateTrack>();

  // Add identity results
  for (const row of identityResults) {
    const key = `${row.track_id}:${row.friend_id}`;
    candidateMap.set(key, {
      trackId: row.track_id,
      friendId: row.friend_id,
      simIdentity: distanceToSimilarity(row.distance),
      simAudio: null, // Will be filled if also in audio results
      metadata: buildCandidateMetadata(row, options.eraYear),
    });
  }

  // Merge audio results
  for (const row of audioResults) {
    const key = `${row.track_id}:${row.friend_id}`;
    const existing = candidateMap.get(key);

    if (existing) {
      // Track is in both results - add audio similarity
      existing.simAudio = distanceToSimilarity(row.distance);
    } else {
      // Track only in audio results
      candidateMap.set(key, {
        trackId: row.track_id,
        friendId: row.friend_id,
        simIdentity: null,
        simAudio: distanceToSimilarity(row.distance),
        metadata: buildCandidateMetadata(row, options.eraYear),
      });
    }
  }

  const candidates = Array.from(candidateMap.values());
  await applyViewerRatings(candidates, options.ratingViewerId);
  const totalTime = Date.now() - startTime;

  console.log(
    `[RecommendationCandidateRetriever] Union produced ${candidates.length} unique candidates`,
  );
  console.log(`[RecommendationCandidateRetriever] Total time: ${totalTime}ms`);

  return {
    seedTrackId,
    seedFriendId,
    candidates,
    stats: {
      identityCount: identityResults.length,
      audioCount: audioResults.length,
      unionCount: candidates.length,
      timingMs: {
        identityQuery: identityTime,
        audioQuery: audioTime,
        total: totalTime,
      },
    },
  };
}

export async function retrieveCandidatesForSeedTracks(
  seedTracks: SeedTrackRef[],
  options: RetrieveCandidatesOptions = {},
): Promise<RetrieveCandidatesResult> {
  if (!Array.isArray(seedTracks) || seedTracks.length === 0) {
    throw new Error("At least one seed track is required");
  }

  const dedupedSeedTracks = Array.from(
    new Map(
      seedTracks
        .filter((seed) => seed.trackId && Number.isFinite(seed.friendId))
        .map((seed) => [`${seed.trackId}:${seed.friendId}`, seed] as const),
    ).values(),
  );

  if (dedupedSeedTracks.length === 0) {
    throw new Error("No valid seed tracks provided");
  }

  const startTime = Date.now();
  const { limitIdentity = 200, limitAudio = 200, ivfflatProbes = 10, libraryFriendId } = options;

  const identityStartTime = Date.now();
  const identityResults = await queryIdentitySimilarByCentroid(
    dedupedSeedTracks,
    limitIdentity,
    ivfflatProbes,
    libraryFriendId,
    options.includeWanted,
  );
  const identityTime = Date.now() - identityStartTime;

  const audioStartTime = Date.now();
  const audioResults = await queryAudioSimilarByCentroid(
    dedupedSeedTracks,
    limitAudio,
    ivfflatProbes,
    libraryFriendId,
    options.includeWanted,
  );
  const audioTime = Date.now() - audioStartTime;

  const candidateMap = new Map<string, CandidateTrack>();

  for (const row of identityResults) {
    const key = `${row.track_id}:${row.friend_id}`;
    candidateMap.set(key, {
      trackId: row.track_id,
      friendId: row.friend_id,
      simIdentity: distanceToSimilarity(row.distance),
      simAudio: null,
      metadata: buildCandidateMetadata(row, options.eraYear),
    });
  }

  for (const row of audioResults) {
    const key = `${row.track_id}:${row.friend_id}`;
    const existing = candidateMap.get(key);
    if (existing) {
      existing.simAudio = distanceToSimilarity(row.distance);
    } else {
      candidateMap.set(key, {
        trackId: row.track_id,
        friendId: row.friend_id,
        simIdentity: null,
        simAudio: distanceToSimilarity(row.distance),
        metadata: buildCandidateMetadata(row, options.eraYear),
      });
    }
  }

  const candidates = Array.from(candidateMap.values());
  await applyViewerRatings(candidates, options.ratingViewerId);
  const totalTime = Date.now() - startTime;
  const seed0 = dedupedSeedTracks[0];

  return {
    seedTrackId: seed0.trackId,
    seedFriendId: seed0.friendId,
    candidates,
    stats: {
      identityCount: identityResults.length,
      audioCount: audioResults.length,
      unionCount: candidateMap.size,
      timingMs: {
        identityQuery: identityTime,
        audioQuery: audioTime,
        total: totalTime,
      },
    },
  };
}

/** A seed track's own metadata, to score candidates against; null when it is missing or deleted. */
export async function retrieveSeedMetadata(
  seed: SeedTrackRef,
  ratingViewerId?: string,
  eraYear?: EraYear,
): Promise<CandidateTrackMetadata | null> {
  const row = await recommendationRepository.findTrackRow(seed);
  if (!row) return null;
  const candidate: CandidateTrack = {
    trackId: seed.trackId,
    friendId: seed.friendId,
    simIdentity: null,
    simAudio: null,
    metadata: buildCandidateMetadata(row, eraYear),
  };
  await applyViewerRatings([candidate], ratingViewerId);
  return candidate.metadata;
}

/**
 * Helper: Check if a track has embeddings
 */
export async function hasEmbeddings(
  trackId: string,
  friendId: number,
): Promise<{ identity: boolean; audio: boolean }> {
  const types = new Set(await embeddingsRepository.listEmbeddingTypesForTrack(trackId, friendId));

  return {
    identity: types.has("identity"),
    audio: types.has("audio_vibe"),
  };
}

export async function hasEmbeddingsForSeedTracks(
  seedTracks: SeedTrackRef[],
): Promise<{ identity: boolean; audio: boolean }> {
  const dedupedSeedTracks = Array.from(
    new Map(
      seedTracks
        .filter((seed) => seed.trackId && Number.isFinite(seed.friendId))
        .map((seed) => [`${seed.trackId}:${seed.friendId}`, seed] as const),
    ).values(),
  );

  if (dedupedSeedTracks.length === 0) {
    return { identity: false, audio: false };
  }

  const types = new Set(
    await embeddingsRepository.listEmbeddingTypesForTrackPairs(dedupedSeedTracks),
  );
  return {
    identity: types.has("identity"),
    audio: types.has("audio_vibe"),
  };
}
