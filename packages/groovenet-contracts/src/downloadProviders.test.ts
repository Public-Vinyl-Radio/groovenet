import { describe, expect, it } from "vitest";
import {
  IMPORT_OFFERS_MAX_FILES,
  importNextResponseSchema,
  importOfferSchema,
  importOffersBodySchema,
  importOffersListSchema,
  importOffersResponseSchema,
  importResolveBodySchema,
  importScanResponseSchema,
  PROVIDER_HEARTBEAT_STALE_SECONDS,
  PROVIDER_LEASE_SECONDS,
  PROVIDER_MAX_ATTEMPTS,
  PROVIDER_MAX_WAIT_SECONDS,
  providerProgressResponseSchema,
  providerResultResponseSchema,
  isSupportedProviderContract,
  providerStatusSchema,
  KNOWN_LINK_KINDS,
  PROVIDER_CONTRACT_VERSION,
  PROVIDER_ERROR_CODES,
  downloadProviderJsonSchemas,
  fetchResultSchema,
  isSafeRelativePath,
  linkKindSchema,
  matchResultSchema,
  providerHeartbeatSchema,
  providerIdSchema,
  providerJobSchema,
  providerManifestSchema,
  providerProgressSchema,
  providerResultSchema,
  providerSettingsSchemaSchema,
  providerSettingsResponseSchema,
  providerSettingsPutBodySchema,
  providerSecretFileResponseSchema,
  SECRET_FILE_MAX_BYTES,
} from "./downloadProviders.js";

const manifest = {
  contract: 1,
  id: "apple-music",
  name: "Apple Music (private)",
  version: "1.0.0",
  kind: "fetch",
  accepts: [{ link_kind: "apple_music" }, { url_host: "music.apple.com" }],
  scopes: ["track", "album"],
  capabilities: {
    match: false,
    lossless: true,
    formats: ["flac", "m4a"],
    needs_credentials: true,
    max_concurrency: 1,
    rate_limit: { requests: 30, per_seconds: 60 },
  },
};

const job = {
  contract: 1,
  job_id: "j1",
  provider: "apple-music",
  op: "fetch",
  scope: "track",
  attempt: 1,
  lease_seconds: 120,
  target: {
    friend_id: 1,
    release_id: "42",
    album: { title: "Album", artist: "Artist", year: "1999" },
    tracks: [
      {
        track_id: "42-A1",
        position: "A1",
        title: "Song",
        artist: "Artist",
        duration_seconds: 215,
        isrc: null,
        links: { apple_music: "https://music.apple.com/us/song/1" },
      },
    ],
  },
  source: { url: "https://music.apple.com/us/song/1", link_kind: "apple_music" },
  options: { quality: "lossless", anything: [1, 2] },
  output: { dir: "j1" },
};

