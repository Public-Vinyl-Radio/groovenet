import { z } from "zod";
import {
  albumCreateResponseSchema,
  albumDeleteResponseSchema,
  albumDetailResponseSchema,
  albumDiscogsRawResponseSchema,
  albumPlayableStructureResponseSchema,
  albumSearchQuerySchema,
  albumSearchResponseSchema,
  albumUpdateBodySchema,
  albumUpdateResponseSchema,
  albumUpsertWithTracksResponseSchema,
  queueAlbumDownloadsResponseSchema,
} from "@/api-contract/schemas";
import type { CreateAlbumRequest, UpdateAlbumWithTracksParams } from "@/types/albumMetadata";
import type { Album, Track } from "@/types/track";
import { http } from "@/services/http";
import type {
  AlbumAbout,
  AlbumContext,
  AlbumExtractedFacts,
  AlbumYourCopy,
  AlbumBandcamp,
  AlbumBandcampDecision,
  AlbumMarket,
  AlbumMarketRefreshResponse,
  AlbumPromotion,
  AlbumPromotionDetail,
  AlbumPromotionKeepResponse,
  AlbumPromotionPairOverride,
  AlbumPromotionPromoteResponse,
  ExtractedFactUpdate,
} from "@groovenet/contracts";

export type AlbumDiscogsRawResponse = z.infer<typeof albumDiscogsRawResponseSchema>;
export type AlbumPlayableStructureResponse = z.infer<typeof albumPlayableStructureResponseSchema>;
export type CreateAlbumApiResponse = z.infer<typeof albumCreateResponseSchema>;
export type CreateAlbumResponse = Omit<CreateAlbumApiResponse, "album" | "tracks"> & {
  album: Album;
  tracks: Track[];
};
// `genre` and `similar_exclude` are preprocessed in the schema, so their
// input types would be `unknown`.
export type AlbumSearchParams = Omit<
  z.input<typeof albumSearchQuerySchema>,
  "genre" | "similar_exclude" | "artist" | "year_min" | "year_max"
> & {
  /** Inclusive bounds on the original year, else the pressing year (#1338). */
  year_min?: number;
  year_max?: number;
  /** Genre slugs (#375); any of them matches, each with its subgenres. */
  genre?: string[];
  /** Artist slugs (#709); any of them matches, by credit. */
  artist?: string[];
  /** Related-genre ids already removed by the caller (#485); never re-added. */
  similar_exclude?: string[];
};
export type AlbumSearchApiResponse = z.infer<typeof albumSearchResponseSchema>;
export type AlbumSearchResponse = Omit<AlbumSearchApiResponse, "hits"> & {
  hits: Album[];
};
export type AlbumDetailApiResponse = z.infer<typeof albumDetailResponseSchema>;
export type AlbumDetailResponse = Omit<AlbumDetailApiResponse, "album" | "tracks"> & {
  album: Album;
  tracks: Track[];
};
export type AlbumUpdateParams = z.input<typeof albumUpdateBodySchema>;
export type AlbumUpdateApiResponse = z.infer<typeof albumUpdateResponseSchema>;
export type AlbumUpdateResponse = Omit<AlbumUpdateApiResponse, "album"> & {
  album: Album;
};
export type QueueAlbumDownloadsResponse = z.infer<typeof queueAlbumDownloadsResponseSchema>;
export type AlbumDeleteResponse = z.infer<typeof albumDeleteResponseSchema>;
export type UpsertAlbumWithTracksApiResponse = z.infer<typeof albumUpsertWithTracksResponseSchema>;
export type UpsertAlbumWithTracksResponse = Omit<
  UpsertAlbumWithTracksApiResponse,
  "album" | "tracks"
> & {
  album: Album;
  tracks: Track[];
};

export async function fetchAlbumDiscogsRawRelease(
  releaseId: string,
  friendId: number,
): Promise<AlbumDiscogsRawResponse> {
  return await http<AlbumDiscogsRawResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}/discogs-raw?friend_id=${friendId}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
}

export async function createAlbum(data: CreateAlbumRequest): Promise<CreateAlbumResponse> {
  const formData = new FormData();
  formData.append("album", JSON.stringify(data.album));
  formData.append("tracks", JSON.stringify(data.tracks));
  formData.append("friend_id", data.friend_id.toString());
  if (data.coverArt) {
    formData.append("cover_art", data.coverArt);
  }

  return await http<CreateAlbumResponse>("/api/albums/create", {
    method: "POST",
    body: formData,
  });
}

