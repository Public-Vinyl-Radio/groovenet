import type { Track, TrackGenre } from "@/types/track";
import type { EnrichmentTypes } from "@/stores/enrichmentStore";
import { genreChanges, type TrackEditFormProps } from "@/components/track-edit/types";

/** What the owner reviewed for one track, in either wizard mode. */
export type EnrichmentDraft = {
  genres: TrackGenre[];
  descriptors: string[];
  notes: string;
  llmInclude: boolean;
  appleMusicUrl: string;
  appleMusicInclude: boolean;
  youtubeUrl: string;
  youtubeInclude: boolean;
};

export function descriptorsChanged(before: string[], after: string[]): boolean {
  return before.length !== after.length || before.some((value, i) => value !== after[i]);
}

/**
 * The `PATCH /api/tracks` fields a reviewed draft changes: genres only when the
 * selection moved (tagged as enrichment's), descriptors when they differ,
 * notes and links when included, set and new. `local_tags` is never written: it
 * stays the raw original that reconciliation (#372) maps onto the taxonomy.
 */
export function buildEnrichmentChanges(
  track: Partial<
    Pick<Track, "track_genres" | "descriptors" | "notes" | "apple_music_url" | "youtube_url">
  >,
  draft: EnrichmentDraft,
  types: EnrichmentTypes,
): Partial<TrackEditFormProps> {
  const changes: Partial<TrackEditFormProps> = {};
  if (types.llm && draft.llmInclude) {
    const genreUpdate = genreChanges(track.track_genres, draft.genres);
    if (genreUpdate.genres) {
      changes.genres = genreUpdate.genres;
      changes.genre_source = "enrichment";
    }
    if (descriptorsChanged(track.descriptors ?? [], draft.descriptors)) {
      changes.descriptors = draft.descriptors;
    }
    if (draft.notes && draft.notes !== (track.notes ?? "")) changes.notes = draft.notes;
  }
  if (
    types.appleMusic &&
    draft.appleMusicInclude &&
    draft.appleMusicUrl &&
    draft.appleMusicUrl !== track.apple_music_url
  ) {
    changes.apple_music_url = draft.appleMusicUrl;
  }
  if (
    types.youtube &&
    draft.youtubeInclude &&
    draft.youtubeUrl &&
    draft.youtubeUrl !== track.youtube_url
  ) {
    changes.youtube_url = draft.youtubeUrl;
  }
  return changes;
}
