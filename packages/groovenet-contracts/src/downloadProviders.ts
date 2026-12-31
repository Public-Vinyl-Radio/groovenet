import { z } from "zod";

/**
 * The download provider contract (epic #1665, design in
 * `docs/design/download-providers.md` §3.4).
 *
 * A provider is a container that registers a manifest, claims jobs over REST,
 * writes files into its own incoming directory and reports a result; the core
 * validates and attaches the files. Everything a provider exchanges with the
 * app is one of the shapes below, so a provider in another repository keeps
 * working across core releases.
 *
 * `strict()` is used on what the core reads, `passthrough()` on `options` and
 * provider-reported `details`, which the core treats as opaque. Additive fields
 * are allowed within a version; anything a v1 provider would misread is v2.
 */

/**
 * How long a claimed job stays leased without a progress call (#1677). A provider
 * renews by reporting progress; an expired lease sends the job back to its queue.
 */
export const PROVIDER_LEASE_SECONDS = 90;

/** Claims before a job that keeps losing its lease is failed with `lease_expired`. */
export const PROVIDER_MAX_ATTEMPTS = 3;

/** The longest `jobs/next` holds a request open. Short, so a colour swap is never kept waiting. */
export const PROVIDER_MAX_WAIT_SECONDS = 15;

/** The contract version this release speaks. Manifests and jobs carry it. */
export const PROVIDER_CONTRACT_VERSION = 1;

const dateTime = { format: "date-time" } as const;

/** A provider id: also its queue suffix and its incoming directory name. */
export const PROVIDER_ID_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
export const providerIdSchema = z.string().regex(PROVIDER_ID_PATTERN);

/** Link kinds the core ships with. A provider may declare others in its manifest. */
export const KNOWN_LINK_KINDS = [
  "apple_music",
  "youtube",
  "soundcloud",
  "bandcamp",
  "file",
] as const;
/** A link kind is any short lowercase token, so a new service needs no core change. */
export const linkKindSchema = z.string().regex(/^[a-z][a-z0-9_-]{1,31}$/);
export type LinkKind = z.infer<typeof linkKindSchema>;

export const PROVIDER_KINDS = ["fetch", "import"] as const;
export const providerKindSchema = z.enum(PROVIDER_KINDS);
export type ProviderKind = z.infer<typeof providerKindSchema>;

export const PROVIDER_SCOPES = ["track", "album"] as const;
export const providerScopeSchema = z.enum(PROVIDER_SCOPES);
export type ProviderScope = z.infer<typeof providerScopeSchema>;

export const PROVIDER_OPS = ["fetch", "match"] as const;
export const providerOpSchema = z.enum(PROVIDER_OPS);
export type ProviderOp = z.infer<typeof providerOpSchema>;

export const PROVIDER_FORMATS = ["flac", "alac", "m4a", "mp3", "opus", "wav"] as const;
export const providerFormatSchema = z.enum(PROVIDER_FORMATS);
export type ProviderFormat = z.infer<typeof providerFormatSchema>;

// ─── Errors ───────────────────────────────────────────────────────────────────

/** Today's `describe_gamdl_error` categories, made provider-neutral. */
export const PROVIDER_ERROR_CODES = [
  "auth_required",
  "subscription_required",
  "not_found",
  "region_unavailable",
  "rate_limited",
  "timeout",
  "invalid_job",
  "source_changed",
  "internal",
] as const;
export const providerErrorCodeSchema = z.enum(PROVIDER_ERROR_CODES);
export type ProviderErrorCode = z.infer<typeof providerErrorCodeSchema>;

export const providerErrorSchema = z.strictObject({
  code: providerErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
});
export type ProviderError = z.infer<typeof providerErrorSchema>;

/** A secret file's key: lowercase, digits, `-` and `_`, as it appears in a URL. */
export const SECRET_FILE_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
/** The most a provider's secret file may hold. A cookie export is a few KB. */
export const SECRET_FILE_MAX_BYTES = 262144;

