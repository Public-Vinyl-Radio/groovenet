import { http } from "./http";
import type {
  ProviderAlbumMetadataResponse,
  ProviderAppleMusicAlbumMatchRequest,
  ProviderAppleMusicAlbumMatchResponse,
} from "@groovenet/contracts";
import type { YoutubeVideo } from "@/types/track";
import type { AppleMusicResult } from "@/types/apple";

export type YouTubeMusicSearchArgs = {
  title?: string;
  artist?: string;
};

export type YouTubeMusicSearchResponse = {
  results: YoutubeVideo[];
  [k: string]: unknown;
};

export async function fetchYouTubeMusicSearch(
  args: YouTubeMusicSearchArgs,
): Promise<YouTubeMusicSearchResponse> {
  return await http<YouTubeMusicSearchResponse>("/api/providers/youtube/music-search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
}

export type AppleMusicAISearchArgs = {
  title?: string;
  artist?: string;
  album?: string;
  isrc?: string;
};

export type AppleMusicAISearchResponse = {
  results: AppleMusicResult[];
  [k: string]: unknown;
};

export async function fetchAppleMusicAISearch(
  args: AppleMusicAISearchArgs,
): Promise<AppleMusicAISearchResponse> {
  return await http<AppleMusicAISearchResponse>("/api/providers/apple-music/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
}

export type {
  ProviderAlbumMetadataResponse as AlbumMetadataResponse,
  ProviderAlbumMetadataTrack as AlbumMetadataTrack,
  ProviderAppleMusicAlbumMatchRequest as AppleMusicAlbumMatchArgs,
  ProviderAppleMusicAlbumMatchResponse as AppleMusicAlbumMatchResponse,
} from "@groovenet/contracts";

/** One AI call per album (#1390): suggestions for every track, keyed by track_id. */
export async function fetchAlbumMetadata(args: {
  friend_id: number;
  track_ids: string[];
  prompt?: string;
}): Promise<ProviderAlbumMetadataResponse> {
  return await http<ProviderAlbumMetadataResponse>("/api/providers/openai/album-metadata", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(args),
  });
}

/** Finds the album on Apple Music once and matches its tracks (#1390). */
export async function matchAppleMusicAlbum(
  args: ProviderAppleMusicAlbumMatchRequest,
): Promise<ProviderAppleMusicAlbumMatchResponse> {
  return await http<ProviderAppleMusicAlbumMatchResponse>(
    "/api/providers/apple-music/album-match",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    },
  );
}
