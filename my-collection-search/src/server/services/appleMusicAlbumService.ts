import type {
  AppleMusicResult,
  ProviderAppleMusicAlbumMatchRequest,
  ProviderAppleMusicAlbumMatchResponse,
} from "@groovenet/contracts";
import { matchTracks, titleSimilarity } from "@/lib/enrichment/albumTrackMatch";
import { generateAppleMusicDeveloperToken } from "./appleMusicCatalogService";
import { outboundFetch } from "@/server/telemetry/outbound";

const API_ROOT = "https://api.music.apple.com/v1/catalog";
const STOREFRONT = "us";
const ALBUM_CANDIDATES = 5;

type AlbumAttributes = {
  name: string;
  artistName: string;
  url?: string;
  artwork?: { url: string };
  trackCount?: number;
};
type SongAttributes = {
  name: string;
  artistName: string;
  albumName?: string;
  url: string;
  artwork?: { url: string };
  durationInMillis?: number;
  isrc?: string;
  discNumber?: number;
  trackNumber?: number;
};
type AlbumResource = {
  id: string;
  attributes?: AlbumAttributes;
  relationships?: {
    tracks?: { data?: { id: string; type: string; attributes?: SongAttributes }[] };
  };
};

export class AppleMusicAlbumError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
    this.name = "AppleMusicAlbumError";
  }
}

/**
 * Finds the album once and matches the tracks to its tracklist (#1390), so an
 * album's Apple Music links take two catalog requests instead of one search
 * per track, and a confident match needs no click.
 */
export class AppleMusicAlbumService {
  constructor(
    private readonly getToken: () => string = generateAppleMusicDeveloperToken,
    private readonly fetchImpl: typeof fetch = (input, init) =>
      outboundFetch({ provider: "apple_music", op: "album.match" }, input, init),
  ) {}

  private async get<T>(path: string, token: string): Promise<T> {
    const res = await this.fetchImpl(`${API_ROOT}/${STOREFRONT}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new AppleMusicAlbumError(`Apple Music API ${res.status}`);
    return (await res.json()) as T;
  }

  /** The candidate album most like the request: the title first, then the artist, then the track count. */
  pickAlbum(
    albums: AlbumResource[],
    request: Pick<ProviderAppleMusicAlbumMatchRequest, "artist" | "album" | "tracks">,
  ): AlbumResource | null {
    let best: { album: AlbumResource; score: number } | null = null;
    for (const album of albums) {
      const attrs = album.attributes;
      if (!attrs) continue;
      const title = titleSimilarity(attrs.name, request.album);
      const artist = titleSimilarity(attrs.artistName, request.artist);
      if (title < 0.5 || artist < 0.5) continue;
      const countAgrees = attrs.trackCount === request.tracks.length ? 0.2 : 0;
      const score = title + artist + countAgrees;
      if (!best || score > best.score) best = { album, score };
    }
    return best?.album ?? null;
  }

  async match(
    request: ProviderAppleMusicAlbumMatchRequest,
  ): Promise<ProviderAppleMusicAlbumMatchResponse> {
    const token = this.getToken();
    const term = encodeURIComponent(`${request.artist} ${request.album}`);
    const search = await this.get<{ results?: { albums?: { data?: AlbumResource[] } } }>(
      `/search?term=${term}&types=albums&limit=${ALBUM_CANDIDATES}`,
      token,
    );
    const picked = this.pickAlbum(search.results?.albums?.data ?? [], request);
    const none = (): ProviderAppleMusicAlbumMatchResponse => ({
      album: null,
      matches: request.tracks.map((track) => ({
        track_id: track.track_id,
        result: null,
        confidence: "none",
      })),
      tracks: [],
    });
    if (!picked) return none();

    const detail = await this.get<{ data?: AlbumResource[] }>(
      `/albums/${encodeURIComponent(picked.id)}?include=tracks`,
      token,
    );
    const album = detail.data?.[0] ?? picked;
    const songs = (album.relationships?.tracks?.data ?? [])
      .filter((song) => song.type === "songs" && song.attributes)
      .sort(
        (a, b) =>
          (a.attributes?.discNumber ?? 1) - (b.attributes?.discNumber ?? 1) ||
          (a.attributes?.trackNumber ?? 0) - (b.attributes?.trackNumber ?? 0),
      );
    const tracks: AppleMusicResult[] = songs.map((song) => ({
      id: song.id,
      title: song.attributes?.name,
      artist: song.attributes?.artistName,
      album: song.attributes?.albumName,
      url: song.attributes?.url,
      artwork: song.attributes?.artwork?.url,
      duration: song.attributes?.durationInMillis,
      isrc: song.attributes?.isrc,
    }));
    const matched = matchTracks(
      request.tracks.map((track, index) => ({
        index,
        title: track.title,
        durationSeconds: track.duration_seconds ?? null,
      })),
      tracks.map((track, index) => ({
        index,
        title: track.title ?? "",
        durationSeconds: track.duration ? track.duration / 1000 : null,
      })),
    );
    const attrs = album.attributes ?? picked.attributes!;
    return {
      album: {
        id: album.id,
        title: attrs.name,
        artist: attrs.artistName,
        url: attrs.url,
        artwork: attrs.artwork?.url,
      },
      matches: request.tracks.map((track, i) => {
        const { candidate, confidence } = matched[i];
        return {
          track_id: track.track_id,
          result: candidate === null ? null : tracks[candidate],
          confidence,
        };
      }),
      tracks,
    };
  }
}

export const appleMusicAlbumService = new AppleMusicAlbumService();