describe("download provider contract", () => {
  it("is version 1 with the documented vocabulary", () => {
    expect(PROVIDER_CONTRACT_VERSION).toBe(1);
    expect(PROVIDER_ERROR_CODES).toEqual([
      "auth_required",
      "subscription_required",
      "not_found",
      "region_unavailable",
      "rate_limited",
      "timeout",
      "invalid_job",
      "source_changed",
      "internal",
    ]);
    expect(KNOWN_LINK_KINDS).toContain("apple_music");
  });

  it("validates provider ids and link kinds", () => {
    expect(providerIdSchema.safeParse("watch-folder").success).toBe(true);
    for (const bad of ["A", "a", "1abc", "has space", "x".repeat(33)]) {
      expect(providerIdSchema.safeParse(bad).success, bad).toBe(false);
    }
    // A community provider's own kind needs no core change.
    expect(linkKindSchema.safeParse("beatport").success).toBe(true);
    expect(linkKindSchema.safeParse("Beat Port").success).toBe(false);
  });

  it("parses a manifest and rejects what the core would misread", () => {
    expect(providerManifestSchema.parse(manifest)).toMatchObject({ id: "apple-music" });
    expect(providerManifestSchema.safeParse({ ...manifest, kind: "stream" }).success).toBe(false);
    expect(providerManifestSchema.safeParse({ ...manifest, surprise: 1 }).success).toBe(false);
    expect(
      providerManifestSchema.safeParse({
        ...manifest,
        capabilities: { ...manifest.capabilities, max_concurrency: 0 },
      }).success,
    ).toBe(false);
    expect(
      providerManifestSchema.safeParse({
        ...manifest,
        accepts: [{ link_kind: "x", url_host: "y" }],
      }).success,
    ).toBe(false);
  });

  it("adds health to make a heartbeat", () => {
    const heartbeat = {
      ...manifest,
      health: {
        state: "degraded",
        detail: "session expired",
        checks: [
          {
            id: "session",
            label: "Session",
            state: "signed_out",
            checked_at: "2026-12-24T10:00:00Z",
          },
        ],
      },
    };
    expect(providerHeartbeatSchema.parse(heartbeat).health.state).toBe("degraded");
    expect(providerHeartbeatSchema.safeParse({ ...manifest }).success).toBe(false);
    expect(
      providerHeartbeatSchema.safeParse({ ...manifest, health: { state: "great" } }).success,
    ).toBe(false);
  });

  it("accepts a flat settings schema of enum, boolean and integer fields only", () => {
    const schema = {
      fields: [
        {
          type: "enum",
          key: "quality",
          label: "Quality",
          default: "best",
          options: [{ value: "best", label: "Best" }],
        },
        { type: "boolean", key: "lyrics", label: "Lyrics", default: false },
        { type: "integer", key: "cap", label: "Cap", default: 48000, min: 44100, max: 192000 },
      ],
    };
    expect(providerSettingsSchemaSchema.parse(schema).fields).toHaveLength(3);
    expect(
      providerSettingsSchemaSchema.safeParse({
        fields: [{ type: "text", key: "name", label: "Name", default: "" }],
      }).success,
    ).toBe(false);
    expect(providerManifestSchema.parse({ ...manifest, settings_schema: schema })).toBeDefined();
  });

  it("declares a secret file, with help, accepted extensions and a size cap", () => {
    const schema = {
      fields: [
        {
          type: "secret_file",
          key: "cookies",
          label: "Cookie file",
          help: "Exported from your browser.",
          accept: [".txt"],
          max_bytes: 4096,
        },
        {
          type: "boolean",
          key: "lyrics",
          label: "Lyrics",
          help: "Saved beside the file",
          default: false,
        },
      ],
    };
    expect(providerSettingsSchemaSchema.parse(schema).fields).toHaveLength(2);
    for (const bad of [
      { type: "secret_file", key: "Cookies", label: "x" },
      { type: "secret_file", key: "cookies", label: "x", accept: ["txt"] },
      { type: "secret_file", key: "cookies", label: "x", max_bytes: SECRET_FILE_MAX_BYTES + 1 },
      { type: "secret_file", key: "cookies", label: "x", default: "a" },
    ]) {
      expect(providerSettingsSchemaSchema.safeParse({ fields: [bad] }).success).toBe(false);
    }
  });

  it("reads the optional upgrade capability and the settings API shapes", () => {
    const withUpgrade = {
      ...manifest,
      capabilities: { ...manifest.capabilities, upgrade: true },
    };
    expect(providerManifestSchema.parse(withUpgrade).capabilities.upgrade).toBe(true);
    expect(providerManifestSchema.parse(manifest).capabilities.upgrade).toBeUndefined();
    const file = {
      present: true,
      filename: "c.txt",
      size_bytes: 3,
      updated_at: "2026-12-31T00:00:00Z",
    };
    expect(
      providerSettingsResponseSchema.parse({
        provider_id: "apple-music",
        friend_id: 1,
        schema: { fields: [] },
        values: { quality: "best" },
        files: { cookies: file },
      }).files.cookies.present,
    ).toBe(true);
    expect(providerSettingsPutBodySchema.safeParse({ friend_id: 0, values: {} }).success).toBe(
      false,
    );
    expect(providerSettingsPutBodySchema.parse({ friend_id: 2, values: { a: 1 } }).friend_id).toBe(
      2,
    );
    expect(providerSecretFileResponseSchema.parse({ file }).file.filename).toBe("c.txt");
  });

  it("parses a claimed job and leaves options opaque", () => {
    const parsed = providerJobSchema.parse(job);
    expect(parsed.options).toEqual({ quality: "lossless", anything: [1, 2] });
    expect(
      providerJobSchema.parse({ ...job, source: null, replace: { local_audio_url: "a.m4a" } }),
    ).toMatchObject({ source: null });
    expect(providerJobSchema.safeParse({ ...job, op: "offer" }).success).toBe(false);
    expect(providerJobSchema.safeParse({ ...job, lease_seconds: 0 }).success).toBe(false);
  });

  it("bounds progress", () => {
    expect(
      providerProgressSchema.parse({ progress: 40, stage: "download", log: ["x"] }),
    ).toBeTruthy();
    expect(providerProgressSchema.safeParse({ progress: 101 }).success).toBe(false);
    expect(providerProgressSchema.safeParse({ progress: -1 }).success).toBe(false);
  });

  describe("results", () => {
    const file = { path: "j1/42-A1.flac", format: "flac", bytes: 1000, sha256: "a".repeat(64) };

    it("parses a completed fetch, with a fallback and opaque details", () => {
      const parsed = fetchResultSchema.parse({
        status: "completed",
        files: [{ ...file, track_id: "42-A1", sample_rate: 44100, bit_depth: 16 }],
        source: { url: "https://music.apple.com/us/song/1", provider_ref: "1" },
        quality_fallback: { requested: "lossless", delivered: "aac", reason: "wrapper_signed_out" },
        details: { anything: true },
      });
      expect(parsed.files).toHaveLength(1);
    });

    it("needs an error on a failure", () => {
      expect(fetchResultSchema.safeParse({ status: "failed", files: [] }).success).toBe(false);
      expect(
        fetchResultSchema.parse({
          status: "failed",
          files: [],
          error: { code: "auth_required", message: "sign in", retryable: false },
        }).error?.code,
      ).toBe("auth_required");
      expect(
        fetchResultSchema.safeParse({
          status: "failed",
          files: [],
          error: { code: "exploded", message: "x", retryable: true },
        }).success,
      ).toBe(false);
    });

    it("rejects paths that could leave output.dir", () => {
      for (const bad of [
        "/etc/passwd",
        "../x.flac",
        "a/../../x",
        "a\\b.flac",
        "C:/x",
        "",
        "a//b",
      ]) {
        expect(isSafeRelativePath(bad), bad).toBe(false);
        expect(
          fetchResultSchema.safeParse({ status: "completed", files: [{ ...file, path: bad }] })
            .success,
        ).toBe(false);
      }
      expect(isSafeRelativePath("a\0b")).toBe(false);
      expect(isSafeRelativePath("album/01 Song.flac")).toBe(true);
    });

    it("rejects a malformed sha256 and a negative size", () => {
      expect(
        fetchResultSchema.safeParse({ status: "completed", files: [{ ...file, sha256: "zz" }] })
          .success,
      ).toBe(false);
      expect(
        fetchResultSchema.safeParse({ status: "completed", files: [{ ...file, bytes: -1 }] })
          .success,
      ).toBe(false);
    });

    it("parses a match result with bounded confidence", () => {
      const candidate = {
        track_id: "42-A1",
        url: "https://x.example/1",
        link_kind: "bandcamp",
        confidence: 0.9,
        quality: { lossless: true, format: "flac" },
      };
      expect(
        matchResultSchema.parse({ status: "completed", candidates: [candidate] }),
      ).toBeTruthy();
      expect(
        matchResultSchema.safeParse({
          status: "completed",
          candidates: [{ ...candidate, confidence: 2 }],
        }).success,
      ).toBe(false);
      expect(matchResultSchema.safeParse({ status: "failed", candidates: [] }).success).toBe(false);
    });

    it("accepts either result shape as a provider result", () => {
      expect(providerResultSchema.safeParse({ status: "completed", files: [] }).success).toBe(true);
      expect(providerResultSchema.safeParse({ status: "completed", candidates: [] }).success).toBe(
        true,
      );
      expect(providerResultSchema.safeParse({ status: "completed" }).success).toBe(false);
    });
  });

  it("generates JSON schema for every wire shape", () => {
    for (const name of [
      "ProviderManifest",
      "ProviderHeartbeat",
      "ProviderJob",
      "ProviderProgress",
      "FetchResult",
      "MatchResult",
      "ProviderStatus",
      "ProvidersListResponse",
      "ProviderHeartbeatResponse",
    ] as const) {
      expect(downloadProviderJsonSchemas[name], name).toBeDefined();
    }
  });
});

