import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  owner: vi.fn(),
  friendId: vi.fn(),
  providerGet: vi.fn(),
  providerList: vi.fn(),
  match: vi.fn(),
  insertIfNew: vi.fn(),
  get: vi.fn(),
  listAccepted: vi.fn(),
  list: vi.fn(),
  counts: vi.fn(),
  transition: vi.fn(),
  findTrack: vi.fn(),
  attach: vi.fn(),
  getdel: vi.fn(),
  set: vi.fn(),
  removeIncomingDir: vi.fn(),
  incoming: "",
}));
vi.mock("@/server/auth/currentUser", () => ({ getHouseholdOwner: m.owner }));
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => ({ getdel: m.getdel, set: m.set }) }));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findIdByUsername: m.friendId },
}));
vi.mock("@/server/repositories/downloadProviderRepository", () => ({
  downloadProviderRepository: { get: m.providerGet, list: m.providerList },
}));
vi.mock("@/server/repositories/importOfferRepository", () => ({
  importOfferRepository: {
    insertIfNew: m.insertIfNew,
    get: m.get,
    listAccepted: m.listAccepted,
    list: m.list,
    counts: m.counts,
    transition: m.transition,
    findTrack: m.findTrack,
  },
}));
vi.mock("@/server/services/importMatchService", () => ({ importMatchService: { match: m.match } }));
vi.mock("@/server/services/audioAttachService", () => ({
  audioAttachService: { attach: m.attach },
}));
vi.mock("@/server/services/providerJobService", () => ({
  incomingRoot: () => m.incoming,
  removeIncomingDir: m.removeIncomingDir,
}));

import { importOfferService, offerOutputDir } from "../importOfferService";

const SHA = "a".repeat(64);
const body = {
  contract: 1,
  files: [
    { sha256: SHA, path: "a.flac", size_bytes: 5, duration_seconds: 10, format: "flac", tags: {} },
  ],
};
const row = (over: Record<string, unknown> = {}) => ({
  id: 7,
  provider: "watch-folder",
  friend_id: 1,
  sha256: SHA,
  file_path: "a.flac",
  size_bytes: "5",
  duration_seconds: 10,
  format: "flac",
  tags: { title: "x" },
  status: "accepted",
  match_method: "isrc",
  reason: null,
  track_id: "100-1",
  policy: "fill",
  candidates: [],
  error: null,
  created_at: new Date("2026-12-25T00:00:00Z"),
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  m.providerGet.mockResolvedValue({ id: "watch-folder", kind: "import" });
  m.owner.mockResolvedValue({ discogs_username: "me" });
  m.friendId.mockResolvedValue(1);
  m.match.mockResolvedValue({
    status: "accepted",
    method: "isrc",
    track_id: "100-1",
    reason: null,
    candidates: [],
  });
  m.insertIfNew.mockResolvedValue(row());
  m.transition.mockResolvedValue(true);
});

describe("offer", () => {
  it("records the decision for each file", async () => {
    const out = await importOfferService.offer("watch-folder", body);
    expect(out).toEqual({ ok: true, value: { offers: [{ sha256: SHA, status: "accepted" }] } });
    expect(m.insertIfNew).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "watch-folder",
        friend_id: 1,
        status: "accepted",
        track_id: "100-1",
      }),
    );
  });

  it("answers known for a file offered before", async () => {
    m.insertIfNew.mockResolvedValue(null);
    const out = await importOfferService.offer("watch-folder", body);
    expect(out).toMatchObject({ ok: true, value: { offers: [{ status: "known" }] } });
  });

  it("refuses a provider that is not an import provider", async () => {
    m.providerGet.mockResolvedValue({ id: "yt-dlp", kind: "fetch" });
    expect(await importOfferService.offer("yt-dlp", body)).toMatchObject({
      ok: false,
      status: 404,
    });
    m.providerGet.mockResolvedValue(null);
    expect(await importOfferService.offer("nope", body)).toMatchObject({ ok: false, status: 404 });
  });

  it("refuses a bad body, with the first problem named", async () => {
    const out = await importOfferService.offer("watch-folder", { contract: 1, files: [] });
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect((out as { error: string }).error).toContain("files");
    expect(await importOfferService.offer("watch-folder", {})).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("needs a library to import into", async () => {
    m.owner.mockResolvedValue(null);
    expect(await importOfferService.offer("watch-folder", body)).toMatchObject({
      ok: false,
      status: 409,
    });
    m.owner.mockResolvedValue({ discogs_username: "me" });
    m.friendId.mockResolvedValue(null);
    expect(await importOfferService.offer("watch-folder", body)).toMatchObject({
      ok: false,
      status: 409,
    });
  });
});