export async function searchAlbums(params: AlbumSearchParams): Promise<AlbumSearchResponse> {
  const searchParams = new URLSearchParams();
  if (params.q) searchParams.append("q", params.q);
  if (params.sort) searchParams.append("sort", params.sort);
  if (typeof params.friend_id === "number") {
    searchParams.append("friend_id", String(params.friend_id));
  }
  if (typeof params.limit === "number") searchParams.append("limit", String(params.limit));
  if (typeof params.offset === "number") searchParams.append("offset", String(params.offset));
  if (params.missing_library_identifier) searchParams.append("missing_library_identifier", "1");
  if (params.missing_audio) searchParams.append("missing_audio", "1");
  if (params.year_min !== undefined) searchParams.append("year_min", String(params.year_min));
  if (params.year_max !== undefined) searchParams.append("year_max", String(params.year_max));
  if (params.missing_local_cover_art_url) {
    searchParams.append("missing_local_cover_art_url", "1");
  }
  for (const genre of params.genre ?? []) searchParams.append("genre", genre);
  if (params.include_similar) searchParams.append("include_similar", "1");
  if (typeof params.similar_limit === "number") {
    searchParams.append("similar_limit", String(params.similar_limit));
  }
  for (const id of params.similar_exclude ?? []) searchParams.append("similar_exclude", id);
  for (const artist of params.artist ?? []) searchParams.append("artist", artist);
  // Omitted means owned + wanted (#1384); passed only when asked for.
  if (params.ownership?.length) searchParams.append("ownership", params.ownership.join(","));

  const query = searchParams.toString();
  const path = query ? `/api/albums?${query}` : "/api/albums";
  return await http<AlbumSearchResponse>(path, {
    method: "GET",
    cache: "no-store",
  });
}

export async function getAlbumWithTracks(
  releaseId: string,
  friendId: number,
): Promise<AlbumDetailResponse> {
  return await http<AlbumDetailResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}?friend_id=${friendId}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
}

/** "About this record" (#1331): stored Discogs facts for one album in one library. */
export async function getAlbumAbout(releaseId: string, friendId: number): Promise<AlbumAbout> {
  return await http<AlbumAbout>(
    `/api/albums/${encodeURIComponent(releaseId)}/about?friend_id=${friendId}`,
    { method: "GET" },
  );
}

/** Album context from open sources (#1371): what the backfill stored; never fetches outside. */
export async function getAlbumContext(releaseId: string, friendId: number): Promise<AlbumContext> {
  return await http<AlbumContext>(
    `/api/albums/${encodeURIComponent(releaseId)}/context?friend_id=${friendId}`,
    { method: "GET" },
  );
}

/** Hide or show the album's Wikipedia summary for every library (owner only). */
export async function updateAlbumWikipedia(
  releaseId: string,
  friendId: number,
  hidden: boolean,
): Promise<AlbumContext> {
  return await http<AlbumContext>(
    `/api/albums/${encodeURIComponent(releaseId)}/wikipedia?friend_id=${friendId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hidden }),
    },
  );
}

/** Facts a local model extracted from the album's text, each with its passage (#1334). */
export async function getAlbumExtractedFacts(
  releaseId: string,
  friendId: number,
): Promise<AlbumExtractedFacts> {
  return await http<AlbumExtractedFacts>(
    `/api/albums/${encodeURIComponent(releaseId)}/extracted-facts?friend_id=${friendId}`,
    { method: "GET" },
  );
}

/** Edit, reset (`value: null`) or hide one extracted fact for every library (owner only). */
export async function updateAlbumExtractedFact(
  releaseId: string,
  friendId: number,
  factId: number,
  change: ExtractedFactUpdate,
): Promise<AlbumExtractedFacts> {
  return await http<AlbumExtractedFacts>(
    `/api/albums/${encodeURIComponent(releaseId)}/extracted-facts/${factId}?friend_id=${friendId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(change),
    },
  );
}

/** "Your copy" (#1332): the record's spins, care and visible playlists, summarised. */
export async function getAlbumYourCopy(
  releaseId: string,
  friendId: number,
): Promise<AlbumYourCopy> {
  return await http<AlbumYourCopy>(
    `/api/albums/${encodeURIComponent(releaseId)}/your-copy?friend_id=${friendId}`,
    { method: "GET" },
  );
}