describe("registry status", () => {
  it("supports exactly the contracts this release speaks", () => {
    expect(isSupportedProviderContract(1)).toBe(true);
    expect(isSupportedProviderContract(0)).toBe(false);
    expect(isSupportedProviderContract(2)).toBe(false);
    expect(isSupportedProviderContract(1.5)).toBe(false);
    expect(PROVIDER_HEARTBEAT_STALE_SECONDS).toBe(90);
  });

  it("parses a status with and without a readable manifest", () => {
    const base = {
      id: "apple-music",
      name: "Apple Music",
      version: "1.0.0",
      kind: "fetch",
      contract: 1,
      enabled: true,
      state: "ok",
      routable: true,
      health: { state: "ok" },
      first_seen_at: "2026-12-24T00:00:00.000Z",
      last_heartbeat_at: "2026-12-24T00:00:00.000Z",
      heartbeat_age_seconds: 3,
      queue_depth: 0,
    };
    expect(providerStatusSchema.safeParse(base).success).toBe(true);
    expect(providerStatusSchema.safeParse({ ...base, state: "stale" }).success).toBe(false);
  });
});

describe("queue and lease constants (#1677)", () => {
  it("keeps the long-poll under the lease, and the lease renewable", () => {
    expect(PROVIDER_MAX_WAIT_SECONDS).toBeLessThan(PROVIDER_LEASE_SECONDS);
    expect(PROVIDER_LEASE_SECONDS).toBeLessThan(PROVIDER_HEARTBEAT_STALE_SECONDS + 1);
    expect(PROVIDER_MAX_ATTEMPTS).toBe(3);
  });

  it("parses what the progress and result routes answer", () => {
    expect(
      providerProgressResponseSchema.parse({ lease_expires_at: "2026-12-24T12:00:00.000Z" }),
    ).toBeTruthy();
    for (const outcome of ["completed", "failed", "requeued"]) {
      expect(providerResultResponseSchema.parse({ outcome })).toEqual({ outcome });
    }
    expect(providerResultResponseSchema.safeParse({ outcome: "lost" }).success).toBe(false);
    expect(downloadProviderJsonSchemas.ProviderResult).toBeTruthy();
  });
});