// ─── Settings schema (§3.6) ───────────────────────────────────────────────────

/** Shown under a field's label in the generic Settings form. */
const fieldHelp = z.string().optional();

/**
 * A flat list of enum, boolean and integer fields, plus secret files. No free text.
 *
 * A `secret_file` is a credential the owner uploads (a cookie export, say). It is not a
 * value: it is stored apart from `provider_settings`, never sent back to a browser, and
 * handed to the provider only over its own token (`GET /api/providers/{id}/files/{key}`).
 * Whether the file still works is the provider's to say, as a health check whose `id` is the
 * field's `key`.
 */
export const providerSettingsFieldSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("enum"),
    key: z.string().min(1),
    label: z.string(),
    help: fieldHelp,
    default: z.string(),
    options: z.array(z.strictObject({ value: z.string(), label: z.string() })).min(1),
  }),
  z.strictObject({
    type: z.literal("boolean"),
    key: z.string().min(1),
    label: z.string(),
    help: fieldHelp,
    default: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("integer"),
    key: z.string().min(1),
    label: z.string(),
    help: fieldHelp,
    default: z.number().int(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  }),
  z.strictObject({
    type: z.literal("secret_file"),
    /** Also the file's name in the API path, so it follows the same shape as a provider id. */
    key: z.string().regex(SECRET_FILE_KEY_PATTERN),
    label: z.string(),
    help: fieldHelp,
    /** File extensions the picker offers, such as `.txt`. Advisory: the provider validates. */
    accept: z.array(z.string().regex(/^\.[a-z0-9]{1,10}$/i)).optional(),
    /** Largest upload in bytes; the app caps it at `SECRET_FILE_MAX_BYTES` regardless. */
    max_bytes: z.number().int().min(1).max(SECRET_FILE_MAX_BYTES).optional(),
  }),
]);
export type ProviderSettingsField = z.infer<typeof providerSettingsFieldSchema>;
/** The fields that carry a value, as opposed to a secret file. */
export type ProviderValueField = Exclude<ProviderSettingsField, { type: "secret_file" }>;

export const providerSettingsSchemaSchema = z.strictObject({
  fields: z.array(providerSettingsFieldSchema),
});
export type ProviderSettingsSchema = z.infer<typeof providerSettingsSchemaSchema>;

// ─── Registration and heartbeat (§3.4, §3.5) ──────────────────────────────────

export const providerAcceptsSchema = z.union([
  z.strictObject({ link_kind: linkKindSchema }),
  z.strictObject({ url_host: z.string().min(1) }),
]);
export type ProviderAccepts = z.infer<typeof providerAcceptsSchema>;

export const providerCapabilitiesSchema = z.strictObject({
  match: z.boolean(),
  lossless: z.boolean(),
  formats: z.array(providerFormatSchema),
  needs_credentials: z.boolean(),
  /**
   * The provider can replace a file the library already has with a better one from its
   * source (a job with `replace`). The core offers "upgrade" prompts only while a routable
   * provider says so; absent means no.
   */
  upgrade: z.boolean().optional(),
  /** Jobs the provider claims at once. */
  max_concurrency: z.number().int().min(1),
  /** Advisory, shown on the System page. */
  rate_limit: z
    .strictObject({ requests: z.number().int().min(1), per_seconds: z.number().int().min(1) })
    .optional(),
});
export type ProviderCapabilities = z.infer<typeof providerCapabilitiesSchema>;

/** `PUT /api/providers/{id}` without health: what a provider is. */
export const providerManifestSchema = z.strictObject({
  contract: z.number().int().min(1),
  id: providerIdSchema,
  name: z.string().min(1),
  /** The provider's own semver. */
  version: z.string().min(1),
  kind: providerKindSchema,
  /** Routing for a fetch provider: which links it can fetch. */
  accepts: z.array(providerAcceptsSchema),
  scopes: z.array(providerScopeSchema),
  capabilities: providerCapabilitiesSchema,
  settings_schema: providerSettingsSchemaSchema.optional(),
});
export type ProviderManifest = z.infer<typeof providerManifestSchema>;

