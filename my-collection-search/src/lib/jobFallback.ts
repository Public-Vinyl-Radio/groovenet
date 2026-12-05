export type AacFallback = { reason: "wrapper_signed_out" | "download_error" };

/**
 * A download job that asked for lossless and came down as AAC (#1392). The worker records
 * this in the job result; a job without it is a plain success.
 */
export function aacFallbackOf(result: unknown): AacFallback | null {
  if (typeof result !== "object" || result === null) return null;
  const { fallback, fallback_reason } = result as Record<string, unknown>;
  if (fallback !== "aac") return null;
  return {
    reason: fallback_reason === "wrapper_signed_out" ? "wrapper_signed_out" : "download_error",
  };
}
