import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadProviderRow } from "@/server/repositories/downloadProviderRepository";

const repo = vi.hoisted(() => ({ upsertHeartbeat: vi.fn(), list: vi.fn(), get: vi.fn() }));
const llen = vi.hoisted(() => vi.fn());
vi.mock("@/server/repositories/downloadProviderRepository", () => ({
  downloadProviderRepository: repo,
}));
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => ({ llen }) }));

import {
  providerQueueKey,
  providerRegistryService,
  toProviderStatus,
} from "../providerRegistryService";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const manifest = {
  contract: 1,
  id: "apple-music",
  name: "Apple Music",
  version: "1.0.0",
  kind: "fetch",
  accepts: [{ link_kind: "apple_music" }],
  scopes: ["track", "album"],
  capabilities: {
    match: false,
    lossless: true,
    formats: ["flac"],
    needs_credentials: true,
    max_concurrency: 1,
  },
};
const heartbeat = { ...manifest, health: { state: "ok" } };

function row(overrides: Partial<DownloadProviderRow> = {}): DownloadProviderRow {
  return {
    id: "apple-music",
    name: "Apple Music",
    version: "1.0.0",
    kind: "fetch",
    contract: 1,
    enabled: true,
    manifest,
    health: { state: "ok" },
    first_seen_at: new Date(NOW - 3600_000),
    last_heartbeat_at: new Date(NOW - 10_000),
    ...overrides,
  };
}

beforeEach(() => vi.resetAllMocks());

describe("toProviderStatus", () => {
  it("is ok and routable with a fresh heartbeat", () => {
    const status = toProviderStatus(row(), NOW, 4);
    expect(status).toMatchObject({
      state: "ok",
      routable: true,
      heartbeat_age_seconds: 10,
      queue_depth: 4,
      accepts: [{ link_kind: "apple_music" }],
    });
    expect(status.detail).toBeUndefined();
  });

  it("carries the manifest's settings schema and upgrade capability for the Settings form", () => {
    const schema = { fields: [{ type: "boolean", key: "cover", label: "Cover", default: false }] };
    const status = toProviderStatus(
      row({
        manifest: {
          ...manifest,
          capabilities: { ...manifest.capabilities, upgrade: true },
          settings_schema: schema,
        },
      }),
      NOW,
      0,
    );
    expect(status.settings_schema).toEqual(schema);
    expect(status.capabilities?.upgrade).toBe(true);
    expect(toProviderStatus(row(), NOW, 0).settings_schema).toBeUndefined();
  });

  it("shows a stale heartbeat as down, not routable, past 90 s", () => {
    const edge = toProviderStatus(row({ last_heartbeat_at: new Date(NOW - 90_000) }), NOW, 0);
    expect(edge.state).toBe("ok");
    const stale = toProviderStatus(row({ last_heartbeat_at: new Date(NOW - 91_000) }), NOW, 0);
    expect(stale).toMatchObject({
      state: "down",
      routable: false,
      detail: "No heartbeat for 91 s",
    });
  });

  it("lists an incompatible contract and never routes it", () => {
    const status = toProviderStatus(
      row({ contract: 2, manifest: { contract: 2, weird: 1 } }),
      NOW,
      0,
    );
    expect(status).toMatchObject({ state: "incompatible", routable: false });
    expect(status.detail).toContain("contract 2");
    expect(status.capabilities).toBeUndefined();
  });

  it("does not route a provider that reports down, or one that is disabled", () => {
    const down = toProviderStatus(row({ health: { state: "down", detail: "no wrapper" } }), NOW, 0);
    expect(down).toMatchObject({ state: "down", routable: false, detail: "no wrapper" });
    const degraded = toProviderStatus(row({ health: { state: "degraded" } }), NOW, 0);
    expect(degraded).toMatchObject({ state: "degraded", routable: true });
    expect(toProviderStatus(row({ enabled: false }), NOW, 0).routable).toBe(false);
  });

  it("treats unreadable health and an unreadable manifest as down and bare", () => {
    const status = toProviderStatus(row({ health: { nope: 1 }, manifest: {} }), NOW, 0);
    expect(status).toMatchObject({ state: "down", routable: false });
    expect(status.accepts).toBeUndefined();
  });

  it("never reports a negative age for a heartbeat from the future", () => {
    expect(
      toProviderStatus(row({ last_heartbeat_at: new Date(NOW + 5_000) }), NOW, 0)
        .heartbeat_age_seconds,
    ).toBe(0);
  });
});

