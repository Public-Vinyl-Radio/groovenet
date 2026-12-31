// Core domain types for the Groovenet DJ collection system.
// Track, album and friend entities are re-exported from @groovenet/contracts.

import type {
  AlbumEntity,
  AlbumOwnership,
  PlaylistOptimizerMode,
  RankingApplied,
  RankingRef,
  TrackEntity,
  TrackSearchMode,
} from "@groovenet/contracts";

export type { AlbumEntity as Album, AlbumOwnership, TrackEntity as Track, TrackSearchMode };

// Track job and lifecycle payloads (#606).
export type {
  TrackAnalyzeAsyncRequest,
  TrackAnalyzeAsyncResponse,
  TrackDeleteResponse,
  TrackEmbeddingPreview,
  TrackFixDurationRequest,
  TrackFixDurationResponse,
  TrackGenreFacetsResponse,
  TrackRestoreResponse,
} from "@groovenet/contracts";

export type {
  Job,
  JobData,
  JobDetails,
  JobEvent,
  JobLogsResponse,
  JobOutcomeResponse,
  JobState,
  JobStateFilter,
  JobsClearResponse,
  JobsListQuery,
  JobsListResponse,
  JobsPagination,
  JobsSummary,
} from "@groovenet/contracts";

export type {
  BackupPolicy,
  BackupPolicyUpdate,
  BackupPolicyGetResponse,
  BackupPolicyPutResponse,
  BackupProvider,
  BackupRetentionPreset,
  BackupTarget,
  BackupTargetPolicy,
  BackupTargetHealth,
  BackupLocalTargetStatus,
  BackupSnapshotSummary,
  BackupMetrics,
  BackupStatus,
  BackupStatusGetResponse,
  BackupStatusRunResponse,
  BackupFile,
  BackupListResponse,
  BackupDeleteResponse,
  BackupCreateResponse,
  RestoreResponse,
  BackupHealthResponse,
} from "@groovenet/contracts";

export type {
  AlbumOfTheDayDay,
  AlbumOfTheDayPick,
  AlbumOfTheDayOpenBody,
  AlbumOfTheDayOpenResponse,
  AlbumOfTheDayQuery,
  AlbumOfTheDayResponse,
  AlbumOfTheDayStatsQuery,
  AlbumOfTheDayStatsResponse,
  AlbumOfTheDayEngineStats,
} from "@groovenet/contracts";

export type { ProviderState, ProviderStatus, ProvidersListResponse } from "@groovenet/contracts";

export type {
  NotificationPreference,
  NotificationPreferencesResponse,
  NotificationPreferencesUpdate,
  NotificationStatusResponse,
  NotificationTestRequest,
  NotificationTestResponse,
} from "@groovenet/contracts";

export type {
  AlbumDeleteResponse,
  AlbumDownloadResult,
  AlbumDetail,
  AlbumPlayableStructure,
  AlbumPlayableStructureSide,
  AlbumPlayableStructureTrack,
  AlbumSearchResponse,
  AlbumUpdate,
  AlbumUpdateResponse,
  TrackGenre,
  LiveSet,
  LiveSetDeleteResponse,
  LiveSetMediaType,
  LiveSetMutationResponse,
  LiveSetStatus,
  LiveSetSummary,
  LiveSetUpdate,
  Playlist,
  PlaylistDetail,
  PlaylistGeneticRequest,
  PlaylistGeneticResponse,
  PlaylistOptimizerMode,
  PlaylistSpinsInput,
  PlaylistSpinsResult,
  PlaylistTrackRef,
  PlaylistVisibility,
  Friend,
  FriendListResponse,
  SpinAggregateRequest,
  SpinAggregateResult,
  SpinAggregateSourceResult,
  SpinAlbumSummary,
  SpinCreateInput,
  SpinCreateResponse,
  SpinDeleteResponse,
  SpinDerived,
  SpinListQuery,
  SpinListResponse,
  SpinProvenance,
  SpinSelection,
  SpinSelectionMode,
  SpinSelectionType,
  SpinSession,
  SpinSessionDetail,
  SpinTopTrack,
  SpinRecapQuery,
  SpinRecapResponse,
  SpinTopTracksQuery,
  SpinTopTracksResponse,
  SpinTrackRef,
  SpinUpdateInput,
  SpinUpdateResponse,
  TrackSpinEvent,
} from "@groovenet/contracts";

