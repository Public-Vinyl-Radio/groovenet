import type {
  AlbumExtractedFacts,
  AlbumBandcamp,
  AlbumBandcampDecision,
  AlbumMarket,
  AlbumMarketRefreshResponse,
  AlbumPromotion,
  WantlistAddRequest,
  WantlistAddResponse,
  WantlistRemoveResponse,
  ExplorationEventInput,
  ExplorationEventsResponse,
  ExplorationKind,
  ExplorationListResponse,
  ExplorationSource,
  ExplorationSubjectsResponse,
  ExplorationTopicsResponse,
  BandcampDiscographyResponse,
  ExploreResponse,
  DiscogsDiscographyResponse,
  DiscogsExploreFormats,
  DiscogsLabelResponse,
  DiscogsMasterResponse,
  DiscogsSearchResponse,
  DiscogsSearchSort,
  AlbumPromotionDetail,
  AlbumPromotionKeepResponse,
  AlbumPromotionListQuery,
  AlbumPromotionPromoteRequest,
  AlbumPromotionPromoteResponse,
  AlbumFactsBackfillEstimate,
  AlbumFactsBackfillRequest,
  AlbumFactsBackfillRun,
  ExtractedFactUpdate,
  LocalModelSettings,
  AlbumContext,
  AlbumContextBackfillRequest,
  AlbumContextBackfillRun,
  ArtistAbout,
  ArtistAboutBackfillRequest,
  ArtistAboutBackfillRun,
  ArtistContextBackfillRequest,
  ArtistContextBackfillRun,
  ArtistImageChoice,
  OpenDataSettings,
} from "@groovenet/contracts";
import type { RankingProfileFile, RankingProfileImportResponse } from "@groovenet/contracts";
import type {
  ArtistSplitProposal,
  ArtistReviewAction,
  ArtistReviewDetail,
  ArtistReviewResult,
} from "@groovenet/contracts";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { serverPlayerStreamEventSchema } from "@groovenet/contracts";
import type {
  HomeQuery,
  HomeResponse,
  CreateServerPlayer,
  ServerPlayer,
  ServerPlayerCommandInput,
  ServerPlayerCommandResult,
  ServerPlayerDevice,
} from "@groovenet/contracts";
import axios, { type AxiosInstance, type AxiosRequestConfig } from "axios";
import { readFileSync } from "fs";
import { Agent as HttpsAgent } from "https";
import { checkPlaylist, type PlaylistCheck, type PlaylistCheckOptions } from "./playlistCheck.js";
import type {
  Track,
  TrackRestoreResponse,
  Playlist,
  PlaylistDetail,
  PlaylistSpinsInput,
  PlaylistSpinsResult,
  PlaylistTrackRef,
  PlaylistVisibility,
  LiveSet,
  LiveSetDeleteResponse,
  LiveSetMutationResponse,
  LiveSetUpdate,
  Friend,
  FriendListResponse,
  AppearancePaletteId,
  AppearanceSettings,
  AppearanceSettingsUpdate,
  GenreTreeResponse,
  GenreSimilarResponse,
  GenreSimilarQuery,
  Genre,
  GenreCreateInput,
  GenreUpdateInput,
  GenreAliasResponse,
  GenreMergeResponse,
  GenreReconciliationRequest,
  GenreReconciliationRun,
  GenreReconciliationCoverage,
  GenreProposal,
  GenreProposalQuery,
  GenreProposalListResponse,
  GenreProposalUpdate,
  GenreProposalApplyResult,
  GenreProposalDecision,
  GenreProposalDecisionResult,
  GenreProposalSnapshot,
  GenreProposalTrack,
  AlbumSearchQuery,
  AlbumSearchResponse,
  AlbumDetail,
  AlbumPlayableStructure,
  AlbumUpdate,
  AlbumDownloadResult,
  AlbumUpdateResponse,
  AlbumDeleteResponse,
  SpinCreateInput,
  SpinCreateResponse,
  SpinDeleteResponse,
  SpinUpdateInput,
  SpinUpdateResponse,
  SpinListQuery,
  SpinListResponse,
  SpinRecapQuery,
  SpinRecapResponse,
  SpinTopTracksQuery,
  SpinTopTracksResponse,
  TrackSearchMode,
  TrackSearchQuery,
  TrackSearchResponse,
  TrackUpdate,
  SimilarIdentityResponse,
  SimilarVibeResponse,
  IdentitySimilarityQuery,
  SimilarityQuery,
  RecommendationCandidatesResponse,
  RecommendationCandidatesQuery,
  RankingActiveResponse,
  RankingActiveUpdate,
  RankingProfile,
  RankingProfileDeleteResponse,
  RankingProfileDraftInput,
  RankingProfileEntry,
  RankingProfilesResponse,
  AudioMetadataBackfillRequest,
  AudioMetadataBackfillRun,
  TrackAudioFilesBackfillResponse,
  EmbeddedTagsBackfillRequest,
  EmbeddedTagsBackfillRun,
  AlbumAbout,
  AlbumAboutBackfillRequest,
  AlbumAboutBackfillRun,
  TrackLyrics,
  TrackLyricsDeleteResponse,
  IsrcBackfillRequest,
  IsrcBackfillRun,
  FingerprintIndexRequest,
  FingerprintIndexRun,
  EmbeddingBackfillRequest,
  EmbeddingBackfillRun,
  EmbeddingBackfillDryRun,
  EmbeddingStatus,
  StorageResponse,
  UsageIngestBody,
  UsageIngestResponse,
  UsageQuery,
  UsageResponse,
  OrphansQuery,
  ArtistListQuery,
  ArtistListResponse,
  ArtistPageResponse,
  ArtistReconcileRequest,
  ArtistReconcileResponse,
  OrphansResponse,
  OrphanScanStartResponse,
  TrashActionBody,
  TrashActionResponse,
  TrashListResponse,
  TrashOrphansBody,
  TrashResponse,
  DetectionListResponse,
  DetectionQuery,
  IngestListResponse,
  IngestPipelineStats,
  SpinAggregateRequest,
  SpinAggregateResult,
  SetRecording,
  SetDerivation,
  SetDerivationRequest,
  SetDerivationView,
  SetDerivationViewQuery,
  RecordActionInput,
  RecordActionListQuery,
  RecordActionListResponse,
  RecordActionResult,
  RecordCareQuery,
  RecordCareQueueQuery,
  RecordCareQueueResponse,
  RecordCareProgressQuery,
  RecordCareProgressResponse,
  RecordCareResponse,
  RecordCareSummary,
  RecordCareSummaryQuery,
  RecordActionVoidResponse,
  RecordCopy,
  RecordCopyCreateInput,
  RecordCopyDefaultUpdateInput,
  RecordCopyDeleteResponse,
  RecordCopyListItem,
  RecordCopyListResponse,
  RecordCopyResponse,
  RecordCopyUpdateInput,
  RecordCareLogQuery,
  RecordCareLogResponse,
  RecordCareSession,
  RecordCareSessionCreate,
  RecordCareSessionMutationResponse,
  RecordCareSessionVoidResponse,
  RecordCareStackDiscardResponse,
  RecordCareStackListQuery,
  RecordCareStackListResponse,
  RecordCareItemReplace,
  RecordCareStackPull,
  RecordCareStackPullResponse,
  RecordCareStackReplace,
  RecordCareStackReplaceResponse,
  RecordCareStackResponse,
  PlaylistOptimizerMode,
  OptimizedPlaylist,
  RankingApplied,
  RankingRef,
  ProvidersListResponse,
  NotificationPreferencesResponse,
  NotificationPreferencesUpdate,
  NotificationStatusResponse,
  NotificationTestRequest,
  NotificationTestResponse,
  AlbumOfTheDayOpenBody,
  AlbumOfTheDayOpenResponse,
  AlbumOfTheDayQuery,
  AlbumOfTheDayResponse,
  AlbumOfTheDayStatsQuery,
  AlbumOfTheDayStatsResponse,
} from "./types.js";

export interface GroovenetClientConfig {
  baseUrl: string;
  apiKey?: string;
  /** Separate household/admin key; never falls back to collection credentials. */
  playerApiKey?: string;
  /**
   * Path to a PEM CA bundle to trust for the API host (an internal CA, e.g.
   * Caddy's local root). Verification stays on; the bundle replaces Node's
   * default roots for requests to `baseUrl`.
   */
  caCert?: string;
  /**
   * Which tool is calling, sent as `X-Groovenet-Client`. The server tags its
   * analytics events with it, so CLI and agent traffic is told apart from the
   * web app's.
   */
  clientName?: "cli" | "mcp";
}

