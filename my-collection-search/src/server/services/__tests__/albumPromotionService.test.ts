import { beforeEach, describe, expect, it, vi } from "vitest";

const syncIdentityEmbeddings = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbPool: { name: "pool" },
  dbQuery: vi.fn(),
  withDbTransaction: vi.fn(),
}));
vi.mock("@/server/services/trackEmbeddingSyncService", () => ({ syncIdentityEmbeddings }));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findIdByUsername: vi.fn(async () => 6) },
}));

import {
  AlbumPromotionService,
  albumPromotionService,
  buildMapping,
  toPromotion,
} from "../albumPromotionService";
import type { AlbumPromotionRow } from "@/server/repositories/albumPromotionRepository";

const album = (release_id: string, ownership: "owned" | "wanted" | "passed" | null) => ({
  release_id,
  title: "LP",
  artist: "Band",
  year: "1990",
  label: null,
  country: null,
  format: null,
  cover_url: null,
  ownership,
});

const row = (over: Partial<AlbumPromotionRow> = {}): AlbumPromotionRow => ({
  id: 1,
  friend_id: 6,
  master_id: "77",
  status: "pending",
  created_at: "2026-12-01T00:00:00Z",
  decided_at: null,
  wanted_release_id: "W",
  owned_release_id: "O",
  result: null,
  wanted_album: null,
  wanted: album("W", "wanted"),
  owned: album("O", "owned"),
  ...over,
});

const track = (track_id: string, position: string, title: string, has_audio = false) => ({
  track_id,
  position,
  title,
  has_audio,
});
const wantedTracks = [track("W-A1", "A1", "One", true), track("W-A2", "A2", "Two")];
const ownedTracks = [track("O-A1", "A1", "One"), track("O-A2", "A2", "Two")];

function setup() {
  const repo = {
    detectPending: vi.fn(async () => 2),
    list: vi.fn(async () => [row()]),
    get: vi.fn(async (): Promise<AlbumPromotionRow | null> => row()),
    lock: vi.fn(async (): Promise<string | null> => "pending"),
    listTracks: vi.fn(async (_f: number, releaseId: string) =>
      releaseId === "W" ? wantedTracks : ownedTracks,
    ),
    keep: vi.fn(async () => true),
    markPromoted: vi.fn(async () => {}),
    movePromotion: vi.fn(async () => ({ wanted_album: "removed", pairs: 2, moved: {} })),
  };
  const client = { query: vi.fn() };
  const deps = {
    repo,
    transaction: vi.fn(async (fn: (c: unknown) => unknown) => fn(client)),
    findFriendId: vi.fn(async (u: string) => (u === "saegey" ? 6 : null)),
    queueEmbeddings: vi.fn(async () => {}),
  };
  return { repo, deps, client, service: new AlbumPromotionService(deps as never) };
}

beforeEach(() => vi.clearAllMocks());

describe("toPromotion", () => {
  it("shapes a row, numbers the master and fills missing album fields", () => {
    const p = toPromotion(
      row({ wanted: { ...album("W", "wanted"), title: null, artist: null } as never }),
    );
    expect(p).toMatchObject({ id: 1, master_id: 77, created_at: "2026-12-01T00:00:00.000Z" });
    expect(p.decided_at).toBeNull();
    expect(p.wanted).toMatchObject({ title: "", artist: "", year: "1990", ownership: "wanted" });
  });

  it("shows a removed wanted album from its snapshot, with no ownership", () => {
    const p = toPromotion(
      row({
        status: "promoted",
        decided_at: new Date("2026-12-02T00:00:00Z"),
        wanted: { ...album("W", null), title: null } as never,
        wanted_album: album("W", "wanted"),
      }),
    );
    expect(p.wanted).toMatchObject({ title: "LP", ownership: null });
    expect(p.decided_at).toBe("2026-12-02T00:00:00.000Z");
  });

  it("keeps the live album when gone with no snapshot", () => {
    const sparse = { release_id: "W", ownership: null } as never;
    expect(toPromotion(row({ wanted: sparse })).wanted).toEqual({
      release_id: "W",
      title: "",
      artist: "",
      year: null,
      label: null,
      country: null,
      format: null,
      cover_url: null,
      ownership: null,
    });
  });
});

describe("buildMapping", () => {
  it("maps with audio and defaults to no fixes", () => {
    expect(buildMapping(wantedTracks, ownedTracks).pairs.map((p) => p.audio)).toEqual([
      "moves",
      "none",
    ]);
  });
});

