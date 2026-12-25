import { z } from "zod";

import { providerStatusSchema } from "./downloadProviders.js";
import { audioSourceSchema } from "./tracks.js";

/** `GET /api/health`: liveness only. Does no database or Redis work. */
export const healthResponseSchema = z.object({
  status: z.literal("ok"),
});

/** `GET /api/version`: build metadata for the About page. */
export const versionResponseSchema = z.object({
  /** `APP_VERSION`, else `IMAGE_TAG`, else the package version. */
  version: z.string(),
  /** Short commit sha; null when not baked into the image. */
  gitSha: z.string().nullable(),
  /** ISO build timestamp; null when not baked into the image. */
  builtAt: z.string().nullable(),
  nodeEnv: z.string(),
});

export const SERVICE_STATUSES = ["up", "down", "unknown"] as const;
export const serviceStatusSchema = z.enum(SERVICE_STATUSES);

/** One probed dependency on `GET /api/status`. */
export const serviceHealthSchema = z.object({
  service: z.string(),
  status: serviceStatusSchema,
  latencyMs: z.number().nullable(),
  detail: z.string().optional(),
  meta: z.record(z.string(), z.unknown()).optional(),
});

export const WRAPPER_SESSION_STATES = [
  "signed_in",
  "signed_out",
  "unreachable",
  "unknown",
] as const;
export const wrapperSessionStateSchema = z.enum(WRAPPER_SESSION_STATES);

/**
 * The Wrapper v2 session as the download worker last saw it (#1392). `unknown` means the
 * worker has stopped reporting, so the last state can no longer be trusted.
 */
export const wrapperSessionSchema = z.object({
  state: wrapperSessionStateSchema,
  /** ISO time of the worker's last check. */
  checked_at: z.string().optional(),
});

/** `GET /api/status`: reachability of the app and the services behind it. */
export const statusResponseSchema = z.object({
  services: z.array(serviceHealthSchema),
  checkedAt: z.string(),
  /** Only present when the lossless profile is on and the worker reports a session. */
  wrapper: wrapperSessionSchema.optional(),
  /** Download providers and their health (#1676). Absent from an older release. */
  providers: z.array(providerStatusSchema).optional(),
});

/** `GET /api/health/wrapper`: 200 when healthy or not configured, 503 otherwise. */
export const wrapperHealthResponseSchema = z.object({
  healthy: z.boolean(),
  /** False when no worker reports a Wrapper v2 session: lossless is not in use. */
  configured: z.boolean(),
  state: wrapperSessionStateSchema.optional(),
  checked_at: z.string().optional(),
  reason: z.enum(["wrapper-signed-out", "wrapper-unreachable", "status-unavailable"]).optional(),
});

/** `GET /api/update-check`: latest GitHub release against the running version. */
export const updateCheckResponseSchema = z.object({
  current: z.string(),
  /** False for dev/sha/"latest" builds whose version is not a release. */
  comparable: z.boolean(),
  latest: z.string().nullable(),
  updateAvailable: z.boolean(),
  releaseUrl: z.string().nullable(),
  releaseName: z.string().nullable(),
  publishedAt: z.string().nullable(),
  /** Set instead of failing the request when GitHub is unreachable. */
  error: z.string().nullable(),
});

/** One bucket of the storage breakdown. A null key means not probed yet. */
const storageBucketFields = {
  files: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
};

export const storageSourceRowSchema = z.object({
  source: audioSourceSchema.nullable(),
  ...storageBucketFields,
});

export const storageCodecRowSchema = z.object({
  codec: z.string().nullable(),
  /** Null when the file has not been probed. */
  lossless: z.boolean().nullable(),
  ...storageBucketFields,
});

/** `GET /api/system/storage`: local audio totals from stored metadata, plus the volume's free space. */
export const storageResponseSchema = z.object({
  totals: z.object({
    /** Live tracks, with or without a local file. */
    tracks: z.number().int().nonnegative(),
    files: z.number().int().nonnegative(),
    size_bytes: z.number().int().nonnegative(),
    lossless_files: z.number().int().nonnegative(),
    lossless_size_bytes: z.number().int().nonnegative(),
    /** Files with no stored `audio_*` metadata yet (see the backfill). */
    unprobed_files: z.number().int().nonnegative(),
  }),
  by_source: z.array(storageSourceRowSchema),
  by_codec: z.array(storageCodecRowSchema),
  /** Null when the audio volume cannot be read. */
  disk: z
    .object({
      total_bytes: z.number().int().nonnegative(),
      audio_bytes: z.number().int().nonnegative(),
      other_bytes: z.number().int().nonnegative(),
      free_bytes: z.number().int().nonnegative(),
    })
    .nullable(),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type VersionResponse = z.infer<typeof versionResponseSchema>;
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;
export type ServiceHealth = z.infer<typeof serviceHealthSchema>;
export type StatusResponse = z.infer<typeof statusResponseSchema>;
export type WrapperSessionState = z.infer<typeof wrapperSessionStateSchema>;
export type WrapperSession = z.infer<typeof wrapperSessionSchema>;
export type WrapperHealthResponse = z.infer<typeof wrapperHealthResponseSchema>;
export type UpdateCheckResponse = z.infer<typeof updateCheckResponseSchema>;
export type StorageSourceRow = z.infer<typeof storageSourceRowSchema>;
export type StorageCodecRow = z.infer<typeof storageCodecRowSchema>;
export type StorageResponse = z.infer<typeof storageResponseSchema>;

export const systemJsonSchemas = {
  HealthResponse: z.toJSONSchema(healthResponseSchema),
  VersionResponse: z.toJSONSchema(versionResponseSchema),
  ServiceHealth: z.toJSONSchema(serviceHealthSchema),
  StatusResponse: z.toJSONSchema(statusResponseSchema),
  WrapperSession: z.toJSONSchema(wrapperSessionSchema),
  WrapperHealthResponse: z.toJSONSchema(wrapperHealthResponseSchema),
  UpdateCheckResponse: z.toJSONSchema(updateCheckResponseSchema),
  StorageResponse: z.toJSONSchema(storageResponseSchema),
};