export const PROVIDER_HEALTH_STATES = ["ok", "degraded", "down"] as const;
export const providerHealthStateSchema = z.enum(PROVIDER_HEALTH_STATES);
export type ProviderHealthState = z.infer<typeof providerHealthStateSchema>;

export const providerHealthCheckSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
  state: z.string(),
  checked_at: z.string().meta(dateTime),
});
export type ProviderHealthCheck = z.infer<typeof providerHealthCheckSchema>;

export const providerHealthSchema = z.strictObject({
  state: providerHealthStateSchema,
  /** Short, shown on the System page. */
  detail: z.string().optional(),
  checks: z.array(providerHealthCheckSchema).optional(),
});
export type ProviderHealth = z.infer<typeof providerHealthSchema>;

/** `PUT /api/providers/{id}`: the manifest plus current health, sent at start and every 30 s. */
export const providerHeartbeatSchema = providerManifestSchema.extend({
  health: providerHealthSchema,
});
export type ProviderHeartbeat = z.infer<typeof providerHeartbeatSchema>;

// ─── Registry status (§3.5) ───────────────────────────────────────────────────

/** The contract versions this release serves. A manifest outside the range is listed, never routed. */
export const MIN_SUPPORTED_PROVIDER_CONTRACT = 1;
export const MAX_SUPPORTED_PROVIDER_CONTRACT = PROVIDER_CONTRACT_VERSION;

/** A heartbeat older than this means the provider is down, whatever it last reported. */
export const PROVIDER_HEARTBEAT_STALE_SECONDS = 90;

export function isSupportedProviderContract(contract: number): boolean {
  return (
    Number.isInteger(contract) &&
    contract >= MIN_SUPPORTED_PROVIDER_CONTRACT &&
    contract <= MAX_SUPPORTED_PROVIDER_CONTRACT
  );
}

/** `incompatible` is a contract this release does not speak; the rest are the provider's own health. */
export const PROVIDER_STATES = ["ok", "degraded", "down", "incompatible"] as const;
export const providerStateSchema = z.enum(PROVIDER_STATES);
export type ProviderState = z.infer<typeof providerStateSchema>;

/** One provider as `GET /api/providers` and `GET /api/status` list it. */
export const providerStatusSchema = z.object({
  id: providerIdSchema,
  name: z.string(),
  version: z.string(),
  kind: providerKindSchema,
  /** The contract the provider's last heartbeat named. */
  contract: z.number().int(),
  /** The owner's per-provider switch; a disabled provider is never routed. */
  enabled: z.boolean(),
  /** What the app makes of it: a stale heartbeat reads `down`. */
  state: providerStateSchema,
  /** Enabled, contract supported, heartbeat fresh and not `down` (§3.5). */
  routable: z.boolean(),
  /** Why it is not `ok`, in a few words. */
  detail: z.string().optional(),
  /** What the provider reported, as it reported it. */
  health: providerHealthSchema,
  /** Absent for an incompatible contract, whose manifest the app cannot read. */
  accepts: z.array(providerAcceptsSchema).optional(),
  scopes: z.array(providerScopeSchema).optional(),
  capabilities: providerCapabilitiesSchema.optional(),
  /** What the owner can set for this provider, from its manifest. */
  settings_schema: providerSettingsSchemaSchema.optional(),
  first_seen_at: z.string().meta(dateTime),
  last_heartbeat_at: z.string().meta(dateTime),
  heartbeat_age_seconds: z.number().int().nonnegative(),
  /** Jobs waiting on `download_queue:<id>`. */
  queue_depth: z.number().int().nonnegative(),
});
export type ProviderStatus = z.infer<typeof providerStatusSchema>;

/** `GET /api/providers`. */
export const providersListResponseSchema = z.object({ providers: z.array(providerStatusSchema) });
export type ProvidersListResponse = z.infer<typeof providersListResponseSchema>;