export type {
  GenreSource,
  Genre,
  GenreTreeNode,
  GenreTreeResponse,
  GenrePageQuery,
  GenreSimilarQuery,
  GenreCreateInput,
  GenreUpdateInput,
  GenreAliasInput,
  GenreMergeInput,
  GenreAliasResponse,
  GenreMergeResponse,
  GenrePageRef,
  GenreSimilaritySignals,
  GenreRelatedRef,
  GenrePageResponse,
  GenreSimilarResponse,
} from "@groovenet/contracts";

// ── Genre reconciliation (#372) ─────────────────────────────────────────────
export type {
  GenreProposalAction,
  GenreProposalMethod,
  GenreProposalStatus,
  GenreReconciliationRequest,
  GenreReconciliationRun,
  GenreProposal,
  GenreProposalQuery,
  GenreProposalListResponse,
  GenreProposalUpdate,
  GenreProposalDecision,
  GenreProposalSnapshot,
  GenreProposalDecisionResult,
  GenreProposalTrack,
  GenreProposalApplyResult,
  GenreReconciliationCoverage,
} from "@groovenet/contracts";

export type {
  AppleMusicResult,
  DiscogsLookupResponse,
  DiscogsUserLookupResponse,
  ProviderAppleMusicSearchResponse,
  ProviderTrackMetadataResponse,
  ProviderYouTubeMusicSearchResponse,
  YoutubeVideo,
} from "@groovenet/contracts";

export interface TrackSearchQuery {
  query?: string;
  limit?: number;
  offset?: number;
  /**
   * `lexical` (default) matches words; `semantic` ranks by meaning (e.g.
   * "dusty 70s cumbia with brass"); `hybrid` fuses both. Non-lexical modes
   * return one page: offset 0, limit at most 50.
   */
  mode?: TrackSearchMode;
  filters?: {
    /** Inclusive BPM bounds. */
    bpm_min?: number;
    bpm_max?: number;
    /** Exact musical key, case-insensitive, e.g. "A minor". */
    key?: string;
    /** Minimum star rating, 0–5, by the caller's own ratings (the token's profile, else the owner). */
    star_rating?: number;
    /** Inclusive bounds on the album's original year, else the track's year. */
    year_min?: number;
    year_max?: number;
    friend_id?: number;
    /**
     * Genre slugs, ids or names, ORed; each includes its subgenres. A track
     * matches on its own genres, or its album's Discogs genres and styles
     * when it has none. An unknown genre is an error.
     */
    genre?: string[];
    /**
     * Only tracks the player can play (a non-blank `local_audio_url`, the
     * player's NO_AUDIO rule). Applied by the server in every mode.
     */
    has_audio?: boolean;
  };
}

export interface TrackSearchResponse {
  tracks: TrackEntity[];
  estimatedTotalHits: number;
  offset: number;
  limit: number;
  processingTimeMs: number;
  /** The mode that ranked these tracks; absent for a plain lexical search. */
  mode?: TrackSearchMode;
  /** Hybrid fell back to lexical results because the semantic leg failed. */
  degraded?: boolean;
}

export interface TrackUpdate {
  /** The caller's own rating, 0–5 (0 clears): the token's profile, else the owner (#1283). */
  star_rating?: number;
  notes?: string;
  local_tags?: string;
  /** Replaces the track's genres: genre ids, or names resolved via aliases. Unknown names fail with 400. */
  genres?: string[];
  /** Replaces the track's descriptors (free text, normalised server-side). */
  descriptors?: string[];
  apple_music_url?: string;
  spotify_url?: string;
  youtube_url?: string;
  soundcloud_url?: string;
}

export interface AlbumSearchQuery {
  q?: string;
  limit?: number;
  offset?: number;
  friend_id?: number;
  sort?: string;
  /**
   * Genre slugs, ids or names, ORed; each includes its subgenres. An album
   * matches on its Discogs genres and styles, or on any of its tracks' genres.
   */
  genre?: string[];
  /** Inclusive bounds on the original year (from the Discogs master), else the pressing year. */
  year_min?: number;
  year_max?: number;
  /**
   * Which ownerships to list (#1384): `owned`, `wanted` (on the Discogs
   * wantlist) and `passed` (taken off it). Omitted, the server lists owned and wanted.
   */
  ownership?: AlbumOwnership[];
}