describe("next", () => {
  it("hands out accepted offers and the scan request once", async () => {
    m.getdel.mockResolvedValue("1");
    m.listAccepted.mockResolvedValue([row()]);
    const out = await importOfferService.next("watch-folder");
    expect(out).toEqual({
      ok: true,
      value: {
        scan_requested: true,
        accepted: [{ offer_id: 7, sha256: SHA, path: "a.flac", output_dir: offerOutputDir(7) }],
      },
    });
    m.getdel.mockResolvedValue(null);
    expect(await importOfferService.next("watch-folder")).toMatchObject({
      value: { scan_requested: false },
    });
  });

  it("404s for an unknown provider", async () => {
    m.providerGet.mockResolvedValue(null);
    expect(await importOfferService.next("x-y")).toMatchObject({ ok: false, status: 404 });
  });
});

describe("result", () => {
  let dir: string;
  const completed = { status: "completed", files: [{ path: "a.flac", format: "flac", bytes: 5 }] };

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "import-offers-"));
    m.incoming = dir;
    m.get.mockResolvedValue(row());
    m.attach.mockResolvedValue({ status: "attached" });
    await fs.mkdir(path.join(dir, offerOutputDir(7)), { recursive: true });
    await fs.writeFile(path.join(dir, offerOutputDir(7), "a.flac"), "audio");
    await fs.symlink("/etc/hosts", path.join(dir, offerOutputDir(7), "link.flac"));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("attaches the copied file under the offer's policy and finishes the offer", async () => {
    m.get.mockResolvedValue(row({ policy: "replace" }));
    const out = await importOfferService.result("watch-folder", 7, completed);
    expect(out).toEqual({ ok: true, value: { outcome: "completed" } });
    expect(m.attach).toHaveBeenCalledWith(
      expect.objectContaining({
        friend_id: 1,
        track_id: "100-1",
        file: path.join(dir, "offer-7", "a.flac"),
        policy: "replace",
        provider: "watch-folder",
        source: "unknown",
      }),
    );
    expect(m.transition).toHaveBeenCalledWith(7, ["accepted"], "attached", { error: null });
    expect(m.removeIncomingDir).toHaveBeenCalledWith("watch-folder", "offer-7");
  });

  it("a track that got audio meanwhile is skipped, not failed", async () => {
    m.attach.mockResolvedValue({ status: "skipped", reason: "has_audio" });
    await importOfferService.result("watch-folder", 7, completed);
    expect(m.transition).toHaveBeenCalledWith(7, ["accepted"], "skipped", {
      error: "The track already has audio",
    });
  });

  it("a rejected file fails the offer with the reason", async () => {
    m.attach.mockResolvedValue({
      status: "rejected",
      code: "not_readable",
      message: "File is not readable audio",
    });
    const out = await importOfferService.result("watch-folder", 7, completed);
    expect(out).toEqual({ ok: true, value: { outcome: "failed" } });
    expect(m.transition).toHaveBeenCalledWith(7, ["accepted"], "failed", {
      error: "File is not readable audio",
    });
  });

  it("a failed provider result fails the offer", async () => {
    const failed = {
      status: "failed",
      files: [],
      error: { code: "not_found", message: "gone", retryable: false },
    };
    await importOfferService.result("watch-folder", 7, failed);
    expect(m.transition).toHaveBeenCalledWith(7, ["accepted"], "failed", { error: "gone" });
    expect(m.attach).not.toHaveBeenCalled();
  });

  it.each([
    ["no file", { status: "completed", files: [] }],
    ["a symlink", { status: "completed", files: [{ path: "link.flac", format: "f", bytes: 1 }] }],
    [
      "a missing file",
      { status: "completed", files: [{ path: "nope.flac", format: "f", bytes: 1 }] },
    ],
  ])("fails the offer for %s", async (_name, result) => {
    const out = await importOfferService.result("watch-folder", 7, result);
    expect(out).toEqual({ ok: true, value: { outcome: "failed" } });
    expect(m.attach).not.toHaveBeenCalled();
  });

  it("a path leading out of the directory is refused by the contract", async () => {
    const out = await importOfferService.result("watch-folder", 7, {
      status: "completed",
      files: [{ path: "../x", format: "f", bytes: 1 }],
    });
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect(m.attach).not.toHaveBeenCalled();
  });

  it("fails an accepted offer that has no track", async () => {
    m.get.mockResolvedValue(row({ track_id: null }));
    await importOfferService.result("watch-folder", 7, completed);
    expect(m.attach).not.toHaveBeenCalled();
  });

  it("refuses a second result for the same offer", async () => {
    m.transition.mockResolvedValue(false);
    expect(await importOfferService.result("watch-folder", 7, completed)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(m.removeIncomingDir).not.toHaveBeenCalled();
  });

  it("404s for another provider's offer, and 400s a bad result", async () => {
    m.get.mockResolvedValue(row({ provider: "other" }));
    expect(await importOfferService.result("watch-folder", 7, completed)).toMatchObject({
      ok: false,
      status: 404,
    });
    m.get.mockResolvedValue(null);
    expect(await importOfferService.result("watch-folder", 7, completed)).toMatchObject({
      ok: false,
      status: 404,
    });
    m.get.mockResolvedValue(row());
    expect(
      await importOfferService.result("watch-folder", 7, { status: "failed", files: [] }),
    ).toMatchObject({
      ok: false,
      status: 400,
    });
  });
});

