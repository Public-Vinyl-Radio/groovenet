import type { Track } from "@/types/track";
import type { DiscogsLookupVideo } from "@/types/discogs";
import type { EnrichmentTypes } from "@/stores/enrichmentStore";
import type {
  AppleMusicResult,
  ProviderAlbumMetadataResponse,
  ProviderAppleMusicAlbumMatchResponse,
} from "@groovenet/contracts";
import {
  matchTracks,
  videoTrackTitle,
  type MatchConfidence,
} from "@/lib/enrichment/albumTrackMatch";
import { youtubeThumbnail } from "@/lib/youtubeVideo";
import type { EnrichmentDraft } from "@/lib/enrichment/trackChanges";

/**
 * State for enriching a whole album on one screen (#1390): one row per track,
 * pre-filled from one AI call and the album-level Apple Music and Discogs
 * matches. A row is flagged only when something needs the owner's decision.
 */

/** Where a link came from: already on the track, a confident match, a guess, or nothing. */
export type LinkConfidence = MatchConfidence | "existing";

/** One choice for a link. The details are only known for some sources. */
export type LinkOption = {
  url: string;
  label: string;
  title?: string;
  channel?: string;
  /** Apple Music's artist; a YouTube candidate has a channel instead. */
  artist?: string;
  thumbnail?: string;
  /** Where a YouTube candidate came from. */
  source?: "search" | "discogs";
  album?: string;
  /** Seconds. */
  duration?: number;
};

/** How far a candidate's length may stray from the track's before it is flagged. */
const DURATION_TOLERANCE = 0.1;

/** Whether a candidate is more than ~10% longer or shorter than the track. */
export function durationMismatch(
  candidateSeconds: number | null | undefined,
  trackSeconds: number | null | undefined,
): boolean {
  if (!candidateSeconds || !trackSeconds) return false;
  return Math.abs(candidateSeconds - trackSeconds) / trackSeconds > DURATION_TOLERANCE;
}

export type AiState = "off" | "loading" | "done" | "unsure" | "error";

export type AlbumRow = {
  include: boolean;
  draft: EnrichmentDraft;
  ai: AiState;
  apple: { confidence: LinkConfidence; options: LinkOption[]; loading: boolean };
  youtube: { confidence: LinkConfidence; options: LinkOption[]; loading: boolean };
};

export type AlbumRows = Record<string, AlbumRow>;

type RowTrack = Pick<
  Track,
  | "track_id"
  | "title"
  | "artist"
  | "track_genres"
  | "descriptors"
  | "notes"
  | "apple_music_url"
  | "youtube_url"
  | "duration_seconds"
>;

function addOption(options: LinkOption[], option: LinkOption | null): LinkOption[] {
  if (!option || !option.url || options.some((o) => o.url === option.url)) return options;
  return [...options, option];
}

