import { describe, expect, it } from "vitest";
import {
  SERVICE_STATUSES,
  healthResponseSchema,
  statusResponseSchema,
  storageResponseSchema,
  systemJsonSchemas,
  updateCheckResponseSchema,
  wrapperHealthResponseSchema,
  versionResponseSchema,
} from "./system.js";

describe("system contracts", () => {
  it("accepts the health probe body", () => {
    expect(healthResponseSchema.parse({ status: "ok" })).toEqual({ status: "ok" });
    expect(healthResponseSchema.safeParse({ status: "down" }).success).toBe(false);
  });

  it("accepts version info with nullable build metadata", () => {
    const info = { version: "1.2.3", gitSha: null, builtAt: null, nodeEnv: "production" };
    expect(versionResponseSchema.parse(info)).toEqual(info);
    expect(versionResponseSchema.safeParse({ ...info, version: 1 }).success).toBe(false);
  });

  it("publishes the service statuses and optional probe detail", () => {
    expect(SERVICE_STATUSES).toEqual(["up", "down", "unknown"]);
    const status = {
      services: [
        { service: "app", status: "up", latencyMs: 0 },
        {
          service: "embedding_queue",
          status: "unknown",
          latencyMs: null,
          detail: "boom",
          meta: { queueDepth: 3 },
        },
      ],
      checkedAt: "2026-11-06T00:00:00.000Z",
    };
    expect(statusResponseSchema.parse(status)).toEqual(status);
    expect(
      statusResponseSchema.safeParse({
        ...status,
        services: [{ service: "app", status: "sideways", latencyMs: 0 }],
      }).success,
    ).toBe(false);
  });

  it("accepts an update check that carries an error", () => {
    const check = {
      current: "dev",
      comparable: false,
      latest: null,
      updateAvailable: false,
      releaseUrl: null,
      releaseName: null,
      publishedAt: null,
      error: "No published releases yet",
    };
    expect(updateCheckResponseSchema.parse(check)).toEqual(check);
  });

  it("accepts a storage summary, with and without a readable disk", () => {
    const body = {
      totals: {
        tracks: 5,
        files: 3,
        size_bytes: 300,
        lossless_files: 1,
        lossless_size_bytes: 200,
        unprobed_files: 1,
      },
      by_source: [{ source: null, files: 1, size_bytes: 0 }],
      by_codec: [{ codec: "flac", lossless: true, files: 1, size_bytes: 200 }],
      disk: null,
    };
    expect(storageResponseSchema.parse(body)).toEqual(body);
    expect(() =>
      storageResponseSchema.parse({ ...body, by_source: [{ source: "tape" }] }),
    ).toThrow();
  });

  it("exports JSON Schema components", () => {
    expect(Object.keys(systemJsonSchemas).sort()).toEqual([
      "HealthResponse",
      "ServiceHealth",
      "StatusResponse",
      "StorageResponse",
      "UpdateCheckResponse",
      "VersionResponse",
      "WrapperHealthResponse",
      "WrapperSession",
    ]);
    expect(systemJsonSchemas.ServiceHealth).toMatchObject({
      properties: { status: { enum: ["up", "down", "unknown"] } },
    });
  });

  it("carries the wrapper session on the status response only when reported", () => {
    const base = { services: [], checkedAt: "2026-12-05T00:00:00.000Z" };
    expect(statusResponseSchema.parse(base)).toEqual(base);
    const withWrapper = { ...base, wrapper: { state: "signed_out", checked_at: base.checkedAt } };
    expect(statusResponseSchema.parse(withWrapper)).toEqual(withWrapper);
    expect(
      statusResponseSchema.safeParse({ ...base, wrapper: { state: "logged_out" } }).success,
    ).toBe(false);
  });

  it("accepts the wrapper health bodies", () => {
    expect(wrapperHealthResponseSchema.parse({ healthy: true, configured: false })).toEqual({
      healthy: true,
      configured: false,
    });
    expect(
      wrapperHealthResponseSchema.safeParse({
        healthy: false,
        configured: true,
        state: "signed_out",
        reason: "wrapper-signed-out",
      }).success,
    ).toBe(true);
  });
});