/** `PUT /api/providers/{id}`: how the app took the heartbeat. */
export const providerHeartbeatResponseSchema = z.object({
  id: providerIdSchema,
  state: providerStateSchema,
  routable: z.boolean(),
  contract_supported: z.boolean(),
  /** The newest contract this app speaks, so an incompatible provider can say what to upgrade to. */
  supported_contract: z.number().int(),
});
export type ProviderHeartbeatResponse = z.infer<typeof providerHeartbeatResponseSchema>;

// ─── Jobs (§3.2, §3.4) ────────────────────────────────────────────────────────

export const providerJobTrackSchema = z.strictObject({
  track_id: z.string(),
  position: z.string().nullable(),
  title: z.string(),
  artist: z.string(),
  duration_seconds: z.number().nullable(),
  isrc: z.string().nullable(),
  links: z.record(linkKindSchema, z.string()),
});
export type ProviderJobTrack = z.infer<typeof providerJobTrackSchema>;

export const providerJobTargetSchema = z.strictObject({
  friend_id: z.number().int(),
  release_id: z.string().nullable(),
  album: z
    .strictObject({ title: z.string(), artist: z.string(), year: z.string().nullable() })
    .optional(),
  tracks: z.array(providerJobTrackSchema),
});
export type ProviderJobTarget = z.infer<typeof providerJobTargetSchema>;

/** `POST /api/providers/{id}/jobs/next` → 200, or 204 when nothing is queued. */
export const providerJobSchema = z.strictObject({
  contract: z.number().int().min(1),
  job_id: z.string(),
  provider: providerIdSchema,
  op: providerOpSchema,
  scope: providerScopeSchema,
  attempt: z.number().int().min(1),
  lease_seconds: z.number().int().min(1),
  target: providerJobTargetSchema,
  source: z.strictObject({ url: z.string(), link_kind: linkKindSchema }).nullable(),
  /** An upgrade: the provider just fetches, the core replaces. */
  replace: z.strictObject({ local_audio_url: z.string() }).optional(),
  /** Provider settings (§3.6), opaque to the core. */
  options: z.record(z.string(), z.unknown()),
  /** Relative to the provider's incoming mount. */
  output: z.strictObject({ dir: z.string() }),
});
export type ProviderJob = z.infer<typeof providerJobSchema>;

/** `POST /api/provider-jobs/{jobId}/progress`: also renews the lease. */
export const providerProgressSchema = z.strictObject({
  progress: z.number().min(0).max(100),
  stage: z.string().optional(),
  log: z.array(z.string()).optional(),
});
export type ProviderProgress = z.infer<typeof providerProgressSchema>;

/** How `POST /api/provider-jobs/{jobId}/progress` took the report. */
export const providerProgressResponseSchema = z.object({
  /** When the renewed lease runs out unless the provider reports again. */
  lease_expires_at: z.string().meta(dateTime),
});
export type ProviderProgressResponse = z.infer<typeof providerProgressResponseSchema>;

// ─── Results (§3.4) ───────────────────────────────────────────────────────────

/**
 * A path the provider reports must stay inside `output.dir`: relative, no
 * `..`, no drive or NUL. The core still checks the resolved path; this rejects
 * the obvious at the edge.
 */
export function isSafeRelativePath(value: string): boolean {
  if (value.length === 0 || value.includes("\0") || value.includes("\\")) return false;
  if (value.startsWith("/") || /^[a-zA-Z]:/.test(value)) return false;
  return value.split("/").every((segment) => segment !== ".." && segment !== "");
}