export function appleOption(result: AppleMusicResult | null | undefined): LinkOption | null {
  if (!result?.url) return null;
  const seconds = result.duration ? Math.round(result.duration / 1000) : null;
  const time = seconds
    ? ` · ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : "";
  return {
    url: result.url,
    label: `${result.title ?? "Untitled"}${time}`,
    title: result.title,
    artist: result.artist,
    album: result.album,
    thumbnail: result.artwork?.replace("{w}", "120").replace("{h}", "120"),
    duration: seconds ?? undefined,
  };
}

export function initialRows(tracks: RowTrack[], types: EnrichmentTypes): AlbumRows {
  const rows: AlbumRows = {};
  for (const track of tracks) {
    const appleUrl = track.apple_music_url ?? "";
    const youtubeUrl = track.youtube_url ?? "";
    rows[track.track_id] = {
      include: true,
      draft: {
        genres: track.track_genres ?? [],
        descriptors: track.descriptors ?? [],
        notes: track.notes ?? "",
        llmInclude: true,
        appleMusicUrl: appleUrl,
        appleMusicInclude: true,
        youtubeUrl,
        youtubeInclude: true,
      },
      ai: types.llm ? "loading" : "off",
      apple: {
        confidence: appleUrl ? "existing" : "none",
        options: appleUrl ? [{ url: appleUrl, label: "Current link" }] : [],
        loading: types.appleMusic && !appleUrl,
      },
      youtube: {
        confidence: youtubeUrl ? "existing" : "none",
        options: youtubeUrl
          ? [{ url: youtubeUrl, label: "Current link", thumbnail: youtubeThumbnail(youtubeUrl) }]
          : [],
        loading: types.youtube && !youtubeUrl,
      },
    };
  }
  return rows;
}

/** Fills each row from the album AI call; an unsure or missing track keeps what it had. */
export function applyAiResult(rows: AlbumRows, result: ProviderAlbumMetadataResponse): AlbumRows {
  const next: AlbumRows = { ...rows };
  for (const [id, row] of Object.entries(rows)) {
    const suggestion = result.tracks[id];
    if (!suggestion || suggestion.status !== "ok") {
      next[id] = { ...row, ai: "unsure" };
      continue;
    }
    next[id] = {
      ...row,
      ai: "done",
      draft: {
        ...row.draft,
        genres: suggestion.genres.length > 0 ? suggestion.genres : row.draft.genres,
        descriptors:
          suggestion.descriptors.length > 0 ? suggestion.descriptors : row.draft.descriptors,
        notes: suggestion.notes || row.draft.notes,
      },
    };
  }
  return next;
}

export function markAiFailed(rows: AlbumRows): AlbumRows {
  return Object.fromEntries(
    Object.entries(rows).map(([id, row]) => [id, { ...row, ai: "error" as const }]),
  );
}

/**
 * Applies the album-level Apple Music match to rows without a link. Returns
 * the rows and the ids left unmatched, which fall back to a per-track search.
 */
export function applyAppleMatch(
  rows: AlbumRows,
  response: ProviderAppleMusicAlbumMatchResponse,
): { rows: AlbumRows; unmatched: string[] } {
  const next: AlbumRows = { ...rows };
  const unmatched: string[] = [];
  const albumOptions = response.tracks.map(appleOption).filter((o): o is LinkOption => !!o);
  for (const match of response.matches) {
    const row = next[match.track_id];
    if (!row || row.apple.confidence === "existing") continue;
    const option = appleOption(match.result);
    if (!option) {
      unmatched.push(match.track_id);
      next[match.track_id] = {
        ...row,
        apple: { ...row.apple, options: albumOptions, loading: true },
      };
      continue;
    }
    next[match.track_id] = {
      ...row,
      draft: { ...row.draft, appleMusicUrl: option.url },
      apple: {
        confidence: match.confidence,
        options: addOption(albumOptions, option),
        loading: false,
      },
    };
  }
  return { rows: next, unmatched };
}

/** A per-track search's results: the top one pre-selected, but flagged for review. */
export function applyAppleSearch(
  rows: AlbumRows,
  trackId: string,
  results: AppleMusicResult[] | null,
  /** The owner's own search: a top result re-includes the link. */
  override = false,
): AlbumRows {
  const row = rows[trackId];
  if (!row) return rows;
  let options = row.apple.options;
  for (const result of results ?? []) options = addOption(options, appleOption(result));
  const top = appleOption(results?.[0]);
  return {
    ...rows,
    [trackId]: {
      ...row,
      draft: {
        ...row.draft,
        appleMusicUrl: top?.url ?? row.draft.appleMusicUrl,
        appleMusicInclude: override && top ? true : row.draft.appleMusicInclude,
      },
      apple: { confidence: top ? "low" : "none", options, loading: false },
    },
  };
}

function videoUrl(video: DiscogsLookupVideo): string {
  return (video.uri || video.url) ?? "";
}

/**
 * Matches the release's Discogs videos to rows without a YouTube link.
 * Returns the ids still without a confident video, for a YouTube search.
 */
export function applyDiscogsVideos(
  rows: AlbumRows,
  tracks: RowTrack[],
  videos: DiscogsLookupVideo[],
): { rows: AlbumRows; unmatched: string[] } {
  const next: AlbumRows = { ...rows };
  const pending = tracks.filter((track) => next[track.track_id]?.youtube.confidence !== "existing");
  const usable = videos.filter((video) => videoUrl(video));
  const albumArtist = tracks[0]?.artist ?? "";
  const matches = matchTracks(
    pending.map((track) => ({
      index: tracks.indexOf(track),
      title: track.title,
      durationSeconds: track.duration_seconds ?? null,
    })),
    usable.map((video) => ({
      index: null,
      title: videoTrackTitle(video.title ?? "", albumArtist),
      durationSeconds:
        typeof video.duration === "number" ? video.duration : Number(video.duration) || null,
    })),
  );
  const allOptions: LinkOption[] = usable.map((video) => {
    const seconds = typeof video.duration === "number" ? video.duration : Number(video.duration);
    return {
      url: videoUrl(video),
      label: `Discogs: ${video.title ?? videoUrl(video)}`,
      title: video.title ?? videoUrl(video),
      thumbnail: youtubeThumbnail(videoUrl(video)),
      source: "discogs",
      duration: seconds > 0 ? seconds : undefined,
    };
  });
  const unmatched: string[] = [];
  pending.forEach((track, i) => {
    const row = next[track.track_id];
    const { candidate, confidence } = matches[i];
    const options = allOptions.reduce(addOption, row.youtube.options);
    if (candidate === null || confidence !== "high") {
      unmatched.push(track.track_id);
      const guess = candidate === null ? null : allOptions[candidate];
      next[track.track_id] = {
        ...row,
        draft: { ...row.draft, youtubeUrl: guess?.url ?? row.draft.youtubeUrl },
        youtube: { confidence: guess ? "low" : "none", options, loading: true },
      };
      return;
    }
    next[track.track_id] = {
      ...row,
      draft: { ...row.draft, youtubeUrl: allOptions[candidate].url },
      youtube: { confidence: "high", options, loading: false },
    };
  });
  return { rows: next, unmatched };
}

/** A YouTube search's results for a row Discogs could not settle. */
export function applyYouTubeSearch(
  rows: AlbumRows,
  trackId: string,
  results:
    | {
        url?: string;
        title: string;
        channel?: string;
        thumbnail?: string;
        album?: string;
        duration?: number;
      }[]
    | null,
  /** The owner's own search: its top result replaces a guess and re-includes the link. */
  override = false,
): AlbumRows {
  const row = rows[trackId];
  if (!row) return rows;
  let options = row.youtube.options;
  for (const result of results ?? []) {
    options = addOption(
      options,
      result.url
        ? {
            url: result.url,
            label: `${result.title}${result.channel ? ` · ${result.channel}` : ""}`,
            title: result.title,
            channel: result.channel,
            thumbnail: result.thumbnail,
            source: "search",
            album: result.album,
            duration: result.duration,
          }
        : null,
    );
  }
  const keepGuess = !override && row.youtube.confidence === "low" && row.draft.youtubeUrl;
  const top = results?.find((result) => result.url)?.url ?? "";
  return {
    ...rows,
    [trackId]: {
      ...row,
      draft: {
        ...row.draft,
        youtubeUrl: keepGuess ? row.draft.youtubeUrl : top || row.draft.youtubeUrl,
        youtubeInclude: override && top ? true : row.draft.youtubeInclude,
      },
      youtube: {
        confidence: keepGuess || top ? "low" : "none",
        options,
        loading: false,
      },
    },
  };
}

/** Whether a row needs the owner's decision before Save all. */
export function rowNeedsReview(row: AlbumRow, types: EnrichmentTypes): boolean {
  if (!row.include) return false;
  if (types.llm && row.draft.llmInclude && (row.ai === "unsure" || row.ai === "error")) {
    return true;
  }
  if (
    types.appleMusic &&
    row.draft.appleMusicInclude &&
    (row.apple.confidence === "low" || row.apple.confidence === "none")
  ) {
    return true;
  }
  return (
    types.youtube &&
    row.draft.youtubeInclude &&
    (row.youtube.confidence === "low" || row.youtube.confidence === "none")
  );
}

/**
 * Whether a row is finished and confident: included, nothing loading and
 * nothing to check. The album view collapses such rows to one line.
 */
export function rowSettled(row: AlbumRow, types: EnrichmentTypes): boolean {
  if (!row.include) return false;
  if (row.ai === "loading" || row.apple.loading || row.youtube.loading) return false;
  return !rowNeedsReview(row, types);
}

/** Marks a row's link as the owner's choice, so it no longer needs review. */
export function chooseLink(
  rows: AlbumRows,
  trackId: string,
  kind: "apple" | "youtube",
  url: string,
): AlbumRows {
  const row = rows[trackId];
  if (!row) return rows;
  const draft =
    kind === "apple" ? { ...row.draft, appleMusicUrl: url } : { ...row.draft, youtubeUrl: url };
  const include = kind === "apple" ? { appleMusicInclude: !!url } : { youtubeInclude: !!url };
  return {
    ...rows,
    [trackId]: {
      ...row,
      draft: { ...draft, ...include },
      [kind]: { ...row[kind], confidence: url ? "high" : "existing" },
    },
  };
}