export interface SimilarTrack extends Record<string, unknown> {
  track_id: string;
  friend_id: number;
  title: string;
  artist: string;
  album: string;
  distance: number;
  identity_text?: string;
  bpm?: string | number | null;
  key?: string | null;
  danceability?: string | number | null;
  mood_happy?: number | null;
  mood_sad?: number | null;
  mood_relaxed?: number | null;
  mood_aggressive?: number | null;
}

export interface SimilarIdentityResponse {
  source_track_id: string;
  source_friend_id: number;
  filters: { era?: string; country?: string; tags?: string[] };
  count: number;
  tracks: SimilarTrack[];
}

export interface SimilarVibeResponse {
  source_track_id: string;
  source_friend_id: number;
  count: number;
  tracks: SimilarTrack[];
}

export interface SimilarityQuery {
  limit?: number;
  ivfflat_probes?: number;
}

export interface IdentitySimilarityQuery extends SimilarityQuery {
  era?: string;
  country?: string;
  tags?: string;
}

export type {
  RecommendationCandidate,
  RecommendationsResponse as RecommendationCandidatesResponse,
  RecommendationsBatchBody as RecommendationCandidatesBatchBody,
} from "@groovenet/contracts";

export interface RecommendationCandidatesQuery {
  limit_identity?: number;
  limit_audio?: number;
  ivfflat_probes?: number;
  /** Attach each candidate's `ranking` breakdown (#1191); never reorders or filters. */
  breakdown?: boolean;
  /**
   * What the breakdown ranks with: a preset, a built-in config or a stored
   * profile's id (#1192); omitted, the library's active profile.
   */
  ranker?: RankingRef;
}

export type {
  CandidateRanking,
  KeyRuleMode,
  RankingActiveProfiles,
  RankingActiveResponse,
  RankingActiveUpdate,
  RankingProfile,
  RankingProfileDeleteResponse,
  RankingProfileDraftInput,
  RankingProfileEntry,
  RankingProfilesResponse,
  RankingPresetId,
  RankingRef,
  RankingApplied,
  RankingConfig,
  RankingConfigId,
  RankingConstraintId,
  RankingSignalBreakdown,
  RankingSignalId,
  RankingSurface,
} from "@groovenet/contracts";

/** A playlist optimiser result: the tracks in their new order and the profile that ordered them (#1193). */
export interface OptimizedPlaylist {
  tracks: TrackEntity[];
  mode: PlaylistOptimizerMode | null;
  /** Null from a server older than #1193. */
  ranking: RankingApplied | null;
}

// ─── Audio file metadata backfill (#1049) ─────────────────────────────────────

export type {
  AudioMetadataBackfillRequest,
  AudioMetadataBackfillRun,
  TrackAudioFile,
  TrackAudioFilesBackfillResponse,
} from "@groovenet/contracts";
export type { EmbeddedTagsBackfillRequest, EmbeddedTagsBackfillRun } from "@groovenet/contracts";
export type {
  AlbumAbout,
  AlbumAboutBackfillRequest,
  AlbumAboutBackfillRun,
  AlbumCompanyGroup,
  AlbumCreditGroup,
  AlbumCreditPerson,
  AlbumNoteSegment,
  AlbumPressing,
} from "@groovenet/contracts";
export type {
  AlbumBandcamp,
  AlbumBandcampDecision,
  AlbumBandcampDigital,
  AlbumBandcampPackage,
  AlbumMarket,
  AlbumMarketPressing,
  AlbumMarketRefreshResponse,
  AlbumMarketSummary,
} from "@groovenet/contracts";
export type {
  AlbumPromotion,
  AlbumPromotionAlbum,
  AlbumPromotionDetail,
  AlbumPromotionKeepResponse,
  AlbumPromotionListQuery,
  AlbumPromotionMapping,
  AlbumPromotionPair,
  AlbumPromotionPairOverride,
  AlbumPromotionPromoteRequest,
  AlbumPromotionPromoteResponse,
  AlbumPromotionResult,
  AlbumPromotionStatus,
  AlbumPromotionTrack,
} from "@groovenet/contracts";
export type {
  WantlistAddRequest,
  WantlistAddResponse,
  WantlistRemoveResponse,
  BandcampDiscographyRelease,
  BandcampDiscographyResponse,
  BandcampDiscographyState,
  DiscogsArtistLibraryCounts,
  DiscogsCommunity,
  DiscogsDiscographyItem,
  DiscogsDiscographyResponse,
  DiscogsExploreFormats,
  DiscogsExploreSource,
  DiscogsLabelItem,
  DiscogsLabelResponse,
  DiscogsLibraryStatus,
  DiscogsMasterResponse,
  DiscogsMasterVersionItem,
  DiscogsSearchItem,
  DiscogsSearchResponse,
  DiscogsSearchSort,
  ExplorationEvent,
  ExplorationEventInput,
  ExplorationEventsResponse,
  ExplorationKind,
  ExplorationListResponse,
  ExplorationSource,
  ExplorationSubjectState,
  ExplorationSubjectsResponse,
  ExplorationSubjectType,
  ExplorationTopicSummary,
  ExplorationTopicsResponse,
} from "@groovenet/contracts";
export type {
  TrackLyrics,
  TrackLyricsDeleteResponse,
  TrackLyricsSource,
} from "@groovenet/contracts";
export type { IsrcBackfillRequest, IsrcBackfillRun } from "@groovenet/contracts";
// Explore on genre pages (#1438).
export type {
  ExploreBuild,
  ExploreLink,
  ExploreParts,
  ExplorePick,
  ExplorePickKind,
  ExploreProgress,
  ExploreResponse,
  ExploreState,
  ExploreWeights,
} from "@groovenet/contracts";