describe("review", () => {
  it("lists the offers with counts and whether a provider is registered", async () => {
    m.list.mockResolvedValue([row({ status: "review" })]);
    m.counts.mockResolvedValue({ review: 1 });
    m.providerList.mockResolvedValue([{ id: "watch-folder", kind: "import" }]);
    const out = await importOfferService.list();
    expect(out).toMatchObject({ counts: { review: 1 }, provider_registered: true });
    expect(out.results[0]).toMatchObject({
      id: 7,
      size_bytes: 5,
      created_at: "2026-12-25T00:00:00.000Z",
    });
    m.providerList.mockResolvedValue([{ id: "yt-dlp", kind: "fetch" }]);
    expect((await importOfferService.list()).provider_registered).toBe(false);
  });

  it("attaches to a chosen track: back to accepted, manual, with the policy", async () => {
    m.get.mockResolvedValue(row({ status: "review" }));
    m.findTrack.mockResolvedValue({ track_id: "100-2" });
    const out = await importOfferService.resolve(7, {
      action: "attach",
      track_id: "100-2",
      policy: "replace",
    });
    expect(out.ok).toBe(true);
    expect(m.transition).toHaveBeenCalledWith(7, ["review", "failed"], "accepted", {
      track_id: "100-2",
      policy: "replace",
      match_method: "manual",
    });
  });

  it("skips", async () => {
    m.get.mockResolvedValue(row({ status: "review" }));
    expect((await importOfferService.resolve(7, { action: "skip" })).ok).toBe(true);
    expect(m.transition).toHaveBeenCalledWith(7, ["review", "failed"], "skipped", {});
  });

  it("refuses what is already settled, unknown offers, unknown tracks and bad bodies", async () => {
    m.get.mockResolvedValue(row());
    m.transition.mockResolvedValue(false);
    expect(await importOfferService.resolve(7, { action: "skip" })).toMatchObject({
      ok: false,
      status: 409,
    });
    m.findTrack.mockResolvedValue({ track_id: "t" });
    expect(
      await importOfferService.resolve(7, { action: "attach", track_id: "t", policy: "fill" }),
    ).toMatchObject({
      ok: false,
      status: 409,
    });
    m.findTrack.mockResolvedValue(null);
    expect(
      await importOfferService.resolve(7, { action: "attach", track_id: "t", policy: "fill" }),
    ).toMatchObject({
      ok: false,
      status: 404,
    });
    m.get.mockResolvedValue(null);
    expect(await importOfferService.resolve(7, { action: "skip" })).toMatchObject({
      ok: false,
      status: 404,
    });
    expect(await importOfferService.resolve(7, { action: "nope" })).toMatchObject({
      ok: false,
      status: 400,
    });
  });
});

describe("requestScan", () => {
  it("flags every import provider and says whether there was one", async () => {
    m.providerList.mockResolvedValue([
      { id: "watch-folder", kind: "import" },
      { id: "yt-dlp", kind: "fetch" },
    ]);
    expect(await importOfferService.requestScan()).toBe(true);
    expect(m.set).toHaveBeenCalledTimes(1);
    expect(m.set).toHaveBeenCalledWith("import_scan_requested:watch-folder", "1", "EX", 3600);
    m.providerList.mockResolvedValue([]);
    expect(await importOfferService.requestScan()).toBe(false);
  });
});
