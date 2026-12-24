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

// ─── Settings schema (§3.6) ───────────────────────────────────────────────────

/** A flat list of enum, boolean and integer fields. No free text, no secrets. */
export const providerSettingsFieldSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("enum"),
    key: z.string().min(1),
    label: z.string(),
    default: z.string(),
    options: z.array(z.strictObject({ value: z.string(), label: z.string() })).min(1),
  }),
  z.strictObject({
    type: z.literal("boolean"),
    key: z.string().min(1),
    label: z.string(),
    default: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("integer"),
    key: z.string().min(1),
    label: z.string(),
    default: z.number().int(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
  }),
]);
export type ProviderSettingsField = z.infer<typeof providerSettingsFieldSchema>;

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

// ─── OpenAPI ──────────────────────────────────────────────────────────────────

export const downloadProviderJsonSchemas = {
  ProviderManifest: z.toJSONSchema(providerManifestSchema),
  ProviderHeartbeat: z.toJSONSchema(providerHeartbeatSchema),
  ProviderJob: z.toJSONSchema(providerJobSchema),
  ProviderProgress: z.toJSONSchema(providerProgressSchema),
  FetchResult: z.toJSONSchema(fetchResultSchema),
  MatchResult: z.toJSONSchema(matchResultSchema),
};
