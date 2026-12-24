import { analytics } from "@/lib/analytics/server";
import { trackRepository, type UpdateTrackInput } from "@/server/repositories/trackRepository";
import { trackUpdateBodySchema } from "@/api-contract/schemas";
import {
  normalizeDescriptors,
  trackGenreRepository,
} from "@/server/repositories/trackGenreRepository";
import { computeEmbeddingUpdates } from "@/lib/trackEmbeddingDiff";
import { shouldTriggerFingerprintIndex } from "@/lib/trackFingerprintTrigger";
import { fingerprintIndexService } from "@/server/services/fingerprintIndexService";
import { embeddingQueueService } from "@/server/services/embeddingQueueService";
import type { EmbeddingJob } from "@/types/embeddingQueue";
import { normalizeIsrc } from "@/lib/isrc";
import { isrcService } from "@/server/services/isrcService";
import {
  AlternateAudioError,
  trackAudioFileService,
} from "@/server/services/trackAudioFileService";
import { trackLinkRepository } from "@/server/repositories/trackLinkRepository";
import { trackRatingRepository } from "@/server/repositories/trackRatingRepository";
import { resolveRatingViewer, withViewerRatings } from "@/server/services/trackRatingService";

/** A rating is the current profile's (#1283): null or 0 clears it, else 1–5. */
function parseRating(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 5 ? n : undefined;
}

export type TrackUpdateOutcome = { status: number; body: Record<string, unknown> };

function json(body: Record<string, unknown>, init?: { status: number }): TrackUpdateOutcome {
  return { status: init?.status ?? 200, body };
}

/**
 * One `PATCH /api/tracks` body applied: validation, genre links, rating, the
 * column update, alternate audio, ISRC sync, embedding and fingerprint queues
 * and analytics. Shared by `PATCH /api/tracks` and `PATCH /api/tracks/bulk`
 * (#1390), so a bulk save follows exactly the single-track rules.
 */
