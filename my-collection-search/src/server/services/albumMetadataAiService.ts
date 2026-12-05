import { getTrackMetadataPromptForFriend } from "@/lib/serverPrompts";
import { genreRepository } from "@/server/repositories/genreRepository";
import { trackGenreRepository } from "@/server/repositories/trackGenreRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import {
  albumContextLines,
  genreEnumNames,
  MAX_SUGGESTED_DESCRIPTORS,
  MAX_SUGGESTED_GENRES,
  toGenreChoices,
  type AlbumGenreContext,
  type GenreChoice,
} from "@/server/genres/enrichmentGenres";
import {
  emptyUsage,
  fetchStructured,
  toSuggestion,
  TrackMetadataError,
  type AiUsage,
  type TrackMetadataSuggestion,
} from "./trackMetadataAiService";

/**
 * One structured call covers at most this many tracks (#1390). Longer albums
 * are split into even chunks, so a 16-track album is two calls of 8, not 15 + 1.
 * Past this, per-track detail is where quality is expected to slip.
 */
export const MAX_TRACKS_PER_CALL = 15;
/** The most tracks one request may name. */
export const MAX_ALBUM_TRACKS = 100;

/** Output budget per call: the per-track call's 300 for each track, plus room for reasoning. */
const OUTPUT_TOKENS_BASE = 800;
const OUTPUT_TOKENS_PER_TRACK = 300;

const ALBUM_RULES = `
Album rules:
- You are given one album and its tracklist. Search the web once for the album as a whole, and use what it says about individual tracks where it does.
- Return exactly one entry in "tracks" for every track_id listed, and no others.
- Judge each track on its own. Do not copy one track's genres, descriptors or notes onto another unless the evidence says they are the same; an interlude, a remix or a vocal track usually differs from the rest.
- Notes must be about that track (1-2 sentences). If nothing specific is known about a track, say so briefly rather than describing the album.
- Set a track's "artist_match_confidence" to "low" when you cannot tell the exact recording apart; its other fields are then ignored.
`.trim();

export type AlbumTrackStatus = "ok" | "low_confidence" | "missing";
export type AlbumTrackSuggestion = TrackMetadataSuggestion & { status: AlbumTrackStatus };
export type AlbumMetadataResult = {
  tracks: Record<string, AlbumTrackSuggestion>;
  usage: AiUsage;
};

type AlbumTrackRow = {
  track_id: string;
  title: string;
  artist: string;
  album?: string | null;
  year?: string | number | null;
  position?: string | number | null;
  duration?: string | null;
  duration_seconds?: number | null;
  release_id?: string | null;
};

type AlbumMetadataItem = {
  track_id: string;
  genres: string[];
  descriptors: string[];
  notes: string;
  artist_match_confidence: "high" | "low";
};

type AlbumModelOutput = {
  needs_search: boolean;
  tracks: AlbumMetadataItem[];
};