export const providerFileSchema = z.strictObject({
  path: z.string().refine(isSafeRelativePath, { message: "path must be relative to output.dir" }),
  /** Which track; an album fetch may give `position` only. */
  track_id: z.string().optional(),
  position: z.string().optional(),
  format: z.string(),
  codec: z.string().optional(),
  sample_rate: z.number().int().positive().optional(),
  bit_depth: z.number().int().positive().optional(),
  bytes: z.number().int().nonnegative(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type ProviderFile = z.infer<typeof providerFileSchema>;

const failedNeedsError = (value: { status: string; error?: unknown }) =>
  value.status !== "failed" || value.error !== undefined;
const failedNeedsErrorMessage = { message: "a failed result needs an error", path: ["error"] };

/** `POST /api/provider-jobs/{jobId}/result` for `op: "fetch"`. */
export const fetchResultSchema = z
  .strictObject({
    status: z.enum(["completed", "failed"]),
    error: providerErrorSchema.optional(),
    files: z.array(providerFileSchema),
    /** What was actually fetched. */
    source: z.strictObject({ url: z.string(), provider_ref: z.string().optional() }).optional(),
    /** An AAC fallback, for any provider. */
    quality_fallback: z
      .strictObject({ requested: z.string(), delivered: z.string(), reason: z.string() })
      .optional(),
    /** Provider-reported detail, opaque to the core. */
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(failedNeedsError, failedNeedsErrorMessage);
export type FetchResult = z.infer<typeof fetchResultSchema>;

export const matchCandidateSchema = z.strictObject({
  track_id: z.string(),
  url: z.string(),
  link_kind: linkKindSchema,
  confidence: z.number().min(0).max(1),
  title: z.string().optional(),
  artist: z.string().optional(),
  duration_seconds: z.number().optional(),
  quality: z.strictObject({ lossless: z.boolean(), format: z.string().optional() }).optional(),
});
export type MatchCandidate = z.infer<typeof matchCandidateSchema>;

/** `POST /api/provider-jobs/{jobId}/result` for `op: "match"`. */
export const matchResultSchema = z
  .strictObject({
    status: z.enum(["completed", "failed"]),
    error: providerErrorSchema.optional(),
    candidates: z.array(matchCandidateSchema),
  })
  .refine(failedNeedsError, failedNeedsErrorMessage);
export type MatchResult = z.infer<typeof matchResultSchema>;

export const providerResultSchema = z.union([fetchResultSchema, matchResultSchema]);
export type ProviderResult = z.infer<typeof providerResultSchema>;

/**
 * What the app did with a result: `completed` and `failed` are final; `requeued` means
 * the job goes back to a queue (a retryable failure, or the next source for the track).
 */
export const PROVIDER_RESULT_OUTCOMES = ["completed", "failed", "requeued"] as const;
export const providerResultResponseSchema = z.object({
  outcome: z.enum(PROVIDER_RESULT_OUTCOMES),
});
export type ProviderResultResponse = z.infer<typeof providerResultResponseSchema>;

// ─── Import offers (watch folder, §5.1) ──────────────────────────────────────

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

/** Tags an import provider read from a file. The core does the matching, so all are optional. */
export const importTagsSchema = z.strictObject({
  title: z.string().optional(),
  artist: z.string().optional(),
  album: z.string().optional(),
  album_artist: z.string().optional(),
  /** As tagged: "3", "3/12" or a vinyl position such as "A2". */
  track_number: z.string().optional(),
  isrc: z.string().optional(),
  /** The Discogs release id, from a tag or a MusicBrainz-style custom field. */
  discogs_release_id: z.string().optional(),
  year: z.string().optional(),
});
export type ImportTags = z.infer<typeof importTagsSchema>;

/** One file an import provider found. `path` is relative to the folder it watches. */
export const importOfferFileSchema = z.strictObject({
  sha256: sha256Schema,
  path: z.string().min(1),
  size_bytes: z.number().int().nonnegative(),
  duration_seconds: z.number().nonnegative().nullable(),
  format: z.string(),
  tags: importTagsSchema,
});
export type ImportOfferFile = z.infer<typeof importOfferFileSchema>;

export const IMPORT_OFFERS_MAX_FILES = 200;

/** `POST /api/providers/{id}/offers`. */
export const importOffersBodySchema = z.strictObject({
  contract: z.literal(1),
  files: z.array(importOfferFileSchema).min(1).max(IMPORT_OFFERS_MAX_FILES),
});
export type ImportOffersBody = z.infer<typeof importOffersBodySchema>;

/**
 * What the core made of an offer: `accepted` (a confident match, to be copied), `review`
 * (the owner decides), `known` (offered before: nothing to do) or `skipped`.
 */
export const IMPORT_OFFER_DECISIONS = ["accepted", "review", "known", "skipped"] as const;
export const importOffersResponseSchema = z.object({
  offers: z.array(z.object({ sha256: sha256Schema, status: z.enum(IMPORT_OFFER_DECISIONS) })),
});
export type ImportOffersResponse = z.infer<typeof importOffersResponseSchema>;

/** An accepted offer waiting for the provider to copy the file into `output_dir`. */
export const importAcceptedOfferSchema = z.object({
  offer_id: z.number().int(),
  sha256: sha256Schema,
  path: z.string(),
  /** Relative to the provider's incoming mount. */
  output_dir: z.string(),
});
export type ImportAcceptedOffer = z.infer<typeof importAcceptedOfferSchema>;

/**
 * `POST /api/providers/{id}/offers/next`: offers to copy, and whether the owner asked for a
 * scan now. An accepted offer is handed out again until its result arrives.
 */
export const importNextResponseSchema = z.object({
  scan_requested: z.boolean(),
  accepted: z.array(importAcceptedOfferSchema),
});
export type ImportNextResponse = z.infer<typeof importNextResponseSchema>;

export const IMPORT_OFFER_STATUSES = [
  "accepted",
  "review",
  "attached",
  "skipped",
  "failed",
] as const;
export const importOfferStatusSchema = z.enum(IMPORT_OFFER_STATUSES);
export type ImportOfferStatus = z.infer<typeof importOfferStatusSchema>;

export const IMPORT_POLICIES = ["fill", "replace"] as const;
export const importPolicySchema = z.enum(IMPORT_POLICIES);
export type ImportPolicy = z.infer<typeof importPolicySchema>;

export const IMPORT_MATCH_METHODS = [
  "discogs_release",
  "isrc",
  "album_track",
  "artist_title",
  "manual",
] as const;
export const importMatchMethodSchema = z.enum(IMPORT_MATCH_METHODS);
export type ImportMatchMethod = z.infer<typeof importMatchMethodSchema>;

/** A track an offer might belong to, shown in the review list. */
export const importCandidateSchema = z.object({
  track_id: z.string(),
  title: z.string(),
  artist: z.string(),
  album: z.string().nullable(),
  position: z.string().nullable(),
  has_audio: z.boolean(),
  method: importMatchMethodSchema,
});
export type ImportCandidate = z.infer<typeof importCandidateSchema>;

/** One row of the Imports review list. */
export const importOfferSchema = z.object({
  id: z.number().int(),
  provider: providerIdSchema,
  status: importOfferStatusSchema,
  path: z.string(),
  sha256: sha256Schema,
  size_bytes: z.number().int(),
  duration_seconds: z.number().nullable(),
  format: z.string(),
  tags: importTagsSchema,
  track_id: z.string().nullable(),
  policy: importPolicySchema,
  /** Why it is in review: `no_match`, `ambiguous` or `has_audio`. */
  reason: z.string().nullable(),
  candidates: z.array(importCandidateSchema),
  error: z.string().nullable(),
  created_at: z.string(),
});
export type ImportOffer = z.infer<typeof importOfferSchema>;

/** `GET /api/imports`. */
export const importOffersListSchema = z.object({
  results: z.array(importOfferSchema),
  counts: z.record(z.string(), z.number().int()),
  /** Whether an import provider is registered, so the page can say what to set up. */
  provider_registered: z.boolean(),
});
export type ImportOffersList = z.infer<typeof importOffersListSchema>;

/** `POST /api/imports/{id}`: attach the file to a track, or skip it. */
export const importResolveBodySchema = z.union([
  z.strictObject({
    action: z.literal("attach"),
    track_id: z.string().min(1),
    policy: importPolicySchema,
  }),
  z.strictObject({ action: z.literal("skip") }),
]);
export type ImportResolveBody = z.infer<typeof importResolveBodySchema>;

export const importScanResponseSchema = z.object({ requested: z.boolean() });

// ─── Provider settings API (§3.6) ────────────────────────────────────────────

/** One stored secret file, described without its content. */
export const providerSecretFileInfoSchema = z.object({
  present: z.boolean(),
  filename: z.string().nullable(),
  size_bytes: z.number().int().nonnegative().nullable(),
  updated_at: z.string().meta(dateTime).nullable(),
});
export type ProviderSecretFileInfo = z.infer<typeof providerSecretFileInfoSchema>;

/** `GET /api/providers/{id}/settings?friend_id=`: the schema, this library's values and the files. */
export const providerSettingsResponseSchema = z.object({
  provider_id: providerIdSchema,
  friend_id: z.number().int(),
  schema: providerSettingsSchemaSchema,
  values: z.record(z.string(), z.unknown()),
  files: z.record(z.string(), providerSecretFileInfoSchema),
});
export type ProviderSettingsResponse = z.infer<typeof providerSettingsResponseSchema>;

/** `PUT /api/providers/{id}/settings`: the values to keep; anything outside the schema is dropped. */
export const providerSettingsPutBodySchema = z.object({
  friend_id: z.number().int().positive(),
  values: z.record(z.string(), z.unknown()),
});
export type ProviderSettingsPutBody = z.infer<typeof providerSettingsPutBodySchema>;

/** `PUT` or `DELETE /api/providers/{id}/files/{key}`: what is stored now. */
export const providerSecretFileResponseSchema = z.object({ file: providerSecretFileInfoSchema });
export type ProviderSecretFileResponse = z.infer<typeof providerSecretFileResponseSchema>;

// ─── OpenAPI ──────────────────────────────────────────────────────────────────

export const downloadProviderJsonSchemas = {
  ProviderManifest: z.toJSONSchema(providerManifestSchema),
  ProviderHeartbeat: z.toJSONSchema(providerHeartbeatSchema),
  ProviderJob: z.toJSONSchema(providerJobSchema),
  ProviderProgress: z.toJSONSchema(providerProgressSchema),
  ProviderProgressResponse: z.toJSONSchema(providerProgressResponseSchema),
  ProviderResult: z.toJSONSchema(providerResultSchema),
  ProviderResultResponse: z.toJSONSchema(providerResultResponseSchema),
  ProviderStatus: z.toJSONSchema(providerStatusSchema),
  ProvidersListResponse: z.toJSONSchema(providersListResponseSchema),
  ProviderHeartbeatResponse: z.toJSONSchema(providerHeartbeatResponseSchema),
  FetchResult: z.toJSONSchema(fetchResultSchema),
  MatchResult: z.toJSONSchema(matchResultSchema),
  ImportOffersBody: z.toJSONSchema(importOffersBodySchema),
  ImportOffersResponse: z.toJSONSchema(importOffersResponseSchema),
  ImportNextResponse: z.toJSONSchema(importNextResponseSchema),
  ImportOffersList: z.toJSONSchema(importOffersListSchema),
  ImportResolveBody: z.toJSONSchema(importResolveBodySchema),
  ImportOffer: z.toJSONSchema(importOfferSchema),
  ImportScanResponse: z.toJSONSchema(importScanResponseSchema),
  ProviderSettingsResponse: z.toJSONSchema(providerSettingsResponseSchema),
  ProviderSettingsPutBody: z.toJSONSchema(providerSettingsPutBodySchema),
  ProviderSecretFileResponse: z.toJSONSchema(providerSecretFileResponseSchema),
};