/** "Where to buy" (#1396): the last stored Discogs marketplace refresh for a wanted album. */
export async function getAlbumMarket(releaseId: string, friendId: number): Promise<AlbumMarket> {
  return await http<AlbumMarket>(
    `/api/albums/${encodeURIComponent(releaseId)}/market?friend_id=${friendId}`,
    { method: "GET" },
  );
}

/** Ask for a refresh now; it runs in the background and the panel polls for the result. */
export async function refreshAlbumMarket(
  releaseId: string,
  friendId: number,
): Promise<AlbumMarketRefreshResponse> {
  return await http<AlbumMarketRefreshResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}/market?friend_id=${friendId}`,
    { method: "POST" },
  );
}

/** Look the album up on Bandcamp now (#1397); runs in the background and the panel polls for it. */
export async function refreshAlbumBandcamp(
  releaseId: string,
  friendId: number,
): Promise<AlbumMarketRefreshResponse> {
  return await http<AlbumMarketRefreshResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}/bandcamp?friend_id=${friendId}`,
    { method: "POST" },
  );
}

/** Confirm or reject the Bandcamp match (#1397); owner profile only. */
export async function decideAlbumBandcamp(
  releaseId: string,
  friendId: number,
  decision: AlbumBandcampDecision["decision"],
): Promise<AlbumBandcamp> {
  return await http<AlbumBandcamp>(
    `/api/albums/${encodeURIComponent(releaseId)}/bandcamp?friend_id=${friendId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    },
  );
}

/** Pending promotions (#1387) for a library; with `releaseId`, only those naming that album. */
export async function listAlbumPromotions(
  friendId: number,
  releaseId?: string,
): Promise<AlbumPromotion[]> {
  const params = new URLSearchParams({ friend_id: String(friendId) });
  if (releaseId) params.set("release_id", releaseId);
  const res = await http<{ promotions: AlbumPromotion[] }>(`/api/albums/promotions?${params}`, {
    method: "GET",
  });
  return res.promotions;
}

/** One promotion with both tracklists and the mapping a promote would use. */
export async function getAlbumPromotion(id: number): Promise<AlbumPromotionDetail> {
  return await http<AlbumPromotionDetail>(`/api/albums/promotions/${id}`, { method: "GET" });
}

/** Promote with the owner's pair fixes. */
export async function promoteAlbumPromotion(
  id: number,
  pairs: AlbumPromotionPairOverride[],
): Promise<AlbumPromotionPromoteResponse> {
  return await http<AlbumPromotionPromoteResponse>(`/api/albums/promotions/${id}/promote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pairs }),
  });
}

/** Keep both albums; the pair is not offered again. */
export async function keepAlbumPromotion(id: number): Promise<AlbumPromotionKeepResponse> {
  return await http<AlbumPromotionKeepResponse>(`/api/albums/promotions/${id}/keep`, {
    method: "POST",
  });
}

export async function getAlbumPlayableStructure(
  releaseId: string,
  friendId: number,
): Promise<AlbumPlayableStructureResponse> {
  return await http<AlbumPlayableStructureResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}/playable-structure?friend_id=${friendId}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
}

export async function updateAlbum(params: AlbumUpdateParams): Promise<AlbumUpdateResponse> {
  return await http<AlbumUpdateResponse>("/api/albums", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
}

export async function deleteAlbum(
  releaseId: string,
  friendId: number,
): Promise<AlbumDeleteResponse> {
  return await http<AlbumDeleteResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}?friend_id=${friendId}`,
    {
      method: "DELETE",
    },
  );
}

export async function queueAlbumDownloads(
  releaseId: string,
  friendId: number,
): Promise<QueueAlbumDownloadsResponse> {
  return await http<QueueAlbumDownloadsResponse>(
    `/api/albums/${encodeURIComponent(releaseId)}/download?friend_id=${friendId}`,
    {
      method: "POST",
    },
  );
}

export async function upsertAlbumWithTracks(
  params: UpdateAlbumWithTracksParams,
): Promise<UpsertAlbumWithTracksResponse> {
  const formData = new FormData();
  formData.append("release_id", params.release_id);
  formData.append("album", JSON.stringify(params.album));
  formData.append("tracks", JSON.stringify(params.tracks));
  formData.append("friend_id", params.friend_id.toString());

  if (params.coverArt) {
    formData.append("cover_art", params.coverArt);
  }

  return await http<UpsertAlbumWithTracksResponse>("/api/albums/upsert", {
    method: "POST",
    body: formData,
  });
}
