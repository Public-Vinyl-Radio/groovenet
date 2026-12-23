// Centralized TanStack Query keys

import { AppleMusicAISearchArgs } from "@/services/aiService";
import type { TrackAttributeFilters } from "@/lib/trackFilters";

export const queryKeys = {
  gamdlSettings: (friendId: number) => ["gamdl-settings", friendId] as const,
  household: () => ["household"] as const,
  householdTokens: () => ["household-tokens"] as const,
  albumsRoot: () => ["albums"] as const,
  albumDetail: (releaseId: string, friendId: number) => ["album", releaseId, friendId] as const,
  /** "About this record" (#1331): public Discogs facts, not an entity, so React Query holds it. */
  albumAbout: (releaseId: string, friendId: number) =>
    ["album", releaseId, friendId, "about"] as const,
  /** "Your copy" (#1332): changes with spins, care and playlists, so it is invalidated with them. */
  albumYourCopy: (releaseId: string, friendId: number) =>
    ["album", releaseId, friendId, "your-copy"] as const,
  /** "Where to buy" (#1396): changes on a refresh, which the panel polls for. */
  albumMarket: (releaseId: string, friendId: number) =>
    ["album", releaseId, friendId, "market"] as const,
  /** Wanted albums bought as another pressing (#1387), for a library or one album. */
  albumPromotionsRoot: () => ["album-promotions"] as const,
  albumPromotions: (friendId: number, releaseId?: string) =>
    ["album-promotions", friendId, releaseId ?? null] as const,
  albumPromotion: (id: number) => ["album-promotions", "detail", id] as const,
  /** Album context from open sources (#1371): changes only on a backfill or a hide. */
  albumContext: (releaseId: string, friendId: number) =>
    ["album", releaseId, friendId, "context"] as const,
  /** Facts a local model extracted (#1334): change only on a backfill or the owner's edit. */
  albumExtractedFacts: (releaseId: string, friendId: number) =>
    ["album", releaseId, friendId, "extracted-facts"] as const,
  playlistRoot: () => ["playlist"] as const,
  playlistTracksRoot: () => ["playlist-tracks"] as const,
  homeRoot: () => ["home"] as const,
  recentAlbums: (friendId?: number) => ["albums", "recent", friendId ?? null] as const,
  integrations: () => ["settings", "integrations"] as const,
  openData: () => ["settings", "open-data"] as const,
  notificationPreferences: () => ["settings", "notifications"] as const,
  localModel: () => ["settings", "local-model"] as const,
  appearance: () => ["settings", "appearance"] as const,
  defaultLibrary: () => ["settings", "default-library"] as const,
  aiPromptSettings: (friend_id?: number) => ["settings", "ai-prompt", friend_id ?? null] as const,
  recommendationSettings: (friend_id: number) =>
    ["settings", "recommendations", friend_id] as const,
  /** Presets, a library's ranking profiles and the active one per surface (#1192). */
  rankingProfiles: (friend_id: number) => ["ranking", "profiles", friend_id] as const,
  /** The editor's breakdown preview: a seed scored with a (draft) config. */
  rankingPreview: (seed: string, friend_id: number, config: unknown) =>
    ["ranking", "preview", seed, friend_id, config] as const,
  version: () => ["system", "version"] as const,
  status: () => ["system", "status"] as const,
  storage: () => ["system", "storage"] as const,
  updateCheck: () => ["system", "update-check"] as const,
  apiUsage: () => ["system", "api-usage"] as const,
  playlists: () => ["playlists"] as const,
  genresRoot: () => ["genres"] as const,
  genreTree: () => ["genres", "tree"] as const,
  genrePage: (slug: string, friend_id?: number) =>
    ["genres", "page", slug, friend_id ?? null] as const,
  artistPage: (slug: string, friend_id?: number) =>
    ["artists", "page", slug, friend_id ?? null] as const,
  /** The artists index and the artist pickers (#709). */
  artistLetters: (friendId?: number) => ["artists", "letters", friendId ?? null] as const,
  artistList: (args: { q?: string; letter?: string; friendId?: number; limit?: number }) =>
    ["artists", "list", args] as const,
  genreResults: (
    slug: string,
    friendId: number | undefined,
    view: "albums" | "tracks",
    pageSize: number,
  ) => ["genres", "results", slug, friendId ?? null, view, pageSize] as const,
  /** Explore picks for a genre (#1438), one page per offset. */
  explore: (genre: string) => ["explore", genre] as const,
  friends: () => ["friends"] as const,
  // Under "friends", so adding or removing a friend refreshes it too.
  libraries: () => ["friends", "libraries"] as const,
  discogsUserLookup: (username: string) => ["discogs", "user-lookup", username] as const,
  discogsImports: () => ["discogs", "imports"] as const,
  backups: () => ["backups"] as const,
  embeddingQueue: () => ["embeddings", "queue"] as const,
  spins: (args: {
    friend_id: number;
    release_id?: string;
    track_id?: string;
    from?: string;
    to?: string;
    limit?: number;
    offset?: number;
    medium?: "vinyl" | "digital";
  }) => ["spins", args] as const,
  // Cursor paging: the cursor is the page param, so it is not part of the key.
  spinsInfinite: (args: {
    friend_id: number;
    release_id?: string;
    track_id?: string;
    from?: string;
    to?: string;
    limit?: number;
    medium?: "vinyl" | "digital";
  }) => ["spins", "infinite", args] as const,
  spinsRoot: () => ["spins"] as const,
  spinTopTracks: (args: {
    friend_id: number;
    release_id?: string;
    limit?: number;
    offset?: number;
  }) => ["spins", "top-tracks", args] as const,
  spinTopTracksRoot: () => ["spins", "top-tracks"] as const,
  // Under the spins root, so a logged, edited or deleted spin refreshes it.
  home: (args: { friend_id: number }) => ["home", args] as const,
  // Album of the day (#1644): the picks screen and the Home card.
  albumOfTheDay: (args: { date?: string; days?: number }) => ["album-of-the-day", args] as const,
  albumOfTheDayRoot: () => ["album-of-the-day"] as const,
  spinRecap: (args: { friend_id: number; month: string }) => ["spins", "recap", args] as const,
  spinTrackStats: (args: { friend_id: number; track_id: string }) =>
    ["spins", "track-stats", args] as const,
  // Record care (#262). One root, because any copy or action change can move
  // a care list or the summary counts.
  recordCareRoot: () => ["record-care"] as const,
  // Album artwork (#494).
  albumArtwork: (release_id: string, friend_id: number) =>
    ["album-artwork", release_id, friend_id] as const,
  albumArtworkReview: (friend_id?: number) =>
    ["album-artwork", "review", friend_id ?? null] as const,
  albumArtworkReviewRoot: () => ["album-artwork", "review"] as const,
  recordCopies: (args: { friend_id: number; release_id: string }) =>
    ["record-care", "copies", args] as const,
  recordActions: (copyId: number, args: { friend_id: number; include_voided?: boolean }) =>
    ["record-care", "actions", copyId, args] as const,
  recordCare: (args: { friend_id: number; status?: string; limit?: number; offset?: number }) =>
    ["record-care", "care", args] as const,
  recordCareSummary: (args: { friend_id: number }) => ["record-care", "summary", args] as const,
  // Chores (#943): the queue, progress and the open stack move together.
  recordCareQueue: (args: { friend_id: number; limit?: number }) =>
    ["record-care", "queue", args] as const,
  recordCareProgress: (args: { friend_id: number }) => ["record-care", "progress", args] as const,
  recordCareOpenStack: (args: { friend_id: number }) =>
    ["record-care", "stacks", "open", args] as const,
  // The care log (#944); a log or an undo refreshes it with the rest of the root.
  recordCareLog: (args: { friend_id: number; limit?: number }) =>
    ["record-care", "log", args] as const,
  ingestStats: (args: { minutes?: number; source_id?: string }) =>
    ["vinyl", "stats", args] as const,
  recentDetections: (args: {
    source_id?: string;
    session_id?: string;
    matched?: boolean;
    since?: string;
    limit?: number;
    offset?: number;
  }) => ["vinyl", "detections", args] as const,
  ingestRetention: () => ["vinyl", "retention"] as const,
  albumPlayableStructure: (releaseId: string, friendId: number) =>
    ["album", releaseId, friendId, "playable-structure"] as const,
  playlistTrackIds: (playlistId: number | string) =>
    ["playlist", Number(playlistId), "track-ids"] as const,
  playlistTracks: (
    input:
      | readonly { track_id: string; friend_id: number; position?: number }[]
      | { tracks?: readonly { track_id: string; friend_id: number; position?: number }[] }
      | null
      | undefined,
  ) => {
    type TrackRef = { track_id: string; friend_id: number; position?: number };
    const isTrackRef = (v: unknown): v is TrackRef =>
      !!v &&
      typeof v === "object" &&
      typeof (v as { track_id?: unknown }).track_id === "string" &&
      typeof (v as { friend_id?: unknown }).friend_id === "number";

    let arr: readonly TrackRef[] = [] as const;
    if (Array.isArray(input)) {
      arr = input.every(isTrackRef) ? input : ([] as const);
    } else if (input && typeof input === "object") {
      const maybeTracks = (input as { tracks?: unknown }).tracks;
      if (Array.isArray(maybeTracks) && maybeTracks.every(isTrackRef)) {
        arr = maybeTracks;
      }
    }

    // Sort the array to make the query key order-independent
    // This prevents refetches when tracks are reordered
    const sortedArr = [...arr].sort((a, b) => {
      const keyA = `${a.track_id}-${a.friend_id}`;
      const keyB = `${b.track_id}-${b.friend_id}`;
      return keyA.localeCompare(keyB);
    });

    return [
      "playlist-tracks",
      ...sortedArr.map((t) => `${t.track_id}-${t.friend_id ?? 0}`),
    ] as const;
  },
  tracks: (args: {
    q?: string;
    filter?: unknown;
    limit?: number;
    mode?: string;
    page?: number;
    searchMode?: string;
    genre?: string[];
    artist?: string[];
    attributes?: TrackAttributeFilters;
  }) => ["tracks", args] as const,
  /** Under "genres", so a taxonomy edit refreshes the counts too. */
  trackGenreFacets: (args: {
    q?: string;
    filter?: string;
    attributes?: TrackAttributeFilters;
    artist?: string[];
  }) => ["genres", "track-facets", args] as const,
  /** Track rows behind a server player's queue, keyed by the sorted unique refs. */
  serverQueueTracks: (refs: readonly string[]) => ["server-queue-tracks", ...refs] as const,
  trackById: (track_id: string, friend_id: number) =>
    ["track", "by-id", track_id, friend_id] as const,
  trackPlaylists: (track_id: string, friend_id: number) =>
    ["track", "playlists", track_id, friend_id] as const,
  trackAudioMetadata: (track_id: string, friend_id: number) =>
    ["track", "audio-metadata", track_id, friend_id] as const,
  trackEssentia: (track_id: string, friend_id: number) =>
    ["track", "essentia", track_id, friend_id] as const,
  trackLyrics: (track_id: string, friend_id: number) =>
    ["track", "lyrics", track_id, friend_id] as const,
  trackIdentityEmbeddingPreview: (track_id: string, friend_id: number) =>
    ["track", "identity-embedding-preview", track_id, friend_id] as const,
  trackContextEmbeddingPreview: (track_id: string, friend_id: number) =>
    ["track", "context-embedding-preview", track_id, friend_id] as const,
  trackAudioVibeEmbeddingPreview: (track_id: string, friend_id: number) =>
    ["track", "audio-vibe-embedding-preview", track_id, friend_id] as const,
  // Root key helpers for prefix matching (invalidate/setQueriesData with exact:false)
  tracksRoot: () => ["tracks"] as const,
  playlistCounts: (ids: readonly string[]) => ["playlistCounts", ids] as const,
  // Mutation keys (optional centralization)
  tracksStatus: () => ["tracks", "status"] as const,
  appleAISearchKey(args: AppleMusicAISearchArgs) {
    return ["ai", "apple-music-search", args.title ?? "", args.artist ?? ""] as const;
  },
};

/** Matches every album's "Your copy" query, for invalidating after a spin, a care action or a playlist change. */
export const isAlbumYourCopyKey = (key: readonly unknown[]) =>
  key[0] === "album" && key[3] === "your-copy";