/** Splits `items` into the fewest chunks of at most `max`, as even as possible. */
export function splitIntoChunks<T>(items: T[], max = MAX_TRACKS_PER_CALL): T[][] {
  if (items.length === 0) return [];
  const count = Math.ceil(items.length / max);
  const size = Math.ceil(items.length / count);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

/**
 * The album call's structured output: one entry per track, `track_id`
 * constrained to the chunk's ids, genres to the same taxonomy enum as the
 * per-track call (#374).
 */
export function buildAlbumMetadataSchema(genreNames: string[], trackIds: string[]) {
  return {
    type: "json_schema" as const,
    name: "album_track_metadata",
    schema: {
      type: "object",
      properties: {
        needs_search: { type: "boolean" },
        tracks: {
          type: "array",
          maxItems: trackIds.length,
          items: {
            type: "object",
            properties: {
              track_id: { type: "string", enum: trackIds },
              genres: {
                type: "array",
                items:
                  genreNames.length > 0 ? { type: "string", enum: genreNames } : { type: "string" },
                maxItems: genreNames.length > 0 ? MAX_SUGGESTED_GENRES : 0,
              },
              descriptors: {
                type: "array",
                items: { type: "string" },
                maxItems: MAX_SUGGESTED_DESCRIPTORS,
              },
              notes: { type: "string" },
              artist_match_confidence: { type: "string", enum: ["high", "low"] },
            },
            required: ["track_id", "genres", "descriptors", "notes", "artist_match_confidence"],
            additionalProperties: false,
          },
        },
      },
      required: ["needs_search", "tracks"],
      additionalProperties: false,
    },
    strict: true,
  };
}

function isAlbumModelOutput(value: unknown): value is AlbumModelOutput {
  const maybe = value as Partial<AlbumModelOutput>;
  return typeof maybe.needs_search === "boolean" && Array.isArray(maybe.tracks);
}

function formatDuration(track: AlbumTrackRow): string {
  if (typeof track.duration_seconds === "number" && Number.isFinite(track.duration_seconds)) {
    const total = Math.round(track.duration_seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }
  return track.duration ? String(track.duration).trim() : "";
}

/** The user prompt for one chunk: the album, its genre context, then the chunk's tracks. */
export function buildAlbumPrompt(args: {
  basePrompt: string;
  tracks: AlbumTrackRow[];
  chunk: AlbumTrackRow[];
  context: AlbumGenreContext;
  albumMeta: { label?: string | null; country?: string | null };
}): string {
  const first = args.tracks[0];
  const albumArtist = first?.artist ?? "";
  const year = first?.year === null || first?.year === undefined ? "" : String(first.year).trim();
  const header = [
    args.basePrompt.trim(),
    `Return a JSON object with "needs_search" and "tracks": one entry per track below with track_id, genres, descriptors, notes, artist_match_confidence.`,
    `Album: ${first?.album ?? ""}`,
    `Album artist: ${albumArtist}`,
    year && year !== "0" ? `Year: ${year}` : "",
    args.albumMeta.label ? `Label: ${args.albumMeta.label}` : "",
    args.albumMeta.country ? `Country: ${args.albumMeta.country}` : "",
    first?.release_id ? `Discogs Release ID: ${first.release_id}` : "",
    `Tracks on the album: ${args.tracks.length}`,
    ...albumContextLines(args.context),
  ].filter(Boolean);
  const lines = args.chunk.map((track) => {
    const parts = [
      `track_id: ${track.track_id}`,
      track.position ? `position: ${track.position}` : "",
      `title: ${track.title}`,
      track.artist && track.artist !== albumArtist ? `artist: ${track.artist}` : "",
      formatDuration(track) ? `duration: ${formatDuration(track)}` : "",
    ].filter(Boolean);
    return `- ${parts.join(" | ")}`;
  });
  return [...header, "Tracklist:", ...lines].join("\n");
}

const LOW_CONFIDENCE: TrackMetadataSuggestion = { genres: [], descriptors: [], notes: "" };

/** The model's entries for a chunk, mapped back to its tracks. */
export function mapChunkResult(
  chunk: AlbumTrackRow[],
  result: AlbumModelOutput,
  choices: GenreChoice[],
): Record<string, AlbumTrackSuggestion> {
  const byId = new Map<string, AlbumMetadataItem>();
  for (const item of result.tracks ?? []) {
    if (item && typeof item.track_id === "string" && !byId.has(item.track_id)) {
      byId.set(item.track_id, item);
    }
  }
  const out: Record<string, AlbumTrackSuggestion> = {};
  for (const track of chunk) {
    const item = byId.get(track.track_id);
    if (!item) {
      out[track.track_id] = { ...LOW_CONFIDENCE, status: "missing" };
    } else if (item.artist_match_confidence !== "high") {
      out[track.track_id] = { ...LOW_CONFIDENCE, status: "low_confidence" };
    } else {
      out[track.track_id] = { ...toSuggestion(item, choices), status: "ok" };
    }
  }
  return out;
}

async function loadContext(
  first: AlbumTrackRow,
  friendId: number,
): Promise<{ context: AlbumGenreContext; label?: string | null; country?: string | null }> {
  const empty: AlbumGenreContext = { albumGenres: [], albumStyles: [], releaseGenres: [] };
  const track = await trackRepository.findTrackWithAlbumMetadata(first.track_id, friendId);
  if (!track) return { context: empty };
  return {
    context: {
      albumGenres: track.album_genres ?? track.genres ?? [],
      albumStyles: track.album_styles ?? track.styles ?? [],
      // Every track is being enriched, so none is excluded.
      releaseGenres: track.release_id
        ? await trackGenreRepository.listReleaseGenreCounts(track.release_id, friendId, "")
        : [],
    },
    label: track.album_label,
    country: track.album_country,
  };
}

/**
 * Genres, descriptors and notes for every track of an album, from one
 * structured call (and one web search) per `MAX_TRACKS_PER_CALL` tracks (#1390),
 * instead of one search-backed call per track. Same taxonomy enum and
 * guardrails as `generateTrackMetadata`; a chunk whose search-backed pass fails
 * is retried without search.
 */
export async function generateAlbumMetadata(args: {
  friendId: number;
  trackIds: string[];
  basePrompt?: string;
}): Promise<AlbumMetadataResult> {
  if (!process.env.OPENAI_API_KEY) {
    throw new TrackMetadataError("Missing OPENAI_API_KEY env variable", 500);
  }
  const trackIds = [...new Set(args.trackIds)];
  if (trackIds.length === 0) throw new TrackMetadataError("No tracks given", 400);
  if (trackIds.length > MAX_ALBUM_TRACKS) {
    throw new TrackMetadataError(`At most ${MAX_ALBUM_TRACKS} tracks per request`, 400);
  }

  const rows = (await trackRepository.findTracksByRefsPreservingOrder(
    trackIds.map((track_id) => ({ track_id, friend_id: args.friendId })),
  )) as unknown as AlbumTrackRow[];
  const usage = emptyUsage();
  const tracks: Record<string, AlbumTrackSuggestion> = {};
  for (const id of trackIds) tracks[id] = { ...LOW_CONFIDENCE, status: "missing" };
  if (rows.length === 0) throw new TrackMetadataError("Tracks not found", 404);

  const [systemPrompt, genreRows, loaded] = await Promise.all([
    getTrackMetadataPromptForFriend(args.friendId),
    genreRepository.listFlat(),
    loadContext(rows[0], args.friendId),
  ]);
  const choices = toGenreChoices(genreRows);
  const genreNames = genreEnumNames(choices, loaded.context);
  const system = `${systemPrompt}\n\n${ALBUM_RULES}`;

  const results = await Promise.all(
    splitIntoChunks(rows).map(async (chunk) => {
      const request = {
        systemPrompt: system,
        prompt: buildAlbumPrompt({
          basePrompt: args.basePrompt ?? "",
          tracks: rows,
          chunk,
          context: loaded.context,
          albumMeta: { label: loaded.label, country: loaded.country },
        }),
        schema: buildAlbumMetadataSchema(
          genreNames,
          chunk.map((track) => track.track_id),
        ),
        maxOutputTokens: OUTPUT_TOKENS_BASE + OUTPUT_TOKENS_PER_TRACK * chunk.length,
        isValid: isAlbumModelOutput,
        usage,
        label: "album-metadata",
      };
      let result: AlbumModelOutput;
      try {
        result = await fetchStructured({ ...request, useSearch: true, maxToolCalls: 1 });
      } catch (error) {
        console.warn("[album-metadata] search-backed pass failed, retrying without search:", error);
        result = await fetchStructured({ ...request, useSearch: false });
      }
      if (result.needs_search) {
        console.warn("[album-metadata] model signaled unresolved uncertainty");
      }
      return mapChunkResult(chunk, result, choices);
    }),
  );
  for (const chunkResult of results) Object.assign(tracks, chunkResult);
  return { tracks, usage };
}