describe("import offers (#1679)", () => {
  const sha256 = "a".repeat(64);
  const file = {
    sha256,
    path: "rips/a.flac",
    size_bytes: 10,
    duration_seconds: null,
    format: "flac",
    tags: { title: "Song", discogs_release_id: "123" },
  };

  it("parses an offer of files and refuses an empty or oversized one", () => {
    expect(importOffersBodySchema.parse({ contract: 1, files: [file] }).files).toHaveLength(1);
    expect(importOffersBodySchema.safeParse({ contract: 1, files: [] }).success).toBe(false);
    const many = Array.from({ length: IMPORT_OFFERS_MAX_FILES + 1 }, () => file);
    expect(importOffersBodySchema.safeParse({ contract: 1, files: many }).success).toBe(false);
    expect(importOffersBodySchema.safeParse({ contract: 2, files: [file] }).success).toBe(false);
  });

  it("refuses unknown tags and a bad hash", () => {
    const tags = { ...file.tags, mood: "x" };
    expect(
      importOffersBodySchema.safeParse({ contract: 1, files: [{ ...file, tags }] }).success,
    ).toBe(false);
    expect(
      importOffersBodySchema.safeParse({ contract: 1, files: [{ ...file, sha256: "zz" }] }).success,
    ).toBe(false);
  });

  it("parses what the app answers", () => {
    expect(
      importOffersResponseSchema.parse({ offers: [{ sha256, status: "known" }] }),
    ).toBeTruthy();
    expect(
      importOffersResponseSchema.safeParse({ offers: [{ sha256, status: "lost" }] }).success,
    ).toBe(false);
    expect(
      importNextResponseSchema.parse({
        scan_requested: true,
        accepted: [{ offer_id: 1, sha256, path: "a.flac", output_dir: "offer-1" }],
      }),
    ).toBeTruthy();
    expect(importScanResponseSchema.parse({ requested: false })).toEqual({ requested: false });
  });

  it("parses the review list and the owner's decision", () => {
    const offer = {
      id: 1,
      provider: "watch-folder",
      status: "review",
      path: "a.flac",
      sha256,
      size_bytes: 1,
      duration_seconds: 1,
      format: "flac",
      tags: {},
      track_id: null,
      policy: "fill",
      reason: "no_match",
      candidates: [],
      error: null,
      created_at: "2026-12-25T00:00:00.000Z",
    };
    expect(importOfferSchema.parse(offer)).toEqual(offer);
    expect(
      importOffersListSchema.parse({
        results: [offer],
        counts: { review: 1 },
        provider_registered: true,
      }),
    ).toBeTruthy();
    expect(importResolveBodySchema.parse({ action: "skip" })).toEqual({ action: "skip" });
    expect(
      importResolveBodySchema.parse({ action: "attach", track_id: "t", policy: "replace" }),
    ).toBeTruthy();
    expect(importResolveBodySchema.safeParse({ action: "attach", track_id: "t" }).success).toBe(
      false,
    );
    expect(downloadProviderJsonSchemas.ImportOffersBody).toBeTruthy();
  });
});