describe("AlbumPromotionService", () => {
  it("detects after an import for a known library only", async () => {
    const { service, repo } = setup();
    expect(await service.detectAfterImport("saegey")).toBe(2);
    expect(repo.detectPending).toHaveBeenCalledWith({ name: "pool" }, 6);
    expect(await service.detectAfterImport("nobody")).toBe(0);
    expect(repo.detectPending).toHaveBeenCalledTimes(1);
  });

  it("lists with the filter renamed", async () => {
    const { service, repo } = setup();
    const list = await service.list({ friend_id: 6, release_id: "W", status: "pending" });
    expect(list).toHaveLength(1);
    expect(repo.list).toHaveBeenCalledWith({ friendId: 6, releaseId: "W", status: "pending" });
  });

  it("gets a detail with the mapping only while pending", async () => {
    const { service, repo } = setup();
    const detail = await service.get(1);
    expect(detail?.mapping?.pairs).toHaveLength(2);
    expect(detail?.wanted_tracks).toBe(wantedTracks);
    repo.get.mockResolvedValueOnce(row({ status: "kept" }));
    expect((await service.get(1))?.mapping).toBeNull();
    repo.get.mockResolvedValueOnce(null);
    expect(await service.get(9)).toBeNull();
  });

  describe("promote", () => {
    it("moves in one transaction, records it and queues the owned tracks' embeddings", async () => {
      const { service, repo, deps, client } = setup();
      repo.get
        .mockResolvedValueOnce(row())
        .mockResolvedValueOnce(row({ status: "promoted", wanted_album: album("W", "wanted") }));
      const outcome = await service.promote(1, {
        pairs: [{ from: "W-A2", to: null }],
        dry_run: false,
      });
      expect(outcome.kind).toBe("ok");
      if (outcome.kind !== "ok") return;
      expect(outcome.response.already_promoted).toBe(false);
      expect(outcome.response.promotion.status).toBe("promoted");
      expect(repo.lock).toHaveBeenCalledWith(client, 1);
      expect(repo.movePromotion).toHaveBeenCalledWith(client, {
        friendId: 6,
        wantedReleaseId: "W",
        ownedReleaseId: "O",
        pairs: [{ from: "W-A1", to: "O-A1" }],
      });
      expect(repo.markPromoted).toHaveBeenCalledWith(
        client,
        1,
        [{ from: "W-A1", to: "O-A1" }],
        { wanted_album: "removed", pairs: 2, moved: {} },
        album("W", "wanted"),
      );
      expect(deps.queueEmbeddings).toHaveBeenCalledWith([{ track_id: "O-A1", friend_id: 6 }]);
    });

    it("still succeeds when the embeddings can't be queued", async () => {
      const { service, deps } = setup();
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      deps.queueEmbeddings.mockRejectedValueOnce(new Error("redis"));
      expect((await service.promote(1, { pairs: [], dry_run: false })).kind).toBe("ok");
      expect(error).toHaveBeenCalled();
    });

    it("a dry run returns the mapping and moves nothing", async () => {
      const { service, repo, deps } = setup();
      const outcome = await service.promote(1, { pairs: [], dry_run: true });
      expect(outcome).toMatchObject({ kind: "ok", response: { result: null } });
      expect(repo.movePromotion).not.toHaveBeenCalled();
      expect(deps.queueEmbeddings).not.toHaveBeenCalled();
    });

    it("again: the stored result, nothing moved", async () => {
      const { service, repo, deps } = setup();
      const result = { wanted_album: "passed" as const, pairs: 2, moved: {} };
      repo.lock.mockResolvedValueOnce("promoted");
      repo.get.mockResolvedValueOnce(row({ status: "promoted", result }));
      const outcome = await service.promote(1, { pairs: [], dry_run: false });
      expect(outcome).toMatchObject({
        kind: "ok",
        response: { result, mapping: null, already_promoted: true },
      });
      expect(repo.movePromotion).not.toHaveBeenCalled();
      expect(deps.queueEmbeddings).not.toHaveBeenCalled();
    });

    it("refuses a missing, kept or stale promotion", async () => {
      const { service, repo } = setup();
      repo.lock.mockResolvedValueOnce(null);
      expect(await service.promote(1, { pairs: [], dry_run: false })).toEqual({
        kind: "not_found",
      });
      repo.lock.mockResolvedValueOnce("kept");
      expect(await service.promote(1, { pairs: [], dry_run: false })).toEqual({ kind: "kept" });
      repo.get.mockResolvedValueOnce(row({ wanted: album("W", "passed") }));
      expect(await service.promote(1, { pairs: [], dry_run: false })).toEqual({ kind: "stale" });
      repo.get.mockResolvedValueOnce(row({ owned: album("O", "wanted") }));
      expect(await service.promote(1, { pairs: [], dry_run: false })).toEqual({ kind: "stale" });
      expect(repo.movePromotion).not.toHaveBeenCalled();
    });

    it("reports bad fixes and rethrows anything else", async () => {
      const { service, repo } = setup();
      const outcome = await service.promote(1, {
        pairs: [{ from: "x", to: null }],
        dry_run: false,
      });
      expect(outcome.kind).toBe("invalid_pairs");
      repo.listTracks.mockResolvedValueOnce([null as never]).mockResolvedValueOnce([]);
      await expect(service.promote(1, { pairs: [], dry_run: false })).rejects.toThrow(TypeError);
    });
  });

  describe("keep", () => {
    it("keeps a pending promotion, and repeating it is fine", async () => {
      const { service, repo } = setup();
      repo.get.mockResolvedValue(row({ status: "kept" }));
      expect(await service.keep(1)).toMatchObject({ kind: "ok", promotion: { status: "kept" } });
      repo.keep.mockResolvedValueOnce(false);
      expect((await service.keep(1)).kind).toBe("ok");
    });

    it("refuses a promoted or missing one", async () => {
      const { service, repo } = setup();
      repo.keep.mockResolvedValue(false);
      repo.get.mockResolvedValueOnce(row({ status: "promoted" }));
      expect(await service.keep(1)).toEqual({ kind: "promoted" });
      repo.get.mockResolvedValueOnce(null);
      expect(await service.keep(1)).toEqual({ kind: "not_found" });
    });
  });
});

describe("the default service", () => {
  it("finds the library by username and re-embeds through the sync service", async () => {
    const deps = (
      albumPromotionService as unknown as {
        deps: {
          findFriendId: (u: string) => Promise<number | null>;
          queueEmbeddings: (t: Array<{ track_id: string; friend_id: number }>) => Promise<unknown>;
        };
      }
    ).deps;
    expect(await deps.findFriendId("saegey")).toBe(6);
    syncIdentityEmbeddings.mockResolvedValueOnce("queued");
    expect(await deps.queueEmbeddings([{ track_id: "t", friend_id: 6 }])).toBe("queued");
    expect(syncIdentityEmbeddings).toHaveBeenCalledWith([{ track_id: "t", friend_id: 6 }]);
  });
});