// ─── Fingerprint indexing (#277) ──────────────────────────────────────────────

// Defined in @groovenet/contracts, with the request's scope rules and the run counters.
export type {
  FingerprintIndexRequest,
  FingerprintIndexRun,
  FingerprintIndexScope,
} from "@groovenet/contracts";

// ─── Embeddings backfill (#388) ───────────────────────────────────────────────

export type {
  EmbeddingKind as EmbeddingJobKind,
  EmbeddingBackfillScope,
  EmbeddingsBackfillRequest as EmbeddingBackfillRequest,
  EmbeddingsBackfillRun as EmbeddingBackfillRun,
  EmbeddingsBackfillDryRun as EmbeddingBackfillDryRun,
  EmbeddingsStatus as EmbeddingStatus,
  EmbeddingModelCoverage,
  EmbeddingModelSettings,
  EmbeddingModelUpdate,
  EmbeddingQueueStatus,
  EmbeddingQueueFailedJob,
  EmbeddingQueueRetryResponse,
} from "@groovenet/contracts";

// ─── Vinyl pipeline debug (#299) and set derivation (#282) ───────────────────

// Defined in @groovenet/contracts, shared with the app's routes and OpenAPI document.
export type {
  DerivedPlay,
  DetectionListResponse,
  DetectionQuery,
  DetectionWindow,
  IngestCounters,
  IngestListResponse,
  IngestPipelineStats,
  IngestRecord,
  PlannedEntry,
  SetDerivation,
  SetDerivationRequest,
  SetDerivationStatus,
  SetDerivationView,
  SetDerivationViewQuery,
  SetDiff,
  SetRecording,
  SetTrackRef,
  UnidentifiedRegion,
} from "@groovenet/contracts";

// ── Record copies and care (#262) ────────────────────────────────────────────

// Physical-copy care (#262), defined in @groovenet/contracts. The client keeps
// its historical names for the request and result types.
export type {
  CleaningMethod,
  RecordAction,
  RecordActionListQuery,
  RecordActionListResponse,
  RecordActionType,
  RecordCareItem,
  RecordCareQuery,
  RecordCareResponse,
  RecordCareStatus,
  RecordCareSummary,
  RecordCareSummaryQuery,
  RecordActionVoidResponse,
  RecordCopy,
  RecordCopyDeleteResponse,
  RecordCopyListItem,
  RecordCopyListResponse,
  RecordCopyResponse,
  SleeveType,
  RecordActionCreate as RecordActionInput,
  RecordActionMutationResponse as RecordActionResult,
  RecordCopyCreate as RecordCopyCreateInput,
  RecordCopyDefaultUpdate as RecordCopyDefaultUpdateInput,
  RecordCopyUpdate as RecordCopyUpdateInput,
} from "@groovenet/contracts";