describe("providerRegistryService.heartbeat", () => {
  beforeEach(() => repo.upsertHeartbeat.mockResolvedValue(row()));

  it("stores a valid v1 heartbeat and answers routable", async () => {
    const outcome = await providerRegistryService.heartbeat("apple-music", heartbeat, NOW);
    expect(outcome).toEqual({
      ok: true,
      response: {
        id: "apple-music",
        state: "ok",
        routable: true,
        contract_supported: true,
        supported_contract: 1,
      },
    });
    expect(repo.upsertHeartbeat).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "apple-music",
        contract: 1,
        health: { state: "ok" },
        manifest,
      }),
    );
    expect(providerQueueKey("apple-music")).toBe("download_queue:apple-music");
  });

  it("rejects what is not a heartbeat, or names another provider", async () => {
    expect(await providerRegistryService.heartbeat("apple-music", { hi: 1 })).toMatchObject({
      ok: false,
      status: 400,
    });
    expect(await providerRegistryService.heartbeat("yt-dlp", heartbeat)).toEqual({
      ok: false,
      status: 400,
      error: "The body id does not match the URL",
    });
    expect(repo.upsertHeartbeat).not.toHaveBeenCalled();
  });

  it("rejects a v1 heartbeat that breaks the contract, naming the field", async () => {
    const outcome = await providerRegistryService.heartbeat("apple-music", {
      ...heartbeat,
      capabilities: { ...manifest.capabilities, max_concurrency: 0 },
    });
    expect(outcome).toMatchObject({ ok: false, status: 400 });
    expect((outcome as { error: string }).error).toContain("capabilities.max_concurrency");
    const noPath = await providerRegistryService.heartbeat("apple-music", {
      ...heartbeat,
      health: { state: "ok" },
      extra: true,
    });
    expect((noPath as { error: string }).error).toContain("Invalid heartbeat");
  });

  it("stores a future contract as it came and says it is incompatible", async () => {
    repo.upsertHeartbeat.mockResolvedValue(
      row({ contract: 2, manifest: { contract: 2 }, health: { state: "ok" } }),
    );
    const body = {
      contract: 2,
      id: "apple-music",
      name: "A",
      version: "9",
      kind: "fetch",
      novel: 1,
      health: { state: "ok" },
    };
    const outcome = await providerRegistryService.heartbeat("apple-music", body, NOW);
    expect(outcome).toMatchObject({
      ok: true,
      response: { state: "incompatible", routable: false, contract_supported: false },
    });
    expect(repo.upsertHeartbeat.mock.calls[0][0].manifest).toEqual({
      contract: 2,
      id: "apple-music",
      name: "A",
      version: "9",
      kind: "fetch",
      novel: 1,
    });
  });

  it("stores an unreadable health as down for a future contract", async () => {
    repo.upsertHeartbeat.mockResolvedValue(row({ contract: 3 }));
    await providerRegistryService.heartbeat(
      "apple-music",
      { contract: 3, id: "apple-music", name: "A", version: "1", kind: "fetch" },
      NOW,
    );
    expect(repo.upsertHeartbeat.mock.calls[0][0].health.state).toBe("down");
  });
});

describe("providerRegistryService.list", () => {
  it("adds each queue depth, and survives a Redis failure", async () => {
    repo.list.mockResolvedValue([row(), row({ id: "yt-dlp" })]);
    llen.mockResolvedValueOnce(3).mockRejectedValueOnce(new Error("redis down"));
    const providers = await providerRegistryService.list(NOW);
    expect(providers.map((p) => p.queue_depth)).toEqual([3, 0]);
    expect(llen).toHaveBeenCalledWith("download_queue:apple-music");
  });

  it("defaults the clock to now", async () => {
    repo.list.mockResolvedValue([row({ last_heartbeat_at: new Date() })]);
    llen.mockResolvedValue(0);
    expect((await providerRegistryService.list())[0].state).toBe("ok");
  });
});