/** Reads a PEM CA bundle, failing with an error that names the path. */
export function readCaCert(path: string): Buffer {
  try {
    return readFileSync(path);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Cannot read CA certificate file "${path}": ${reason}`);
  }
}

export class GroovenetClient {
  private http: AxiosInstance;
  private readonly playerApiKey?: string;

  constructor(private readonly config: GroovenetClientConfig) {
    this.playerApiKey = config.playerApiKey;
    this.config = { ...config, apiKey: process.env.GROOVENET_TOKEN || config.apiKey };
    this.http = axios.create({
      baseURL: config.baseUrl,
      // Arrays repeat the key (`genre=a&genre=b`), as the API reads them, not `genre[]=`.
      paramsSerializer: { indexes: null },
      headers: {
        "Content-Type": "application/json",
        ...(config.clientName ? { "X-Groovenet-Client": config.clientName } : {}),
        ...(this.config.apiKey ? { Authorization: `Bearer ${this.config.apiKey}` } : {}),
      },
      ...(config.caCert ? { httpsAgent: new HttpsAgent({ ca: readCaCert(config.caCert) }) } : {}),
    });
  }

  private async request<T>(
    method: string,
    path: string,
    data?: unknown,
    params?: Record<string, string | number | boolean | string[] | undefined>,
  ): Promise<T> {
    return (await this.send<T>({ method, url: path, data, params })).data;
  }

  /**
   * `request`, for calls that need more of axios than a method and a body — a
   * status to branch on, headers, a streamed upload. Same error unwrapping.
   */
  private async send<T>(config: AxiosRequestConfig): Promise<{ status: number; data: T }> {
    if (config.url?.startsWith("/players")) {
      if (!this.playerApiKey)
        throw new Error(
          "Remote players require player_api_key (PLAYER_API_KEY), separate from api_key.",
        );
      config = {
        timeout: 10000,
        ...config,
        maxRedirects: 0,
        headers: { ...config.headers, Authorization: `Bearer ${this.playerApiKey}` },
      };
    }
    try {
      const res = await this.http.request<T>(config);
      return { status: res.status, data: res.data };
    } catch (error: unknown) {
      if (axios.isAxiosError(error)) {
        const body = error.response?.data as Record<string, unknown> | undefined;
        const msg = body?.error || body?.message || error.message;
        // Validation failures carry the fix in `details` / `invalid`; keep it.
        const extra = body?.details ?? body?.invalid;
        throw new Error(
          `API Error: ${body?.code ? `[${body.code}] ` : ""}${msg}${extra ? ` ${JSON.stringify(extra)}` : ""}`,
        );
      }
      throw error;
    }
  }

  /** Fetch a cover, resolving app-relative uploads without leaking credentials to a CDN. */
  async getArtwork(source: string): Promise<Buffer> {
    const url = new URL(source, this.config.baseUrl);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      throw new Error("Invalid artwork URL");
    const sameOrigin = url.origin === new URL(this.config.baseUrl).origin;
    const { data } = await this.send<ArrayBuffer>({
      method: "GET",
      url: url.href,
      responseType: "arraybuffer",
      timeout: 5000,
      maxContentLength: 4 * 1024 * 1024,
      maxRedirects: 0,
      headers: {
        Authorization: sameOrigin
          ? this.config.apiKey
            ? `Bearer ${this.config.apiKey}`
            : undefined
          : null,
      },
      // An internal CA exception must never apply to third-party artwork hosts.
      ...(sameOrigin ? {} : { httpsAgent: new HttpsAgent() }),
    });
    return Buffer.from(data);
  }

  // ── Tracks ─────────────────────────────────────────────────────────────────

  async searchTracks(query: TrackSearchQuery): Promise<TrackSearchResponse> {
    const params: Record<string, string | number | string[] | undefined> = {
      q: query.query ?? "",
      limit: query.limit ?? 10,
      offset: query.offset ?? 0,
      friend_id: query.filters?.friend_id,
      bpm_min: query.filters?.bpm_min,
      bpm_max: query.filters?.bpm_max,
      key: query.filters?.key,
      star_rating: query.filters?.star_rating,
      year_min: query.filters?.year_min,
      year_max: query.filters?.year_max,
      genre: query.filters?.genre?.length ? query.filters.genre : undefined,
      has_audio: query.filters?.has_audio ? 1 : undefined,
      mode: query.mode && query.mode !== "lexical" ? query.mode : undefined,
    };
    const result = await this.request<{
      hits: Track[];
      estimatedTotalHits: number;
      offset: number;
      limit: number;
      processingTimeMs: number;
      mode?: TrackSearchMode;
      degraded?: boolean;
    }>("GET", "/tracks/search", undefined, params);

    return {
      tracks: result.hits,
      estimatedTotalHits: result.estimatedTotalHits,
      offset: result.offset,
      limit: result.limit,
      processingTimeMs: result.processingTimeMs,
      ...(result.mode ? { mode: result.mode } : {}),
      ...(result.degraded ? { degraded: true } : {}),
    };
  }

  async getTrack(trackId: string, friendId: number): Promise<Track> {
    return this.request<Track>("GET", `/tracks/${trackId}`, undefined, { friend_id: friendId });
  }

  // ── Lyrics (#1171) ─────────────────────────────────────────────────────────

  /**
   * A track's lyrics and who wrote them (`embedded` from the file, `user` typed
   * in), or null when it has none or there is no such track. Your own library
   * only: a friend's track throws rather than returning anything.
   */
  async getTrackLyrics(trackId: string, friendId: number): Promise<TrackLyrics | null> {
    const { status, data } = await this.send<TrackLyrics>({
      method: "GET",
      url: `/tracks/${encodeURIComponent(trackId)}/lyrics`,
      params: { friend_id: friendId },
      validateStatus: (code) => code === 200 || code === 404,
    });
    return status === 200 ? data : null;
  }

  /** Store lyrics as the user's; an embedded re-read (`files tags --force`) never overwrites them. */
  async setTrackLyrics(trackId: string, friendId: number, text: string): Promise<TrackLyrics> {
    return this.request<TrackLyrics>(
      "PUT",
      `/tracks/${encodeURIComponent(trackId)}/lyrics`,
      { text },
      { friend_id: friendId },
    );
  }

  /** Clear a track's lyrics, so the next tag read can fill them from the file again. */
  async deleteTrackLyrics(trackId: string, friendId: number): Promise<TrackLyricsDeleteResponse> {
    return this.request<TrackLyricsDeleteResponse>(
      "DELETE",
      `/tracks/${encodeURIComponent(trackId)}/lyrics`,
      undefined,
      { friend_id: friendId },
    );
  }

  async updateTrack(trackId: string, updates: TrackUpdate, friendId = 1): Promise<Track> {
    return this.request<Track>("PATCH", "/tracks", {
      track_id: trackId,
      friend_id: friendId,
      ...updates,
    });
  }

  async getMissingAppleMusic(
    page = 1,
    pageSize = 50,
    username?: string,
  ): Promise<{ tracks: Track[]; total: number }> {
    const result = await this.request<{
      hits: Track[];
      estimatedTotalHits: number;
    }>("GET", "/tracks/search", undefined, {
      q: "",
      limit: pageSize,
      offset: Math.max(0, page - 1) * pageSize,
      filter: "apple_music_url IS NULL",
    });
    // The current API does not expose a username filter. Keep the parameter
    // for backward compatibility while using the supported collection search.
    void username;
    return { tracks: result.hits, total: result.estimatedTotalHits };
  }

  async batchGetTracks(
    refs: { track_id: string; friend_id: number; position?: number }[],
    options?: { include_vectors?: boolean },
  ): Promise<Track[]> {
    return this.request<Track[]>("POST", "/tracks/batch", {
      tracks: refs,
      ...(options?.include_vectors ? { include_vectors: true } : {}),
    });
  }

  async listDeletedTracks(
    friendId?: number,
    options?: { limit?: number; offset?: number },
  ): Promise<{ tracks: Track[]; total: number }> {
    const params: Record<string, string | number | undefined> = {
      friend_id: friendId,
      limit: options?.limit,
      offset: options?.offset,
    };
    return this.request<{ tracks: Track[]; total: number }>(
      "GET",
      "/tracks/deleted",
      undefined,
      params,
    );
  }

  async restoreTrack(trackId: string, friendId: number): Promise<TrackRestoreResponse> {
    return this.request<TrackRestoreResponse>("POST", `/tracks/${trackId}/restore`, undefined, {
      friend_id: friendId,
    });
  }

  // ── Albums ──────────────────────────────────────────────────────────────────

  async searchAlbums(query: AlbumSearchQuery = {}): Promise<AlbumSearchResponse> {
    const params: Record<string, string | number | string[]> = {
      q: query.q ?? "",
      limit: query.limit ?? 20,
      offset: query.offset ?? 0,
      sort: query.sort ?? "created_at:desc",
    };
    if (query.friend_id != null) params.friend_id = query.friend_id;
    if (query.genre?.length) params.genre = query.genre;
    if (query.year_min != null) params.year_min = query.year_min;
    if (query.year_max != null) params.year_max = query.year_max;
    if (query.ownership?.length) params.ownership = query.ownership.join(",");
    return this.request<AlbumSearchResponse>("GET", "/albums", undefined, params);
  }

  async getAlbum(releaseId: string, friendId: number): Promise<AlbumDetail> {
    return this.request<AlbumDetail>("GET", `/albums/${releaseId}`, undefined, {
      friend_id: friendId,
    });
  }

  /**
   * "About this record" (#1331): credits by role, original year vs. this
   * pressing, cleaned notes and companies, from the saved Discogs release.
   */
  async getAlbumAbout(releaseId: string, friendId: number): Promise<AlbumAbout> {
    return this.request<AlbumAbout>(
      "GET",
      `/albums/${encodeURIComponent(releaseId)}/about`,
      undefined,
      { friend_id: friendId },
    );
  }

  /**
   * "Where to buy" (#1396): the last stored Discogs marketplace refresh for a
   * wanted album. Never calls Discogs; `enabled: false` when the library does
   * not track prices.
   */
  async getAlbumMarket(releaseId: string, friendId: number): Promise<AlbumMarket> {
    return this.request<AlbumMarket>(
      "GET",
      `/albums/${encodeURIComponent(releaseId)}/market`,
      undefined,
      { friend_id: friendId },
    );
  }

  /** Refresh a wanted album's prices now (202; runs in the background). */
  async refreshAlbumMarket(
    releaseId: string,
    friendId: number,
  ): Promise<AlbumMarketRefreshResponse> {
    return this.request<AlbumMarketRefreshResponse>(
      "POST",
      `/albums/${encodeURIComponent(releaseId)}/market`,
      undefined,
      { friend_id: friendId },
    );
  }

  /**
   * Look a wanted album up on Bandcamp now (#1397; 202, runs in the background).
   * 409 when the library has the unofficial lookup off.
   */
  async refreshAlbumBandcamp(
    releaseId: string,
    friendId: number,
  ): Promise<AlbumMarketRefreshResponse> {
    return this.request<AlbumMarketRefreshResponse>(
      "POST",
      `/albums/${encodeURIComponent(releaseId)}/bandcamp`,
      undefined,
      { friend_id: friendId },
    );
  }

  /** Confirm or reject the Bandcamp match (#1397; owner profile only). */
  async decideAlbumBandcamp(
    releaseId: string,
    friendId: number,
    decision: AlbumBandcampDecision["decision"],
  ): Promise<AlbumBandcamp> {
    return this.request<AlbumBandcamp>(
      "PATCH",
      `/albums/${encodeURIComponent(releaseId)}/bandcamp`,
      { decision },
      { friend_id: friendId },
    );
  }

  /**
   * Put a release on the owner's Discogs wantlist and make it a wanted album
   * now (#1416; owner profile only). `outcome: "not_imported"` means Discogs
   * has the want but Groovenet could not ingest it yet (see `error`); the next
   * import picks it up. 409 when the record is already in the collection.
   * `topic` names the dig it came from (#1437): logged with the want and
   * added to its Discogs notes.
   */
  async addToWantlist(
    releaseId: string,
    options: { notes?: string; topic?: string; source?: ExplorationSource } = {},
  ): Promise<WantlistAddResponse> {
    const body: WantlistAddRequest = {
      release_id: releaseId,
      ...(options.notes ? { notes: options.notes } : {}),
      ...(options.topic ? { topic: options.topic } : {}),
      ...(options.source ? { source: options.source } : {}),
    };
    return this.request<WantlistAddResponse>("POST", "/wantlist", body);
  }

  /**
   * Take a release off the owner's Discogs wantlist and mark its album passed
   * now (#1416; owner profile only). Removing one that is not there is
   * `outcome: "unchanged"`, not an error. `topic` names the dig, for the
   * exploration log (#1437).
   */
  async removeFromWantlist(
    releaseId: string,
    options: { topic?: string; source?: ExplorationSource } = {},
  ): Promise<WantlistRemoveResponse> {
    const params = definedParams({ topic: options.topic, source: options.source });
    return this.request<WantlistRemoveResponse>(
      "DELETE",
      `/wantlist/${encodeURIComponent(releaseId)}`,
      undefined,
      Object.keys(params).length > 0 ? params : undefined,
    );
  }

  /**
   * Log exploration events (#1437): shown, viewed, wanted, passed, not
   * interested, notes. Owner profile only. Without a `source` each event takes
   * this client's (cli or mcp), from the `X-Groovenet-Client` header.
   */
  async logExplorations(events: ExplorationEventInput[]): Promise<ExplorationEventsResponse> {
    return this.request<ExplorationEventsResponse>("POST", "/explorations/events", { events });
  }

  /** The profile's exploration log, newest first (#1437). */
  async getExplorations(
    query: { topic?: string; kind?: ExplorationKind[]; since?: string; limit?: number } = {},
  ): Promise<ExplorationListResponse> {
    return this.request<ExplorationListResponse>(
      "GET",
      "/explorations",
      undefined,
      definedParams({
        topic: query.topic,
        kind: query.kind?.length ? query.kind.join(",") : undefined,
        since: query.since,
        limit: query.limit,
      }),
    );
  }

  /** Each explored topic with its counts by kind and last activity (#1437). */
  async getExplorationTopics(): Promise<ExplorationTopicsResponse> {
    return this.request<ExplorationTopicsResponse>("GET", "/explorations/topics");
  }

  /**
   * The latest state of Discogs subjects (#1437), as `type:id`
   * (`master:123`): counts by kind, last action, dismissed. Subjects never
   * logged are left out.
   */
  async getExplorationSubjects(ids: string[]): Promise<ExplorationSubjectsResponse> {
    return this.request<ExplorationSubjectsResponse>("GET", "/explorations/subjects", undefined, {
      ids: ids.join(","),
    });
  }

  /**
   * Explore picks for a genre (slug or id) or a Discogs style (#1438): albums
   * you don't have, by artists you like or new artists linked to records you
   * love, ranked by your taste in that genre, each with its reason and score
   * parts. Builds when nothing is built yet or `refresh` asks (Discogs
   * requests capped, cached by #1418), else re-ranks the cached result; the
   * page returned is logged as shown, with this client as the source. Owner
   * profile only.
   */
  async exploreGenre(
    topic: { genre: string; style?: never } | { style: string; genre?: never },
    options: { limit?: number; offset?: number; refresh?: boolean; requestCap?: number } = {},
  ): Promise<ExploreResponse> {
    return this.request<ExploreResponse>("POST", "/explore", {
      ...topic,
      wait: true,
      ...(options.refresh ? { refresh: true } : {}),
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(options.offset !== undefined ? { offset: options.offset } : {}),
      ...(options.requestCap !== undefined ? { request_cap: options.requestCap } : {}),
    });
  }

  /**
   * The cached Explore result for a genre or style, re-ranked (#1438). Never
   * fetches from Discogs and logs nothing; `state: "not_built"` until a build.
   */
  async getExplore(
    topic: { genre: string; style?: never } | { style: string; genre?: never },
    options: { limit?: number; offset?: number } = {},
  ): Promise<ExploreResponse> {
    return this.request<ExploreResponse>(
      "GET",
      "/explore",
      undefined,
      definedParams({ ...topic, limit: options.limit, offset: options.offset }),
    );
  }

  /**
   * Want an Explore pick (#1438): its release, else its master's main release,
   * goes on the owner's Discogs wantlist, logged under `topic`.
   */
  async wantExplorePick(
    topic: string,
    pick: { master_id?: number | null; release_id?: number | null },
  ): Promise<WantlistAddResponse> {
    return this.request<WantlistAddResponse>("POST", "/explore/want", {
      topic,
      ...(pick.master_id ? { master_id: pick.master_id } : {}),
      ...(pick.release_id ? { release_id: pick.release_id } : {}),
    });
  }

  /**
   * An artist's Discogs discography (#1418), each master or release marked
   * owned / wanted / passed. `artist` is a Discogs artist id or a library slug.
   * Cached on the server; `refresh` asks Discogs again. Owner profile only.
   */
  async getDiscogsDiscography(
    artist: string | number,
    options: DiscogsExploreOptions = {},
  ): Promise<DiscogsDiscographyResponse> {
    return this.request<DiscogsDiscographyResponse>(
      "GET",
      `/discogs/artists/${encodeURIComponent(String(artist))}/discography`,
      undefined,
      exploreParams(options),
    );
  }

  /**
   * A label's Discogs catalogue (#1418), grouped to masters where known and
   * marked against the library. `label` is a Discogs label id, or a label
   * name or slug from the owner's library.
   */
  async getDiscogsLabelReleases(
    label: string | number,
    options: DiscogsExploreOptions = {},
  ): Promise<DiscogsLabelResponse> {
    return this.request<DiscogsLabelResponse>(
      "GET",
      `/discogs/labels/${encodeURIComponent(String(label))}/releases`,
      undefined,
      exploreParams(options),
    );
  }

  /** Discogs masters by style and/or genre (#1418), marked against the library. */
  async searchDiscogs(
    query: DiscogsSearchParams,
    options: DiscogsExploreOptions = {},
  ): Promise<DiscogsSearchResponse> {
    return this.request<DiscogsSearchResponse>("GET", "/discogs/search", undefined, {
      ...definedParams({
        style: query.style,
        genre: query.genre,
        year_from: query.year_from,
        year_to: query.year_to,
        country: query.country,
        sort: query.sort,
      }),
      ...exploreParams(options),
    });
  }

  /**
   * An artist's Bandcamp releases (#1430), matched to the library and the cached
   * Discogs discography. `artist` is a library slug or a Discogs artist id. The
   * Bandcamp page comes only from the artist's Discogs links; `state` says when
   * there is none, the library's Bandcamp lookup is off, or Bandcamp could not
   * be read. Cached on the server; `refresh` reads Bandcamp again. Owner only.
   */
  async getArtistBandcamp(
    artist: string | number,
    options: { refresh?: boolean; topic?: string } = {},
  ): Promise<BandcampDiscographyResponse> {
    return this.request<BandcampDiscographyResponse>(
      "GET",
      `/artists/${encodeURIComponent(String(artist))}/bandcamp`,
      undefined,
      definedParams({ refresh: options.refresh, topic: options.topic }),
    );
  }

  /** A Discogs master (#1418), optionally with its vinyl pressings, marked against the library. */
  async getDiscogsMaster(
    masterId: string | number,
    options: { includeVersions?: boolean; refresh?: boolean } = {},
  ): Promise<DiscogsMasterResponse> {
    return this.request<DiscogsMasterResponse>(
      "GET",
      `/discogs/masters/${encodeURIComponent(String(masterId))}`,
      undefined,
      definedParams({ include_versions: options.includeVersions, refresh: options.refresh }),
    );
  }

  /**
   * Wanted albums bought as another pressing (#1387): pending by default.
   * `release_id` matches either side.
   */
  async listAlbumPromotions(query: AlbumPromotionListQuery = {}): Promise<AlbumPromotion[]> {
    const res = await this.request<{ promotions: AlbumPromotion[] }>(
      "GET",
      "/albums/promotions",
      undefined,
      query,
    );
    return res.promotions;
  }

  /** One promotion with both tracklists and, while pending, the mapping a promote would use. */
  async getAlbumPromotion(id: number): Promise<AlbumPromotionDetail> {
    return this.request<AlbumPromotionDetail>("GET", `/albums/promotions/${id}`);
  }

  /**
   * Move the wanted album's audio, ratings, plays, notes and playlist entries to
   * the owned pressing. `pairs` fixes the mapping; `dry_run` only previews it.
   * A repeat returns the first result with `already_promoted`.
   */
  async promoteAlbumPromotion(
    id: number,
    body: AlbumPromotionPromoteRequest = {},
  ): Promise<AlbumPromotionPromoteResponse> {
    return this.request<AlbumPromotionPromoteResponse>(
      "POST",
      `/albums/promotions/${id}/promote`,
      body,
    );
  }

  /** Keep both: the wanted album stays wanted and the pair is never offered again. */
  async keepAlbumPromotion(id: number): Promise<AlbumPromotionKeepResponse> {
    return this.request<AlbumPromotionKeepResponse>("POST", `/albums/promotions/${id}/keep`);
  }

  /**
   * Parse every saved Discogs release into album facts, then fetch missing
   * master years (rate limited). Returns at once; poll `getAlbumAboutBackfillRun`.
   */
  async updateArtistBio(slug: string, bio: string): Promise<ArtistAbout> {
    return this.request<ArtistAbout>("PATCH", `/artists/${encodeURIComponent(slug)}/about`, {
      bio,
    });
  }
  async uploadArtistImage(slug: string, file: Blob): Promise<ArtistAbout> {
    const form = new FormData();
    form.append("file", file, "artist.jpg");
    return (
      await this.send<ArtistAbout>({
        method: "POST",
        url: `/artists/${encodeURIComponent(slug)}/image`,
        data: form,
        headers: { "Content-Type": undefined },
        maxRedirects: 0,
      })
    ).data;
  }
  async startArtistAboutBackfill(
    request: ArtistAboutBackfillRequest = {},
  ): Promise<ArtistAboutBackfillRun> {
    return this.request<ArtistAboutBackfillRun>("POST", "/artists/about/backfill", request);
  }
  async getArtistAboutBackfillRun(runId: string): Promise<ArtistAboutBackfillRun> {
    return this.request<ArtistAboutBackfillRun>(
      "GET",
      `/artists/about/backfill/${encodeURIComponent(runId)}`,
    );
  }

  /** Pick the shown artist image (#1333); null returns to the default order. */
  async chooseArtistImage(slug: string, choice: ArtistImageChoice | null): Promise<ArtistAbout> {
    return this.request<ArtistAbout>("PUT", `/artists/${encodeURIComponent(slug)}/image/choice`, {
      choice,
    });
  }
  async updateArtistWikipedia(slug: string, hidden: boolean): Promise<ArtistAbout> {
    return this.request<ArtistAbout>("PATCH", `/artists/${encodeURIComponent(slug)}/wikipedia`, {
      hidden,
    });
  }
  async getOpenDataSettings(): Promise<OpenDataSettings> {
    return this.request<OpenDataSettings>("GET", "/settings/open-data");
  }
  async updateOpenDataSettings(enabled: boolean): Promise<OpenDataSettings> {
    return this.request<OpenDataSettings>("PUT", "/settings/open-data", { enabled });
  }
  /** Opt-in open-data backfill (#1333); the server refuses it while open data is off. */
  async startArtistContextBackfill(
    request: ArtistContextBackfillRequest = {},
  ): Promise<ArtistContextBackfillRun> {
    return this.request<ArtistContextBackfillRun>("POST", "/artists/context/backfill", request);
  }
  async getArtistContextBackfillRun(runId: string): Promise<ArtistContextBackfillRun> {
    return this.request<ArtistContextBackfillRun>(
      "GET",
      `/artists/context/backfill/${encodeURIComponent(runId)}`,
    );
  }

  /**
   * Album context from open sources (#1371): the stored Wikipedia summary,
   * Wikidata and MusicBrainz IDs (hints included, flagged) and the album
   * artists' Bandcamp links.
   */
  async getAlbumContext(releaseId: string, friendId: number): Promise<AlbumContext> {
    return this.request<AlbumContext>(
      "GET",
      `/albums/${encodeURIComponent(releaseId)}/context`,
      undefined,
      { friend_id: friendId },
    );
  }
  /** Hide or show the album's Wikipedia summary for every library (owner only). */
  async updateAlbumWikipedia(
    releaseId: string,
    friendId: number,
    hidden: boolean,
  ): Promise<AlbumContext> {
    return this.request<AlbumContext>(
      "PATCH",
      `/albums/${encodeURIComponent(releaseId)}/wikipedia`,
      { hidden },
      { friend_id: friendId },
    );
  }
  /** Opt-in album open-data backfill (#1371); refused while open data is off. */
  async startAlbumContextBackfill(
    request: AlbumContextBackfillRequest = {},
  ): Promise<AlbumContextBackfillRun> {
    return this.request<AlbumContextBackfillRun>("POST", "/albums/context/backfill", request);
  }
  async getAlbumContextBackfillRun(runId: string): Promise<AlbumContextBackfillRun> {
    return this.request<AlbumContextBackfillRun>(
      "GET",
      `/albums/context/backfill/${encodeURIComponent(runId)}`,
    );
  }

  /** Whether album text may go to the local model (#1334), which model, and why not. */
  async getLocalModelSettings(): Promise<LocalModelSettings> {
    return this.request<LocalModelSettings>("GET", "/settings/local-model");
  }
  /** Turn local-model fact extraction on or off (owner only). */
  async updateLocalModelSettings(enabled: boolean): Promise<LocalModelSettings> {
    return this.request<LocalModelSettings>("PUT", "/settings/local-model", { enabled });
  }
  /** Facts a local model extracted from the album's text, each with its source passage. */
  async getAlbumExtractedFacts(releaseId: string, friendId: number): Promise<AlbumExtractedFacts> {
    return this.request<AlbumExtractedFacts>(
      "GET",
      `/albums/${encodeURIComponent(releaseId)}/extracted-facts`,
      undefined,
      { friend_id: friendId },
    );
  }
  /** Edit, reset (`value: null`) or hide one extracted fact for every library (owner only). */
  async updateAlbumExtractedFact(
    releaseId: string,
    friendId: number,
    factId: number,
    change: ExtractedFactUpdate,
  ): Promise<AlbumExtractedFacts> {
    return this.request<AlbumExtractedFacts>(
      "PATCH",
      `/albums/${encodeURIComponent(releaseId)}/extracted-facts/${factId}`,
      change,
      { friend_id: friendId },
    );
  }
  /** What an extraction run would do and how long it should take; calls no model. */
  async estimateAlbumFactsBackfill(
    request: AlbumFactsBackfillRequest = {},
  ): Promise<AlbumFactsBackfillEstimate> {
    return this.request<AlbumFactsBackfillEstimate>(
      "GET",
      "/albums/extracted-facts/backfill/estimate",
      undefined,
      {
        friend_id: request.friend_id,
        limit: request.limit,
        release_id: request.release_id,
        force: request.force,
      },
    );
  }
  /** Start an opt-in extraction run; refused while the setting is off or Ollama is unavailable. */
  async startAlbumFactsBackfill(
    request: AlbumFactsBackfillRequest = {},
  ): Promise<AlbumFactsBackfillRun> {
    return this.request<AlbumFactsBackfillRun>("POST", "/albums/extracted-facts/backfill", request);
  }
  async getAlbumFactsBackfillRun(runId: string): Promise<AlbumFactsBackfillRun> {
    return this.request<AlbumFactsBackfillRun>(
      "GET",
      `/albums/extracted-facts/backfill/${encodeURIComponent(runId)}`,
    );
  }

  async startAlbumAboutBackfill(
    request: AlbumAboutBackfillRequest = {},
  ): Promise<AlbumAboutBackfillRun> {
    return this.request<AlbumAboutBackfillRun>("POST", "/albums/about/backfill", request);
  }

  /** Counters for one album facts backfill. */
  async getAlbumAboutBackfillRun(runId: string): Promise<AlbumAboutBackfillRun> {
    return this.request<AlbumAboutBackfillRun>(
      "GET",
      `/albums/about/backfill/${encodeURIComponent(runId)}`,
    );
  }

  async getAlbumPlayableStructure(
    releaseId: string,
    friendId: number,
  ): Promise<AlbumPlayableStructure> {
    return this.request<AlbumPlayableStructure>(
      "GET",
      `/albums/${releaseId}/playable-structure`,
      undefined,
      { friend_id: friendId },
    );
  }

  async updateAlbum(
    releaseId: string,
    friendId: number,
    updates: AlbumUpdate,
  ): Promise<AlbumUpdateResponse> {
    return this.request("PATCH", "/albums", {
      release_id: releaseId,
      friend_id: friendId,
      ...updates,
    });
  }

  async downloadAlbum(releaseId: string, friendId: number): Promise<AlbumDownloadResult> {
    return this.request<AlbumDownloadResult>("POST", `/albums/${releaseId}/download`, undefined, {
      friend_id: friendId,
    });
  }

  async deleteAlbum(releaseId: string, friendId: number): Promise<AlbumDeleteResponse> {
    return this.request<AlbumDeleteResponse>("DELETE", `/albums/${releaseId}`, undefined, {
      friend_id: friendId,
    });
  }

  // ── Spins ──────────────────────────────────────────────────────────────────

  async listSpins(query: SpinListQuery): Promise<SpinListResponse> {
    const params: Record<string, string | number | boolean | undefined> = {
      friend_id: query.friend_id,
      release_id: query.release_id,
      track_id: query.track_id,
      from: query.from,
      to: query.to,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
      medium: query.medium,
      cursor: query.cursor,
    };
    return this.request<SpinListResponse>("GET", "/spins", undefined, params);
  }

  /**
   * Queues a test banner for the calling profile's iPhones (#1577, owner only).
   * Returns once it is queued; delivery follows within seconds when the server
   * has APNs (`delivery: "apns"`) and the profile has a device (`targets`).
   */
  async sendTestNotification(
    input: NotificationTestRequest = {},
  ): Promise<NotificationTestResponse> {
    return this.request<NotificationTestResponse>("POST", "/notifications/test", input);
  }

  /**
   * Banner delivery state (#1616, owner only): whether push is on, the provider
   * token's health, device and notification counts, and the latest with Apple's reason.
   */
  async getNotificationStatus(): Promise<NotificationStatusResponse> {
    return this.request<NotificationStatusResponse>("GET", "/notifications/status");
  }

  /**
   * Download providers and their health (#1676): state, heartbeat age, queue depth and
   * whether each would be routed to. A provider that stopped reporting is listed as down.
   */
  async listDownloadProviders(): Promise<ProvidersListResponse> {
    return this.request<ProvidersListResponse>("GET", "/providers");
  }

  /** Which banner categories the calling profile receives (#1579). */
  async getNotificationPreferences(): Promise<NotificationPreferencesResponse> {
    return this.request<NotificationPreferencesResponse>("GET", "/notifications/preferences");
  }

  /** Switches banner categories on or off; only those named change. Returns the full list. */
  async updateNotificationPreferences(
    preferences: NotificationPreferencesUpdate["preferences"],
  ): Promise<NotificationPreferencesResponse> {
    return this.request<NotificationPreferencesResponse>("PUT", "/notifications/preferences", {
      preferences,
    });
  }

  /** The calling profile's album-of-the-day picks and outcomes, newest first (#1627). */
  async getAlbumsOfTheDay(query: AlbumOfTheDayQuery = {}): Promise<AlbumOfTheDayResponse> {
    return this.request<AlbumOfTheDayResponse>("GET", "/albums/of-the-day", undefined, {
      date: query.date,
      days: query.days,
    });
  }

  /** Marks a pick's card as opened, once (#1644). Later opens keep the first time. */
  async openAlbumOfTheDayPick(body: AlbumOfTheDayOpenBody): Promise<AlbumOfTheDayOpenResponse> {
    return this.request<AlbumOfTheDayOpenResponse>("POST", "/albums/of-the-day/open", body);
  }

  /** Per-engine hit rates against the random baseline, and the vinyl-day rate (#1628). */
  async getAlbumOfTheDayStats(
    query: AlbumOfTheDayStatsQuery = {},
  ): Promise<AlbumOfTheDayStatsResponse> {
    return this.request<AlbumOfTheDayStatsResponse>("GET", "/albums/of-the-day/stats", undefined, {
      days: query.days,
      since: query.since,
    });
  }

  async createSpin(input: SpinCreateInput): Promise<SpinCreateResponse> {
    return this.request<SpinCreateResponse>("POST", "/spins", input);
  }

  async updateSpin(id: number, input: SpinUpdateInput): Promise<SpinUpdateResponse> {
    return this.request<SpinUpdateResponse>("PATCH", `/spins/${id}`, input);
  }

  async deleteSpin(id: number, friendId: number): Promise<SpinDeleteResponse> {
    return this.request<SpinDeleteResponse>("DELETE", `/spins/${id}`, undefined, {
      friend_id: friendId,
    });
  }

  async getHome(query: HomeQuery): Promise<HomeResponse> {
    return this.request<HomeResponse>("GET", "/home", undefined, { friend_id: query.friend_id });
  }

  async getSpinRecap(query: SpinRecapQuery): Promise<SpinRecapResponse> {
    return this.request<SpinRecapResponse>("GET", "/spins/recap", undefined, {
      friend_id: query.friend_id,
      month: query.month,
    });
  }

  async listTopSpinTracks(query: SpinTopTracksQuery): Promise<SpinTopTracksResponse> {
    const params: Record<string, string | number | boolean | undefined> = {
      friend_id: query.friend_id,
      release_id: query.release_id,
      limit: query.limit ?? 20,
      offset: query.offset ?? 0,
    };
    return this.request<SpinTopTracksResponse>("GET", "/spins/top-tracks", undefined, params);
  }

  // ── Playlists ───────────────────────────────────────────────────────────────

  async listPlaylists(): Promise<Playlist[]> {
    return this.request<Playlist[]>("GET", "/playlists");
  }

  async getPlaylistTracks(
    playlistId: number | string,
  ): Promise<{ track_refs: PlaylistTrackRef[] }> {
    const result = await this.request<PlaylistDetail>("GET", `/playlists/${playlistId}/tracks`);
    // Older servers returned entries without a friend; default them to the first friend.
    return {
      track_refs: result.tracks.map((t) => ({
        track_id: t.track_id,
        friend_id: t.friend_id ?? 1,
        position: t.position,
      })),
    };
  }

  /**
   * Fetches a playlist's tracks in playlist order and runs the playlist check
   * over them. References the batch lookup could not resolve are listed in
   * `unresolved_track_ids` rather than silently shortening the playlist.
   */
  async checkPlaylist(
    playlistId: number | string,
    options?: PlaylistCheckOptions,
  ): Promise<PlaylistCheck & { unresolved_track_ids: string[] }> {
    const { track_refs } = await this.getPlaylistTracks(playlistId);
    const found = track_refs.length > 0 ? await this.batchGetTracks(track_refs) : [];
    const byRef = new Map(found.map((t) => [`${t.friend_id}:${t.track_id}`, t]));
    const tracks: Track[] = [];
    const unresolved: string[] = [];
    for (const ref of track_refs) {
      const track = byRef.get(`${ref.friend_id}:${ref.track_id}`);
      if (track) tracks.push(track);
      else unresolved.push(ref.track_id);
    }
    return { ...checkPlaylist(tracks, options), unresolved_track_ids: unresolved };
  }

  /**
   * Create a playlist. The API only accepts track objects (`{ track_id,
   * friend_id? }`), so bare track id strings are wrapped here; `defaultFriendId`
   * is the friend they belong to, and an object that names its own friend keeps it.
   * The playlist is owned by the token's profile (else the owner), visible to the
   * household unless `visibility: "private"` (#1284).
   */
  async createPlaylist(
    name: string,
    tracks: Array<string | { track_id: string; friend_id?: number }> = [],
    defaultFriendId?: number,
    options: { visibility?: PlaylistVisibility } = {},
  ): Promise<Playlist> {
    const refs = tracks.map((track) => {
      const ref = typeof track === "string" ? { track_id: track } : track;
      return defaultFriendId === undefined || ref.friend_id !== undefined
        ? ref
        : { ...ref, friend_id: defaultFriendId };
    });
    return this.request<Playlist>("POST", "/playlists", {
      name,
      tracks: refs,
      ...(options.visibility ? { visibility: options.visibility } : {}),
    });
  }

  /**
   * Who sees a playlist: the household, or only its owner (#1284). Only the
   * owner may change it; anyone else gets a 403.
   */
  async setPlaylistVisibility(
    playlistId: number,
    visibility: PlaylistVisibility,
  ): Promise<Playlist> {
    return this.request<Playlist>("PATCH", "/playlists", { id: playlistId, visibility });
  }

  /**
   * Replace a playlist's tracks with this ordered list. Bare references are
   * enough: the app only overwrites a track's metadata with values actually
   * sent, so this never blanks a title or artist.
   */
  async setPlaylistTracks(
    playlistId: number,
    tracks: Array<{ track_id: string; friend_id: number }>,
  ): Promise<Playlist> {
    return this.request<Playlist>("PATCH", "/playlists", { id: playlistId, tracks });
  }

  async logPlaylistSpins(
    playlistId: number | string,
    input: PlaylistSpinsInput = {},
  ): Promise<PlaylistSpinsResult> {
    return this.request<PlaylistSpinsResult>("POST", `/playlists/${playlistId}/spins`, input);
  }

  async getLiveSet(playlistId: number | string): Promise<LiveSet> {
    return this.request<LiveSet>("GET", `/playlists/${playlistId}/set`);
  }

  async createLiveSet(playlistId: number | string): Promise<LiveSetMutationResponse> {
    return this.request<LiveSetMutationResponse>("POST", `/playlists/${playlistId}/set`);
  }

  async updateLiveSet(playlistId: number | string, set: LiveSetUpdate): Promise<void> {
    await this.request<LiveSetMutationResponse>("PUT", `/playlists/${playlistId}/set`, set);
  }

  async deleteLiveSet(playlistId: number | string): Promise<void> {
    await this.request<LiveSetDeleteResponse>("DELETE", `/playlists/${playlistId}/set`);
  }

  async generatePlaylist(tracks: Track[], mode?: PlaylistOptimizerMode): Promise<Track[]> {
    return (await this.optimizePlaylist(tracks, { mode })).tracks;
  }

  /**
   * Order tracks with the playlist optimiser. `profile` names the ranking
   * profile to order by (a preset or stored id); omitted, the library's active
   * `playlists` profile. `friendId` names that library (#1193).
   */
  async optimizePlaylist(
    tracks: Track[],
    options: { mode?: PlaylistOptimizerMode; profile?: RankingRef; friendId?: number } = {},
  ): Promise<OptimizedPlaylist> {
    const { mode, profile, friendId } = options;
    const result = await this.request<{
      result: Track[] | Record<string, Track>;
      mode?: PlaylistOptimizerMode;
      ranking?: RankingApplied;
    }>("POST", "/playlists/genetic", {
      playlist: tracks,
      ...(mode ? { mode } : {}),
      ...(friendId !== undefined ? { friend_id: friendId } : {}),
      ...(profile ? { ranking: profile } : {}),
    });
    const raw = result.result;
    return {
      tracks: Array.isArray(raw) ? raw : Object.values(raw),
      mode: result.mode ?? null,
      ranking: result.ranking ?? null,
    };
  }

  // ── Genres / Friends ───────────────────────────────────────────────────────

  async createGenre(input: GenreCreateInput): Promise<Genre> {
    return this.request<Genre>("POST", "/genres", input);
  }

  async updateGenre(id: string, input: GenreUpdateInput): Promise<Genre> {
    return this.request<Genre>("PATCH", `/genres/${encodeURIComponent(id)}`, input);
  }

  async addGenreAlias(id: string, alias: string): Promise<GenreAliasResponse> {
    return this.request<GenreAliasResponse>("POST", `/genres/${encodeURIComponent(id)}/aliases`, {
      alias,
    });
  }

  async mergeGenres(id: string, target_id: string): Promise<GenreMergeResponse> {
    return this.request<GenreMergeResponse>("POST", `/genres/${encodeURIComponent(id)}/merge`, {
      target_id,
    });
  }

  async getGenres(): Promise<GenreTreeResponse> {
    return this.request<GenreTreeResponse>("GET", "/genres");
  }

  /** Ranked related genres and their signals, across every collection, by slug or id. */
  async getSimilarGenres(
    slug: string,
    query: GenreSimilarQuery = {},
  ): Promise<GenreSimilarResponse> {
    return this.request<GenreSimilarResponse>(
      "GET",
      `/genres/${encodeURIComponent(slug)}/similar`,
      undefined,
      { ...query },
    );
  }

  /**
   * Start a local_tags reconciliation run. Returns once the run exists, not
   * when it finishes: poll `getGenreReconciliationRun` until it is no longer
   * `running`. Fails with a 409 while another run is in progress.
   */
  async startGenreReconciliation(
    request: GenreReconciliationRequest = {},
  ): Promise<GenreReconciliationRun> {
    return this.request<GenreReconciliationRun>("POST", "/genres/reconciliation/runs", request);
  }

  async getGenreReconciliationRun(id: string): Promise<GenreReconciliationRun> {
    return this.request<GenreReconciliationRun>(
      "GET",
      `/genres/reconciliation/runs/${encodeURIComponent(id)}`,
    );
  }

  /** Coverage for one friend's tracks, or everyone's when `friendId` is omitted. */
  async getGenreReconciliationCoverage(friendId?: number): Promise<GenreReconciliationCoverage> {
    return this.request<GenreReconciliationCoverage>(
      "GET",
      "/genres/reconciliation/coverage",
      undefined,
      friendId === undefined ? undefined : { friend_id: friendId },
    );
  }

  async listGenreProposals(query: GenreProposalQuery = {}): Promise<GenreProposalListResponse> {
    return this.request<GenreProposalListResponse>("GET", "/genres/proposals", undefined, {
      ...query,
    });
  }

  async updateGenreProposal(id: string, update: GenreProposalUpdate): Promise<GenreProposal> {
    return this.request<GenreProposal>(
      "PATCH",
      `/genres/proposals/${encodeURIComponent(id)}`,
      update,
    );
  }

  /**
   * Record several review decisions in one transaction: all are written or
   * none. `previous` in the result undoes them through restoreGenreProposals.
   */
  async decideGenreProposals(
    decisions: GenreProposalDecision[],
  ): Promise<GenreProposalDecisionResult> {
    return this.request<GenreProposalDecisionResult>("POST", "/genres/proposals/decisions", {
      decisions,
    });
  }

  /** Undo: write proposals back as a decision's `previous` describes them. */
  async restoreGenreProposals(snapshots: GenreProposalSnapshot[]): Promise<{ restored: number }> {
    return this.request<{ restored: number }>("POST", "/genres/proposals/restore", { snapshots });
  }

  /** A few tracks tagged with a proposal's value, for review. */
  async getGenreProposalTracks(
    id: string,
    query: { friend_id?: number; limit?: number } = {},
  ): Promise<GenreProposalTrack[]> {
    const result = await this.request<{ tracks: GenreProposalTrack[] }>(
      "GET",
      `/genres/proposals/${encodeURIComponent(id)}/tracks`,
      undefined,
      { ...query },
    );
    return result.tracks;
  }

  /**
   * Apply accepted and edited proposals: all of them, or just `ids`; to every
   * friend's tracks, or just `friendId`'s.
   */
  async applyGenreProposals(ids?: string[], friendId?: number): Promise<GenreProposalApplyResult> {
    return this.request<GenreProposalApplyResult>("POST", "/genres/proposals/apply", {
      ...(ids ? { ids } : {}),
      ...(friendId === undefined ? {} : { friend_id: friendId }),
    });
  }

  async getAppearanceSettings(): Promise<AppearanceSettings> {
    return this.request<AppearanceSettings>("GET", "/settings/appearance");
  }

  async setAppearancePalette(palette: AppearancePaletteId): Promise<AppearanceSettings> {
    return this.updateAppearanceSettings({ palette });
  }

  /** Changes the palette and/or fonts; whatever is left out stays as it is. */
  async updateAppearanceSettings(update: AppearanceSettingsUpdate): Promise<AppearanceSettings> {
    return this.request<AppearanceSettings>("PUT", "/settings/appearance", update);
  }

  async getFriends(): Promise<Friend[]> {
    // Servers before the `results` shape returned bare usernames.
    const result = await this.request<Partial<FriendListResponse> & { friends?: string[] }>(
      "GET",
      "/friends",
    );
    if (result.results) return result.results;
    if (result.friends) {
      return result.friends.map((username, i) => ({ id: i + 1, username }));
    }
    return [];
  }

  async addFriend(username: string): Promise<void> {
    await this.request("POST", "/friends", { username });
  }

  // ── External search helpers (delegate to Next.js AI routes) ─────────────────

  async searchAppleMusic(opts: {
    title?: string;
    artist?: string;
    album?: string;
    isrc?: string;
  }): Promise<{ results: unknown[] }> {
    return this.request<{ results: unknown[] }>("POST", "/providers/apple-music/search", opts);
  }

  async searchYoutube(opts: { title?: string; artist?: string }): Promise<{ results: unknown[] }> {
    return this.request<{ results: unknown[] }>("POST", "/providers/youtube/music-search", opts);
  }

  // ── Similarity / Recommendations ─────────────────────────────────────────────

  async findSimilarIdentity(
    trackId: string,
    friendId: number,
    opts?: IdentitySimilarityQuery,
  ): Promise<SimilarIdentityResponse> {
    if (opts?.era || opts?.country || opts?.tags) {
      throw new Error("Identity search filters are not supported by the current Groovenet API.");
    }
    const params: Record<string, string | number> = {
      track_id: trackId,
      friend_id: friendId,
      mode: "identity",
      limit_identity: opts?.limit ?? 10,
      limit_audio: 0,
    };
    if (opts?.ivfflat_probes != null) params.ivfflat_probes = opts.ivfflat_probes;
    const result = await this.request<RecommendationCandidatesResponse>(
      "GET",
      "/recommendations/candidates",
      undefined,
      params,
    );
    return {
      source_track_id: trackId,
      source_friend_id: friendId,
      filters: {},
      count: result.candidates.length,
      tracks: result.candidates.map((candidate) => ({
        track_id: candidate.trackId,
        friend_id: candidate.friendId,
        title: candidate.metadata.title,
        artist: candidate.metadata.artist,
        album: candidate.metadata.album,
        album_ownership: candidate.metadata.albumOwnership,
        distance: 1 - (candidate.simIdentity ?? 0),
        bpm: candidate.metadata.bpm,
        key: candidate.metadata.key,
        danceability: candidate.metadata.danceability,
        mood_happy: candidate.metadata.moodHappy,
        mood_sad: candidate.metadata.moodSad,
        mood_relaxed: candidate.metadata.moodRelaxed,
        mood_aggressive: candidate.metadata.moodAggressive,
      })),
    };
  }

  async getRecommendationCandidates(
    trackId: string,
    friendId: number,
    opts?: RecommendationCandidatesQuery,
  ): Promise<RecommendationCandidatesResponse> {
    const params: Record<string, string | number> = {
      track_id: trackId,
      friend_id: friendId,
    };
    if (opts?.limit_identity != null) params.limit_identity = opts.limit_identity;
    if (opts?.limit_audio != null) params.limit_audio = opts.limit_audio;
    if (opts?.ivfflat_probes != null) params.ivfflat_probes = opts.ivfflat_probes;
    if (opts?.breakdown) params.breakdown = "true";
    if (opts?.ranker) params.ranker = opts.ranker;
    return this.request<RecommendationCandidatesResponse>(
      "GET",
      "/recommendations/candidates",
      undefined,
      params,
    );
  }

  async exportRankingProfile(id: string): Promise<RankingProfileFile> {
    return this.request("GET", `/ranking/profiles/${encodeURIComponent(id)}/export`);
  }

  async importRankingProfile(
    friendId: number,
    file: string,
  ): Promise<RankingProfileImportResponse> {
    return this.request("POST", "/ranking/profiles/import", { friend_id: friendId, file });
  }

  async useFriendRankingProfile(
    id: string,
    friendId: number,
    sourceFriendId: number,
  ): Promise<RankingProfileEntry> {
    return this.request("POST", `/ranking/profiles/${encodeURIComponent(id)}/use-friend`, {
      friend_id: friendId,
      source_friend_id: sourceFriendId,
    });
  }

  // ─── Ranking profiles (#1192) ──────────────────────────────────────────────

  /** The presets, then the library's own profiles, and the profile active per surface. */
  async listRankingProfiles(friendId: number): Promise<RankingProfilesResponse> {
    return this.request<RankingProfilesResponse>("GET", "/ranking/profiles", undefined, {
      friend_id: friendId,
    });
  }

  /** A preset (`beatmatcher`) or a stored profile by id. */
  async getRankingProfile(id: string): Promise<RankingProfileEntry> {
    return this.request<RankingProfileEntry>("GET", `/ranking/profiles/${encodeURIComponent(id)}`);
  }

  async createRankingProfile(
    friendId: number,
    profile: RankingProfileDraftInput,
  ): Promise<RankingProfile> {
    return this.request<RankingProfile>("POST", "/ranking/profiles", {
      friend_id: friendId,
      profile,
    });
  }

  /** Copy a preset or a profile into the library's own; named "<name> copy" unless `name` is given. */
  async copyRankingProfile(id: string, friendId: number, name?: string): Promise<RankingProfile> {
    return this.request<RankingProfile>(
      "POST",
      `/ranking/profiles/${encodeURIComponent(id)}/copy`,
      name === undefined ? { friend_id: friendId } : { friend_id: friendId, name },
    );
  }

  /** Replace a stored profile; presets are read-only. */
  async updateRankingProfile(
    id: string,
    profile: RankingProfileDraftInput,
  ): Promise<RankingProfile> {
    return this.request<RankingProfile>("PUT", `/ranking/profiles/${encodeURIComponent(id)}`, {
      profile,
    });
  }

  async deleteRankingProfile(id: string): Promise<RankingProfileDeleteResponse> {
    return this.request<RankingProfileDeleteResponse>(
      "DELETE",
      `/ranking/profiles/${encodeURIComponent(id)}`,
    );
  }

  /** Choose the profile a library ranks with, on `surfaces` or every surface it applies to. */
  async setActiveRankingProfile(
    friendId: number,
    profileId: string,
    surfaces?: RankingActiveUpdate["surfaces"],
  ): Promise<RankingActiveResponse> {
    return this.request<RankingActiveResponse>("PUT", "/ranking/active", {
      friend_id: friendId,
      profile_id: profileId,
      ...(surfaces ? { surfaces } : {}),
    });
  }

  async findSimilarVibe(
    trackId: string,
    friendId: number,
    opts?: SimilarityQuery,
  ): Promise<SimilarVibeResponse> {
    const params: Record<string, string | number> = {
      track_id: trackId,
      friend_id: friendId,
      mode: "audio",
      limit_identity: 0,
      limit_audio: opts?.limit ?? 10,
    };
    if (opts?.ivfflat_probes != null) params.ivfflat_probes = opts.ivfflat_probes;
    const result = await this.request<RecommendationCandidatesResponse>(
      "GET",
      "/recommendations/candidates",
      undefined,
      params,
    );
    return {
      source_track_id: trackId,
      source_friend_id: friendId,
      count: result.candidates.length,
      tracks: result.candidates.map((candidate) => ({
        track_id: candidate.trackId,
        friend_id: candidate.friendId,
        title: candidate.metadata.title,
        artist: candidate.metadata.artist,
        album: candidate.metadata.album,
        album_ownership: candidate.metadata.albumOwnership,
        distance: 1 - (candidate.simAudio ?? 0),
        bpm: candidate.metadata.bpm,
        key: candidate.metadata.key,
        danceability: candidate.metadata.danceability,
        mood_happy: candidate.metadata.moodHappy,
        mood_sad: candidate.metadata.moodSad,
        mood_relaxed: candidate.metadata.moodRelaxed,
        mood_aggressive: candidate.metadata.moodAggressive,
      })),
    };
  }

  // ── Fingerprints ───────────────────────────────────────────────────────────

  /**
   * Queue a reference-library indexing run (#277).
   *
   * Returns as soon as the work is queued — the run itself happens in
   * `fingerprint-service`. Poll `getFingerprintIndexRun` for progress.
   */
  async startFingerprintIndex(request: FingerprintIndexRequest): Promise<FingerprintIndexRun> {
    return this.request<FingerprintIndexRun>("POST", "/fingerprints/index", request);
  }

  /** Progress and final counters for one indexing run. */
  async getFingerprintIndexRun(runId: string): Promise<FingerprintIndexRun> {
    return this.request<FingerprintIndexRun>(
      "GET",
      `/fingerprints/index/${encodeURIComponent(runId)}`,
    );
  }

  // ── Audio file metadata (#1049) ────────────────────────────────────────────

  /**
   * Probe every existing local file and fill its `audio_*` fields. Returns at
   * once; poll `getAudioMetadataBackfillRun` for progress and the report.
   */
  async startAudioMetadataBackfill(
    request: AudioMetadataBackfillRequest = {},
  ): Promise<AudioMetadataBackfillRun> {
    return this.request<AudioMetadataBackfillRun>(
      "POST",
      "/tracks/audio-metadata/backfill",
      request,
    );
  }

  /** Local audio totals by source and codec, plus free space on the audio volume (#1051). */
  async listArtistReview(
    query: { artist_id?: number; limit?: number; offset?: number } = {},
  ): Promise<{ items: ArtistReviewDetail[] }> {
    return this.request("GET", "/artists/review", undefined, query);
  }

  async getArtistSplitProposal(id: number): Promise<ArtistSplitProposal> {
    return this.request("GET", `/artists/review/${id}/split-proposal`);
  }

  async reviewArtist(decision: ArtistReviewAction, dry_run = false): Promise<ArtistReviewResult> {
    return this.request("POST", "/artists/review", { decision, dry_run });
  }

  async getSystemStorage(): Promise<StorageResponse> {
    return this.request<StorageResponse>("GET", "/system/storage");
  }

  /** Outbound API and AI usage totals from the Postgres rollup (#1519). */
  async getApiUsage(query: UsageQuery = {}): Promise<UsageResponse> {
    return this.request<UsageResponse>("GET", "/telemetry/usage", undefined, query);
  }

  /** Add a batch of usage counters to the hourly rollup; counts are added, never replaced. */
  async ingestApiUsage(body: UsageIngestBody): Promise<UsageIngestResponse> {
    return this.request<UsageIngestResponse>("POST", "/telemetry/usage", body);
  }

  /** Counters and per-source report for one audio metadata backfill. */
  async getAudioMetadataBackfillRun(runId: string): Promise<AudioMetadataBackfillRun> {
    return this.request<AudioMetadataBackfillRun>(
      "GET",
      `/tracks/audio-metadata/backfill/${encodeURIComponent(runId)}`,
    );
  }

  /**
   * Link every `<stem>.m4a` that sits beside a linked `<stem>.flac` as an
   * alternate of the track (#1310). Synchronous and idempotent.
   */
  async backfillTrackAudioFiles(): Promise<TrackAudioFilesBackfillResponse> {
    return this.request<TrackAudioFilesBackfillResponse>("POST", "/tracks/audio-files/backfill");
  }

  // ── Embedded tags (#673) ───────────────────────────────────────────────────

  /**
   * Read composer, genre and lyrics from every local file that has not been
   * read since it last changed. Returns at once; poll `getEmbeddedTagsBackfillRun`.
   */
  async startEmbeddedTagsBackfill(
    request: EmbeddedTagsBackfillRequest = {},
  ): Promise<EmbeddedTagsBackfillRun> {
    return this.request<EmbeddedTagsBackfillRun>("POST", "/tracks/embedded-tags/backfill", request);
  }

  /** Counters for one embedded-tags backfill. */
  async getEmbeddedTagsBackfillRun(runId: string): Promise<EmbeddedTagsBackfillRun> {
    return this.request<EmbeddedTagsBackfillRun>(
      "GET",
      `/tracks/embedded-tags/backfill/${encodeURIComponent(runId)}`,
    );
  }

  // ── ISRC (#1156) ───────────────────────────────────────────────────────────

  /**
   * Resolve the ISRC of every track with an Apple Music link. Returns at once;
   * poll `getIsrcBackfillRun`.
   */
  async startIsrcBackfill(request: IsrcBackfillRequest = {}): Promise<IsrcBackfillRun> {
    return this.request<IsrcBackfillRun>("POST", "/tracks/isrc/backfill", request);
  }

  /** Counters for one ISRC backfill. */
  async getIsrcBackfillRun(runId: string): Promise<IsrcBackfillRun> {
    return this.request<IsrcBackfillRun>(
      "GET",
      `/tracks/isrc/backfill/${encodeURIComponent(runId)}`,
    );
  }

  // ── Embeddings (#388) ──────────────────────────────────────────────────────

  /**
   * Queue a backfill run for missing embeddings.
   *
   * Always enqueues onto the same background queue #385 built, so a backfill
   * gets the same retry/backoff/pause protection as any other embedding job —
   * returns as soon as the work is queued. Poll `getEmbeddingBackfillRun` for
   * progress. `dry_run: true` reports counts and enqueues nothing.
   */
  async startEmbeddingBackfill(
    request: EmbeddingBackfillRequest = {},
  ): Promise<EmbeddingBackfillRun | EmbeddingBackfillDryRun> {
    return this.request<EmbeddingBackfillRun | EmbeddingBackfillDryRun>(
      "POST",
      "/embeddings/backfill",
      request,
    );
  }

  /** Progress and final counters for one backfill run. */
  async getEmbeddingBackfillRun(runId: string): Promise<EmbeddingBackfillRun> {
    return this.request<EmbeddingBackfillRun>(
      "GET",
      `/embeddings/backfill/${encodeURIComponent(runId)}`,
    );
  }

  /** How many tracks are missing each embedding type right now. */
  async getEmbeddingStatus(friendId?: number): Promise<EmbeddingStatus> {
    return this.request<EmbeddingStatus>("GET", "/embeddings/status", undefined, {
      friend_id: friendId,
    });
  }

  // ── Artists (#700) ─────────────────────────────────────────────────────────

  /**
   * Link existing albums and tracks to artists (#705). Synchronous and
   * idempotent; `dry_run` reports counts and the review queue without writing.
   */
  async reconcileArtists(request: ArtistReconcileRequest = {}): Promise<ArtistReconcileResponse> {
    return this.request<ArtistReconcileResponse>("POST", "/artists/reconcile", request);
  }

  /**
   * Search artists by name or any alias (#710). With `friend_id`, only the
   * artists credited in that collection, counted there. Placeholders such as
   * Various are left out unless `include_placeholders`.
   */
  async searchArtists(query: ArtistListQuery = {}): Promise<ArtistListResponse> {
    return this.request<ArtistListResponse>("GET", "/artists", undefined, query);
  }

  /**
   * One artist by slug (#707): header, counts, albums (credited first, then
   * appearances), top tracks, genres and collaborators, scoped to `friendId`.
   */
  async getArtist(slug: string, friendId?: number): Promise<ArtistPageResponse> {
    return this.request<ArtistPageResponse>(
      "GET",
      `/artists/${encodeURIComponent(slug)}`,
      undefined,
      { friend_id: friendId },
    );
  }

  // ── Storage orphans (#1052) ────────────────────────────────────────────────

  /** The latest orphan scan of the audio volume, paged. Never rescans. */
  async getStorageOrphans(query: OrphansQuery = {}): Promise<OrphansResponse> {
    return this.request<OrphansResponse>("GET", "/system/storage/orphans", undefined, query);
  }

  /** Starts a background scan; `started` is false when one is already running. */
  async startStorageOrphanScan(): Promise<OrphanScanStartResponse> {
    return this.request<OrphanScanStartResponse>("POST", "/system/storage/orphans/scan");
  }

  /**
   * Moves orphan files, or passed albums' audio, to the trash folder (#1719).
   * The server re-checks every item; `dry_run` counts without moving.
   */
  async trashStorageOrphans(body: TrashOrphansBody): Promise<TrashResponse> {
    return this.request<TrashResponse>("POST", "/system/storage/orphans/trash", body);
  }

  /** What waits in the audio trash, and how many days it is kept. */
  async getStorageTrash(): Promise<TrashListResponse> {
    return this.request<TrashListResponse>("GET", "/system/storage/trash");
  }

  /** Restores a trash batch (or all of it), or empties the trash for good. */
  async updateStorageTrash(body: TrashActionBody): Promise<TrashActionResponse> {
    return this.request<TrashActionResponse>("POST", "/system/storage/trash", body);
  }

  // ── Vinyl pipeline debug (#299) ────────────────────────────────────────────

  /** Recent matcher windows, including the ones that matched nothing. */
  async listDetections(query: DetectionQuery = {}): Promise<DetectionListResponse> {
    const params: Record<string, string | number | boolean | undefined> = {
      source_id: query.source_id,
      session_id: query.session_id,
      since: query.since,
      limit: query.limit ?? 30,
      offset: query.offset,
    };
    if (query.matched !== undefined) params.matched = query.matched;
    return this.request<DetectionListResponse>("GET", "/detections/recent", undefined, params);
  }

  /** Recent audio chunks and what became of them. */
  async listIngests(
    query: { source_id?: string; status?: string; limit?: number } = {},
  ): Promise<IngestListResponse> {
    return this.request<IngestListResponse>("GET", "/audio/ingest/recent", undefined, {
      source_id: query.source_id,
      status: query.status,
      limit: query.limit ?? 30,
    });
  }

  /** Whether the pipeline is working, index included. */
  async getIngestStats(
    query: { minutes?: number; source_id?: string } = {},
  ): Promise<IngestPipelineStats> {
    return this.request<IngestPipelineStats>("GET", "/audio/ingest/stats", undefined, {
      minutes: query.minutes,
      source_id: query.source_id,
    });
  }

  /**
   * Manually aggregate detections into spin sessions, from an explicit date
   * (#304). Both automatic triggers only look back
   * `PLAY_AGGREGATION_LOOKBACK_MINUTES` (default 60), so this is the escape
   * hatch for a backlog older than that.
   */
  async aggregateSpins(request: SpinAggregateRequest): Promise<SpinAggregateResult> {
    return this.request<SpinAggregateResult>("POST", "/spins/aggregate", request);
  }

  // ── Set derivation (#282) ──────────────────────────────────────────────────

  /**
   * Does the server already hold this recording? Asked before uploading, so a
   * recording is never sent twice.
   */
  async hasSetRecording(sha256: string): Promise<boolean> {
    const { status } = await this.send({
      method: "HEAD",
      url: `/set-recordings/${encodeURIComponent(sha256)}`,
      validateStatus: (code) => code === 200 || code === 404,
    });
    return status === 200;
  }

  /**
   * Stream a recording to the server under its sha256.
   *
   * `body` is sent as-is — pass a file stream, not a buffer, for a real set.
   * The server keeps it only if it hashes to `sha256`, so a transfer cut short
   * fails loudly rather than storing half a night. `onProgress` gets the bytes
   * sent so far.
   */
  async uploadSetRecording(
    sha256: string,
    body: NodeJS.ReadableStream | Uint8Array,
    opts: { size: number; filename?: string; onProgress?: (sent: number) => void },
  ): Promise<SetRecording> {
    const { data } = await this.send<SetRecording>({
      method: "PUT",
      url: `/set-recordings/${encodeURIComponent(sha256)}`,
      data: body,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(opts.size),
        // Headers are Latin-1; a filename like "Díaz.mp3" is not.
        ...(opts.filename ? { "X-Filename": encodeURIComponent(opts.filename) } : {}),
      },
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
      // No redirects. With them, axios writes through follow-redirects, which
      // keeps a copy of the whole body to replay after a redirect — for a
      // 250 MB set, the file in memory. Measured on #271's 253 MB recording:
      // +234 MB with redirects, +78 MB without (a bare Node pipe: +46 MB).
      maxRedirects: 0,
      onUploadProgress: (event) => opts.onProgress?.(event.loaded),
    });
    return data;
  }

  /**
   * Start deriving a tracklist, or get back the equivalent run already done
   * or in progress (`reused: true`). Poll `getSetDerivation` for the result.
   */
  async createSetDerivation(
    request: SetDerivationRequest,
  ): Promise<SetDerivation & { reused: boolean }> {
    return this.request("POST", "/set-derivations", request);
  }

  /**
   * A run's tracklist, unidentified stretches and — given a playlist or live
   * set — its diff against the plan. Empty until the run is processed.
   */
  async getSetDerivation(
    id: string,
    query: SetDerivationViewQuery = {},
  ): Promise<SetDerivationView> {
    return this.request("GET", `/set-derivations/${encodeURIComponent(id)}`, undefined, {
      playlist_id: query.playlist_id,
      live_set_id: query.live_set_id,
    });
  }

  // ── Record copies and care (#262) ──────────────────────────────────────────

  /**
   * A friend's live copies, optionally of one release. A release with no copy
   * rows lists its implicit default copy, `id: null`.
   */
  async listRecordCopies(friendId: number, releaseId?: string): Promise<RecordCopyListItem[]> {
    const { items } = await this.request<RecordCopyListResponse>(
      "GET",
      "/record-copies",
      undefined,
      { friend_id: friendId, release_id: releaseId },
    );
    return items;
  }

  /**
   * Add one more physical copy of a release. A release with no copy rows has
   * its implicit default made real first, so this always adds a copy.
   */
  async createRecordCopy(input: RecordCopyCreateInput): Promise<RecordCopy> {
    const { copy } = await this.request<RecordCopyResponse>("POST", "/record-copies", input);
    return copy;
  }

  /** Label or annotate a release's default copy, making it real if implicit. */
  async updateDefaultRecordCopy(input: RecordCopyDefaultUpdateInput): Promise<RecordCopy> {
    const { copy } = await this.request<RecordCopyResponse>(
      "PATCH",
      "/record-copies/default",
      input,
    );
    return copy;
  }

  async updateRecordCopy(id: number, input: RecordCopyUpdateInput): Promise<RecordCopy> {
    const { copy } = await this.request<RecordCopyResponse>("PATCH", `/record-copies/${id}`, input);
    return copy;
  }

  /**
   * Soft-delete a copy; its history stays. Refused for a default copy while
   * the release has other copies.
   */
  async deleteRecordCopy(id: number, friendId: number): Promise<RecordCopy> {
    const { copy } = await this.request<RecordCopyDeleteResponse>(
      "DELETE",
      `/record-copies/${id}`,
      undefined,
      { friend_id: friendId },
    );
    return copy;
  }

  /** A copy's care history, newest first. */
  async listRecordActions(
    copyId: number,
    query: RecordActionListQuery,
  ): Promise<RecordActionListResponse> {
    return this.request<RecordActionListResponse>(
      "GET",
      `/record-copies/${copyId}/actions`,
      undefined,
      {
        friend_id: query.friend_id,
        action_type: query.action_type,
        include_voided: query.include_voided,
        limit: query.limit ?? 50,
        offset: query.offset ?? 0,
      },
    );
  }

  /**
   * Log a care action against a copy or a release. Returns the action and the
   * copy's care state after it.
   */
  async logRecordAction(input: RecordActionInput): Promise<RecordActionResult> {
    return this.request<RecordActionResult>("POST", "/record-actions", input);
  }

  /** Void a mistaken action. It stays in the history; care state is recomputed. */
  async voidRecordAction(id: number, friendId: number): Promise<RecordActionResult> {
    const { action, copy } = await this.request<RecordActionVoidResponse>(
      "DELETE",
      `/record-actions/${id}`,
      undefined,
      { friend_id: friendId },
    );
    return { action, copy };
  }

  /**
   * Copies never cleaned, overdue, or not in the wanted sleeve. An album with
   * no copy rows appears as its implicit default copy, `copy_id: null`.
   */
  async listRecordCare(query: RecordCareQuery): Promise<RecordCareResponse> {
    return this.request<RecordCareResponse>("GET", "/record-copies/care", undefined, {
      friend_id: query.friend_id,
      status: query.status,
      overdue_days: query.overdue_days,
      needs_sleeve: query.needs_sleeve,
      sleeve_type: query.sleeve_type,
      limit: query.limit ?? 50,
      offset: query.offset ?? 0,
    });
  }

  async getRecordCareQueue(query: RecordCareQueueQuery): Promise<RecordCareQueueResponse> {
    return this.request<RecordCareQueueResponse>("GET", "/record-care/queue", undefined, query);
  }
  async getRecordCareProgress(query: RecordCareProgressQuery): Promise<RecordCareProgressResponse> {
    return this.request<RecordCareProgressResponse>(
      "GET",
      "/record-care/progress",
      undefined,
      query,
    );
  }

  async getRecordCareSummary(query: RecordCareSummaryQuery): Promise<RecordCareSummary> {
    return this.request<RecordCareSummary>("GET", "/record-copies/care/summary", undefined, {
      friend_id: query.friend_id,
      overdue_days: query.overdue_days,
      needs_sleeve: query.needs_sleeve,
    });
  }

  /**
   * Pull the next stack of copies to care for, or name them in `copies`. With
   * a stack already open, the API returns that one with `created: false`.
   */
  async pullRecordCareStack(input: RecordCareStackPull): Promise<RecordCareStackPullResponse> {
    return this.request<RecordCareStackPullResponse>("POST", "/record-care/stacks", input);
  }

  /** The friend's stacks, newest first; `status: "open"` for the one in progress. */
  async listRecordCareStacks(
    query: RecordCareStackListQuery,
  ): Promise<RecordCareStackListResponse> {
    return this.request<RecordCareStackListResponse>("GET", "/record-care/stacks", undefined, {
      friend_id: query.friend_id,
      status: query.status,
      limit: query.limit ?? 20,
      offset: query.offset ?? 0,
    });
  }

  async getRecordCareStack(id: number, friendId: number): Promise<RecordCareSession> {
    const { stack } = await this.request<RecordCareStackResponse>(
      "GET",
      `/record-care/stacks/${id}`,
      undefined,
      { friend_id: friendId },
    );
    return stack;
  }

  /** Clear an open stack without logging it. */
  async discardRecordCareStack(id: number, friendId: number): Promise<RecordCareSession> {
    const { stack } = await this.request<RecordCareStackDiscardResponse>(
      "DELETE",
      `/record-care/stacks/${id}`,
      undefined,
      { friend_id: friendId },
    );
    return stack;
  }

  /**
   * Take one record out of an open stack, as already done (its care logged,
   * estimated if `occurred_at_precision` is month or year) or skipped, and fill
   * its slot from the queue. Safe to repeat: an item already removed changes
   * nothing.
   */
  async replaceRecordCareStackItem(
    stackId: number,
    itemId: number,
    input: RecordCareItemReplace,
  ): Promise<RecordCareStackReplaceResponse> {
    return this.request<RecordCareStackReplaceResponse>(
      "POST",
      `/record-care/stacks/${stackId}/items/${itemId}/replace`,
      input,
    );
  }

  /** The same for several of a stack's items, with one date for all. */
  async replaceRecordCareStackItems(
    stackId: number,
    input: RecordCareStackReplace,
  ): Promise<RecordCareStackReplaceResponse> {
    return this.request<RecordCareStackReplaceResponse>(
      "POST",
      `/record-care/stacks/${stackId}/replace`,
      input,
    );
  }

  /**
   * Log care for a stack or an ad-hoc selection: one action per copy per type,
   * all or nothing.
   */
  async logRecordCareSession(
    input: RecordCareSessionCreate,
  ): Promise<RecordCareSessionMutationResponse> {
    return this.request<RecordCareSessionMutationResponse>("POST", "/record-care/sessions", input);
  }

  /** Undo a log: its actions are voided (kept as history) and a stack reopens. */
  async voidRecordCareSession(
    id: number,
    friendId: number,
  ): Promise<RecordCareSessionMutationResponse> {
    const { session, actions, copies } = await this.request<RecordCareSessionVoidResponse>(
      "POST",
      `/record-care/sessions/${id}/void`,
      { friend_id: friendId },
    );
    return { session, actions, copies };
  }

  /** The care log, newest first: sessions and actions logged on their own. */
  async listRecordCareLog(query: RecordCareLogQuery): Promise<RecordCareLogResponse> {
    return this.request<RecordCareLogResponse>("GET", "/record-care/sessions", undefined, {
      friend_id: query.friend_id,
      limit: query.limit ?? 20,
      offset: query.offset ?? 0,
    });
  }
  /** A subscription has no replay. Each new stream must begin with a snapshot. */
  async *serverPlayerEvents(playerId: string, signal: AbortSignal) {
    const { data: stream } = await this.send<Readable>({
      method: "GET",
      url: `/players/${encodeURIComponent(playerId)}/events`,
      responseType: "stream",
      timeout: 0,
      signal,
      headers: { Accept: "text/event-stream" },
    });
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    let data: string[] = [];
    try {
      for await (const line of lines) {
        if (line === "") {
          if (data.length) yield serverPlayerStreamEventSchema.parse(JSON.parse(data.join("\n")));
          data = [];
        } else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      }
    } finally {
      lines.close();
      stream.destroy();
    }
  }

  async listServerPlayers(): Promise<ServerPlayer[]> {
    return (await this.request<{ players: ServerPlayer[] }>("GET", "/players")).players;
  }
  async listPlayerEngines(): Promise<string[]> {
    return (await this.request<{ engines: string[] }>("GET", "/players/engines")).engines;
  }
  async createServerPlayer(input: CreateServerPlayer): Promise<ServerPlayer> {
    return this.request("POST", "/players", input);
  }
  async getServerPlayer(playerId: string): Promise<ServerPlayer> {
    return this.request("GET", `/players/${encodeURIComponent(playerId)}`);
  }
  async commandServerPlayer(
    playerId: string,
    command: ServerPlayerCommandInput,
  ): Promise<ServerPlayerCommandResult> {
    return this.request("POST", `/players/${encodeURIComponent(playerId)}/commands`, command);
  }
  async listServerPlayerDevices(playerId: string): Promise<ServerPlayerDevice[]> {
    return (
      await this.request<{ devices: ServerPlayerDevice[] }>(
        "GET",
        `/players/${encodeURIComponent(playerId)}/devices`,
      )
    ).devices;
  }
}

/** Options shared by the Discogs exploration reads (#1418). */
export interface DiscogsExploreOptions {
  /** False hides what the library already owns. Server default true. */
  includeOwned?: boolean;
  /** `albums` (server default) or `all`, which keeps compilations, singles and EPs. */
  formats?: DiscogsExploreFormats;
  /** Ask Discogs even when the server's cache is fresh. */
  refresh?: boolean;
  /** Pages of 100 to fetch at most (server default 5). */
  maxPages?: number;
}

/** What a Discogs master search asks for: a style or a genre is required. */
export interface DiscogsSearchParams {
  style?: string;
  genre?: string;
  year_from?: number;
  year_to?: number;
  country?: string;
  sort?: DiscogsSearchSort;
}

function definedParams(
  params: Record<string, string | number | boolean | undefined>,
): Record<string, string | number | boolean> {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined)) as Record<
    string,
    string | number | boolean
  >;
}

function exploreParams(options: DiscogsExploreOptions): Record<string, string | number | boolean> {
  return definedParams({
    include_owned: options.includeOwned,
    formats: options.formats,
    refresh: options.refresh,
    max_pages: options.maxPages,
  });
}