// Care stacks and batch logs (#941).
export type {
  RecordActionPrecision,
  RecordCareCopyRef,
  RecordCareItemRemovalReason,
  RecordCareItemReplace,
  RecordCareLogEntry,
  RecordCareLogQuery,
  RecordCareLogResponse,
  RecordCareSession,
  RecordCareSessionCreate,
  RecordCareSessionMutationResponse,
  RecordCareSessionStatus,
  RecordCareSessionVoidResponse,
  RecordCareSource,
  RecordCareStackDiscardResponse,
  RecordCareStackItem,
  RecordCareStackListQuery,
  RecordCareStackListResponse,
  RecordCareStackPull,
  RecordCareStackPullResponse,
  RecordCareStackReplace,
  RecordCareStackReplaceResponse,
  RecordCareStackResponse,
} from "@groovenet/contracts";

export type {
  AiPromptSettings,
  AiPromptSettingsUpdate,
  AiPromptSettingsUpdateResponse,
  AppearanceCorners,
  AppearanceShadows,
  AppearanceCustomColours,
  AppearanceCustomPalette,
  AppearanceFontRole,
  AppearanceFonts,
  AppearancePaletteId,
  AppearanceSettings,
  AppearanceSettingsUpdate,
  GamdlAction,
  GamdlActionRequest,
  GamdlActionResponse,
  GamdlConnectionTestDetails,
  GamdlConnectionTestResponse,
  GamdlCookieDeleteResponse,
  GamdlCookieFileInfo,
  GamdlCookieUploadResponse,
  GamdlSettings,
  GamdlSettingsChanges,
  GamdlSettingsResponse,
  GamdlSettingsUpdate,
  GamdlSettingsUpdateResponse,
  RecommendationScope,
  RecommendationSettings,
  RecommendationSettingsUpdate,
} from "@groovenet/contracts";

export type {
  CreateServerPlayer,
  ServerPlayer,
  ServerPlayerState,
  ServerPlayerCommand,
  ServerPlayerCommandInput,
  ServerPlayerCommandResult,
  ServerPlayerDevice,
  SpeakerObservation,
} from "@groovenet/contracts";

export type { HomeQuery, HomeResponse } from "@groovenet/contracts";

export type {
  RecordCareQueueQuery,
  RecordCareQueueResponse,
  RecordCareProgressQuery,
  RecordCareProgressResponse,
  RecordCareQueueItem,
} from "@groovenet/contracts";

export type { StorageResponse } from "@groovenet/contracts";
// Outbound API and AI usage rollup (#1519).
export type {
  UsageIngestBody,
  UsageIngestResponse,
  UsageQuery,
  UsageResponse,
  UsageRow,
} from "@groovenet/contracts";
// Storage orphan scan (#1052).
export type {
  MissingFileTrack,
  OrphanFile,
  OrphanScanStartResponse,
  OrphanScanSummary,
  OrphansQuery,
  OrphansResponse,
  PassedAlbum,
  TrashActionBody,
  TrashActionResponse,
  TrashBatch,
  TrashListResponse,
  TrashOrphansBody,
  TrashResponse,
  TrashSkipReason,
} from "@groovenet/contracts";

// Artists (#705, #707, #710).
export type {
  ArtistCollaborator,
  ArtistCreditRef,
  ArtistCreditRole,
  ArtistListItem,
  ArtistListQuery,
  ArtistListResponse,
  ArtistPageResponse,
  ArtistReconcileRequest,
  ArtistReconcileResponse,
  ArtistReviewItem,
} from "@groovenet/contracts";

export type { RankingProfileFile, RankingProfileImportResponse } from "@groovenet/contracts";

export type {
  ArtistAbout,
  ArtistBioUpdate,
  ArtistAboutBackfillRequest,
  ArtistAboutBackfillRun,
  ArtistContextBackfillRequest,
  ArtistContextBackfillRun,
  ArtistImage,
  ArtistImageChoice,
  ArtistWikipedia,
  ArtistExternalId,
  OpenDataSettings,
  AlbumContext,
  AlbumContextStatus,
  AlbumExternalId,
  AlbumArtistBandcamp,
  AlbumContextBackfillRequest,
  AlbumContextBackfillRun,
  AlbumExtractedFacts,
  ExtractedFact,
  ExtractedFactField,
  ExtractedFactSource,
  ExtractedFactStatus,
  ExtractedFactUpdate,
  FactExtraction,
  LocalModelSettings,
  AlbumFactsBackfillRequest,
  AlbumFactsBackfillEstimate,
  AlbumFactsBackfillRun,
} from "@groovenet/contracts";
