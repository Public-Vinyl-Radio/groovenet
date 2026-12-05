import type { Track } from "@/types/track";
import type { EnrichmentTypes } from "@/stores/enrichmentStore";
import { buildTrackMetadataPrompt } from "@/lib/prompts";
import {
  fetchTrackMetadata,
  type TrackMetadataArgs,
  type TrackMetadataResponse,
} from "@/services/internalApi/tracks";
import {
  fetchAppleMusicAISearch,
  fetchYouTubeMusicSearch,
  type AppleMusicAISearchResponse,
  type YouTubeMusicSearchResponse,
} from "@/services/aiService";

/**
 * In-flight and finished enrichment lookups, keyed by track (#1390). The
 * wizard starts the next tracks' lookups while the current one is reviewed;
 * the step then awaits the same promise instead of starting cold. A failed
 * lookup is dropped, so a retry asks again.
 */
const cache = new Map<string, Promise<unknown>>();

export function cachedLookup<T>(key: string, run: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit) return hit as Promise<T>;
  const promise = run();
  cache.set(key, promise);
  promise.catch(() => {
    if (cache.get(key) === promise) cache.delete(key);
  });
  return promise;
}

export function clearEnrichmentLookups(): void {
  cache.clear();
}

type LookupTrack = Pick<
  Track,
  | "track_id"
  | "friend_id"
  | "title"
  | "artist"
  | "album"
  | "year"
  | "duration"
  | "duration_seconds"
  | "isrc"
  | "release_id"
  | "discogs_url"
  | "apple_music_url"
  | "youtube_url"
  | "soundcloud_url"
>;

const trackKey = (track: LookupTrack) => `${track.track_id}:${track.friend_id}`;

export function trackMetadataArgs(track: LookupTrack, aiPrompt: string): TrackMetadataArgs {
  return {
    prompt: buildTrackMetadataPrompt(
      {
        title: track.title,
        artist: track.artist,
        album: track.album,
        year: track.year,
        duration: track.duration,
        duration_seconds: track.duration_seconds ?? null,
        isrc: track.isrc ?? null,
        release_id: track.release_id ?? null,
        discogs_url: track.discogs_url ?? null,
        apple_music_url: track.apple_music_url ?? null,
        youtube_url: track.youtube_url ?? null,
        soundcloud_url: track.soundcloud_url ?? null,
      },
      aiPrompt,
    ),
    friend_id: track.friend_id,
    track_id: track.track_id,
  };
}

export function lookupTrackMetadata(
  track: LookupTrack,
  aiPrompt: string,
  run: (args: TrackMetadataArgs) => Promise<TrackMetadataResponse> = fetchTrackMetadata,
): Promise<TrackMetadataResponse> {
  return cachedLookup(`llm:${trackKey(track)}:${aiPrompt}`, () =>
    run(trackMetadataArgs(track, aiPrompt)),
  );
}

export function lookupAppleMusic(
  track: LookupTrack,
  run: typeof fetchAppleMusicAISearch = fetchAppleMusicAISearch,
): Promise<AppleMusicAISearchResponse> {
  return cachedLookup(`apple:${trackKey(track)}`, () =>
    run({ title: track.title, artist: track.artist, album: track.album }),
  );
}

export function lookupYouTube(
  track: LookupTrack,
  run: typeof fetchYouTubeMusicSearch = fetchYouTubeMusicSearch,
): Promise<YouTubeMusicSearchResponse> {
  return cachedLookup(`youtube:${trackKey(track)}`, () =>
    run({ title: track.title, artist: track.artist }),
  );
}

/** Starts every lookup the step will make for `track`; failures surface when the step awaits them. */
export function prefetchTrackLookups(
  track: LookupTrack,
  types: EnrichmentTypes,
  aiPrompt: string,
): void {
  const quiet = (promise: Promise<unknown>) => promise.catch(() => {});
  if (types.llm && aiPrompt) quiet(lookupTrackMetadata(track, aiPrompt));
  if (types.appleMusic) quiet(lookupAppleMusic(track));
  if (types.youtube) quiet(lookupYouTube(track));
}