export async function applyTrackUpdate(raw: unknown, req: Request): Promise<TrackUpdateOutcome> {
  try {
    // Who chose these genres: the enrichment wizard says so (#374), and the
    // reconciliation flow writes its links itself, never through here.
    //
    // Only the identity and the taxonomy fields are checked. The scalar columns
    // (bpm, key, notes, ...) stay lenient on purpose: callers have always sent
    // them loosely typed and the repository keeps just the columns it can update.
    const parsed = trackUpdateBodySchema.safeParse(raw);
    if (!parsed.success) {
      return json(
        { error: parsed.error.issues[0].message, details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const body = parsed.data;
    const {
      genres,
      descriptors,
      genre_source,
      star_rating: rawRating,
      alternate_audio_url: alternateAudioUrl,
      ...fields
    } = body;
    const data = fields as UpdateTrackInput;
    // With no new primary, `audio_source` describes the alternate, so it must not
    // overwrite the primary's own source column (#1310).
    const alternateSource = data.audio_source;
    if (alternateAudioUrl !== undefined && data.local_audio_url === undefined) {
      delete data.audio_source;
    }
    const hasRating = rawRating !== undefined;
    const rating = parseRating(rawRating);
    if (hasRating && rating === undefined) {
      return json(
        { error: "star_rating must be an integer from 0 to 5, or null" },
        { status: 400 },
      );
    }

    // The ISRC is stored normalised (#1156); anything that is not one is a 400
    // rather than a CHECK violation. null clears it.
    const suppliedIsrc = (fields as { isrc?: unknown }).isrc;
    if (suppliedIsrc !== undefined && suppliedIsrc !== null) {
      const isrc = normalizeIsrc(suppliedIsrc);
      if (!isrc) {
        return json(
          { error: "isrc must be 12 letters or digits (hyphens are ignored)" },
          { status: 400 },
        );
      }
      data.isrc = isrc;
    }

    if (descriptors !== undefined) {
      data.descriptors = normalizeDescriptors(descriptors);
    }

    // Track genres are taxonomy links (#371): every entry is a genre id or a
    // name that resolves through an alias. Resolve before writing anything,
    // so an unknown name fails the whole update instead of creating a genre.
    let genreIds: string[] | undefined;
    if (genres !== undefined) {
      const resolved = await trackGenreRepository.resolveGenreRefs(genres);
      if (resolved.unknown.length > 0) {
        return json(
          {
            error: `Unknown genre: ${resolved.unknown.join(", ")}`,
            unknown_genres: resolved.unknown,
          },
          { status: 400 },
        );
      }
      genreIds = resolved.ids;
    }

    const current = await trackRepository.findTrackByTrackIdAndFriendId(
      data.track_id,
      data.friend_id,
    );

    if ((genreIds !== undefined || hasRating) && !current) {
      return json({ error: "Track not found" }, { status: 404 });
    }
    // The viewer's own rating, never `tracks.star_rating` (deprecated, #1283).
    const viewer = await resolveRatingViewer(req);
    if (hasRating) {
      await trackRatingRepository.set(
        viewer.id,
        { track_id: data.track_id, friend_id: data.friend_id },
        rating ?? null,
      );
    }

    if (genreIds !== undefined) {
      await trackGenreRepository.replaceTrackGenres(
        data.track_id,
        data.friend_id,
        genreIds,
        genre_source ?? "manual",
      );
    }

    // Re-reads the track, so the response carries the genres just written.
    const updated = await trackRepository.updateTrackFields(data);
    if (!updated) {
      return json({ error: "Track not found" }, { status: 404 });
    }

    // Another format of the same recording (#1310), linked beside the primary.
    // After the update, so a lossless download that sets both sends them together.
    if (alternateAudioUrl !== undefined) {
      try {
        await trackAudioFileService.linkAlternate(updated, alternateAudioUrl, alternateSource);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Could not link audio file";
        if (error instanceof AlternateAudioError || message === "Local audio file not found") {
          return json({ error: message }, { status: 400 });
        }
        throw error;
      }
    }

    // A new Apple Music link makes the stored ISRC stale. Resolve the new one
    // (or take the one the caller already has) so the two never disagree (#1156).
    let result = updated;
    if (
      "apple_music_url" in data &&
      (current?.apple_music_url ?? null) !== (updated.apple_music_url ?? null)
    ) {
      await isrcService.syncForLinkChange(updated, suppliedIsrc);
      result =
        (await trackRepository.findTrackByTrackIdAndFriendId(
          updated.track_id,
          updated.friend_id,
        )) ?? updated;
    }

    const embeddingUpdates = computeEmbeddingUpdates(current, updated);

    // Enqueue rather than generate inline (#385): an OpenAI outage retries
    // in the background instead of silently leaving the track without an
    // embedding, and the PATCH no longer waits on an external call.
    const embeddingJobs: EmbeddingJob[] = [];
    if (embeddingUpdates.identity) {
      // The context text (#408) is built from the same inputs as identity.
      for (const kind of ["identity", "context"] as const) {
        embeddingJobs.push({ track_id: updated.track_id, friend_id: updated.friend_id, kind });
      }
    }
    if (embeddingUpdates.audioVibe) {
      embeddingJobs.push({
        track_id: updated.track_id,
        friend_id: updated.friend_id,
        kind: "audio_vibe",
      });
    }
    if (embeddingJobs.length > 0) {
      try {
        await embeddingQueueService.enqueue(embeddingJobs);
      } catch (queueError) {
        console.error("Failed to enqueue embedding jobs:", queueError);
      }
    }

    // A track that just gained reference audio is invisible to play tracking
    // until it is fingerprinted (#303) — queue it now rather than waiting for
    // someone to remember `groovenet fingerprint-library`.
    if (shouldTriggerFingerprintIndex(current, updated)) {
      try {
        await fingerprintIndexService.startRun({
          kind: "track",
          track_id: updated.track_id,
          friend_id: updated.friend_id,
        });
      } catch (fingerprintError) {
        // NoFingerprintEngineError when fingerprint-service is down is
        // expected and must not fail the PATCH — the periodic backfill pass
        // catches this track on its next tick regardless.
        console.error("Failed to queue fingerprint index for track:", fingerprintError);
      }
    }

    analytics.track(
      "track_edited",
      {
        track_id: updated.track_id,
        changed_fields: Object.keys(body).filter(
          (key) => key !== "track_id" && key !== "friend_id" && key !== "genre_source",
        ),
        has_rating_change: hasRating,
        has_notes_change: "notes" in data,
        has_tags_change: "local_tags" in data,
      },
      { request: req },
    );

    const [rated] = await withViewerRatings([result], viewer);
    return json({
      ...rated,
      audio_files: await trackAudioFileService.listFiles(updated),
      source_links: await trackLinkRepository.listForTrack(updated.track_id, updated.friend_id),
    });
  } catch (error) {
    console.error("Error updating track:", error);
    return json({ error: "Failed to update track" }, { status: 500 });
  }
}
