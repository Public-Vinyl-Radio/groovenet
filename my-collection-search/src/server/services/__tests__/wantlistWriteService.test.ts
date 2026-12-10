import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  ensureIdByUsername: vi.fn(async () => 6),
  ownership: {
    getOwnership: vi.fn(),
    markWanted: vi.fn(async () => true),
    markPassed: vi.fn(async () => true),
  },
  putWant: vi.fn(),
  deleteWant: vi.fn(),
  getReleaseDetails: vi.fn(),
  hasDiscogsToken: vi.fn(() => true),
  manifest: {
    createExportsDir: vi.fn(),
    getWantlistManifestPath: vi.fn(() => "/x/wantlist.json"),
    getWantlistManifestReleaseIds: vi.fn((): string[] => ["1"]),
    hasDownloadedRelease: vi.fn(() => false),
    getReleaseWritePath: vi.fn(() => "/x/release_9.json"),
    saveManifest: vi.fn(),
  },
  ingest: vi.fn(),
  writeFileSync: vi.fn(),
  logExplorationSafely: vi.fn(async () => true),
}));
vi.mock("@/server/services/explorationService", () => ({
  logExplorationSafely: mocks.logExplorationSafely,
}));
vi.mock("fs", () => ({ default: { writeFileSync: mocks.writeFileSync } }));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { ensureIdByUsername: mocks.ensureIdByUsername },
}));
vi.mock("@/server/repositories/albumOwnershipRepository", () => ({
  albumOwnershipRepository: mocks.ownership,
}));
vi.mock("@/server/services/discogsApiClient", () => ({
  putWant: mocks.putWant,
  deleteWant: mocks.deleteWant,
  getReleaseDetails: mocks.getReleaseDetails,
  hasDiscogsToken: mocks.hasDiscogsToken,
}));
vi.mock("@/server/services/discogsManifestService", () => mocks.manifest);
vi.mock("@/server/services/discogsImportRunner", () => ({ RELEASE_DELAY_MS: 1200 }));
vi.mock("@/server/services/discogsReleaseIngest", () => ({ ingestReleaseBatch: mocks.ingest }));

import {
  addToWantlist,
  notesWithTopic,
  importWantedRelease,
  rememberWant,
  removeFromWantlist,
  type WantlistWriteDeps,
} from "../wantlistWriteService";

const getOwnership = mocks.ownership.getOwnership;

function makeDeps(overrides: Partial<WantlistWriteDeps> = {}): WantlistWriteDeps {
  return {
    accountUsername: () => "dj",
    ensureFriendId: async () => 6,
    ownership: mocks.ownership,
    putWant: mocks.putWant,
    deleteWant: mocks.deleteWant,
    importRelease: vi.fn(async () => ({ trackFailures: 0 })),
    rememberWant: vi.fn(),
    logExploration: vi.fn(async () => true),
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.ensureIdByUsername.mockResolvedValue(6);
  mocks.ownership.markWanted.mockResolvedValue(true);
  mocks.ownership.markPassed.mockResolvedValue(true);
  mocks.hasDiscogsToken.mockReturnValue(true);
  mocks.manifest.getWantlistManifestPath.mockReturnValue("/x/wantlist.json");
  mocks.manifest.getWantlistManifestReleaseIds.mockReturnValue(["1"]);
  mocks.manifest.hasDownloadedRelease.mockReturnValue(false);
  mocks.manifest.getReleaseWritePath.mockReturnValue("/x/release_9.json");
  mocks.putWant.mockResolvedValue({ date_added: "2026-12-06T10:00:00-08:00" });
});

describe("addToWantlist() (#1416)", () => {
  it("puts a new release on Discogs, ingests it and makes it wanted", async () => {
    const deps = makeDeps();
    getOwnership.mockResolvedValueOnce(null).mockResolvedValueOnce("wanted");
    const result = await addToWantlist("9", { notes: "first press" }, deps);
    expect(result).toEqual({
      kind: "ok",
      response: { release_id: "9", outcome: "added", ownership: "wanted", error: null },
    });
    expect(mocks.putWant).toHaveBeenCalledWith("dj", "9", { notes: "first press" });
    expect(deps.importRelease).toHaveBeenCalledWith("dj", "9");
    expect(deps.rememberWant).toHaveBeenCalledWith("dj", "9");
    expect(mocks.ownership.markWanted).toHaveBeenCalledWith(6, "9", {
      wantedAt: "2026-12-06T10:00:00-08:00",
      notes: "first press",
    });
  });

  it("works without notes or a usable date", async () => {
    getOwnership.mockResolvedValueOnce(null).mockResolvedValueOnce("wanted");
    mocks.putWant.mockResolvedValue({ date_added: "not a date" });
    await addToWantlist("9", undefined, makeDeps());
    expect(mocks.putWant).toHaveBeenCalledWith("dj", "9", { notes: undefined });
    expect(mocks.ownership.markWanted).toHaveBeenCalledWith(6, "9", { wantedAt: null, notes: "" });
  });

  it("brings a passed album back without fetching the release again", async () => {
    const deps = makeDeps();
    getOwnership.mockResolvedValueOnce("passed").mockResolvedValueOnce("wanted");
    const result = await addToWantlist("9", {}, deps);
    expect(result).toMatchObject({ kind: "ok", response: { outcome: "restored" } });
    expect(deps.importRelease).not.toHaveBeenCalled();
    expect(mocks.ownership.markWanted).toHaveBeenCalled();
  });

  it("rejects an owned album before calling Discogs", async () => {
    getOwnership.mockResolvedValueOnce("owned");
    expect(await addToWantlist("9", {}, makeDeps())).toEqual({ kind: "owned" });
    expect(mocks.putWant).not.toHaveBeenCalled();
  });

  it("changes nothing locally for an album that is already wanted", async () => {
    const deps = makeDeps();
    getOwnership.mockResolvedValue("wanted");
    const result = await addToWantlist("9", {}, deps);
    expect(result).toMatchObject({ kind: "ok", response: { outcome: "unchanged" } });
    expect(deps.importRelease).not.toHaveBeenCalled();
    expect(mocks.ownership.markWanted).not.toHaveBeenCalled();
  });

  it("reports a failed ingest after a good PUT, never success", async () => {
    const deps = makeDeps({
      importRelease: vi.fn(async () => {
        throw new Error("discogs down");
      }),
    });
    getOwnership.mockResolvedValue(null);
    const result = await addToWantlist("9", {}, deps);
    expect(result).toEqual({
      kind: "ok",
      response: {
        release_id: "9",
        outcome: "not_imported",
        ownership: null,
        error: "discogs down",
      },
    });
    expect(deps.rememberWant).not.toHaveBeenCalled();
    expect(mocks.putWant).toHaveBeenCalled();
  });

  it("names a non-Error ingest failure", async () => {
    const deps = makeDeps({
      importRelease: vi.fn(async () => {
        throw "plain";
      }),
    });
    getOwnership.mockResolvedValue(null);
    const result = await addToWantlist("9", {}, deps);
    expect(result).toMatchObject({ response: { outcome: "not_imported", error: "plain" } });
  });

  it("reports track failures without remembering the want, so the next import retries", async () => {
    const deps = makeDeps({ importRelease: vi.fn(async () => ({ trackFailures: 2 })) });
    getOwnership.mockResolvedValueOnce(null).mockResolvedValueOnce("wanted");
    const result = await addToWantlist("9", {}, deps);
    expect(result).toMatchObject({
      response: {
        outcome: "not_imported",
        ownership: "wanted",
        error: "2 track(s) could not be saved",
      },
    });
    expect(deps.rememberWant).not.toHaveBeenCalled();
  });

  it("changes nothing when Discogs refuses the PUT", async () => {
    mocks.putWant.mockRejectedValue(Object.assign(new Error("HTTP 404"), { status: 404 }));
    getOwnership.mockResolvedValue(null);
    const deps = makeDeps();
    expect(await addToWantlist("9", {}, deps)).toEqual({
      kind: "discogs_error",
      status: 404,
      message: "HTTP 404",
    });
    expect(deps.importRelease).not.toHaveBeenCalled();
    expect(mocks.ownership.markWanted).not.toHaveBeenCalled();
    mocks.putWant.mockRejectedValue("odd");
    expect(await addToWantlist("9", {}, deps)).toEqual({
      kind: "discogs_error",
      status: null,
      message: "odd",
    });
  });

  it("is not configured without an account", async () => {
    expect(await addToWantlist("9", {}, makeDeps({ accountUsername: () => null }))).toEqual({
      kind: "not_configured",
    });
    expect(mocks.putWant).not.toHaveBeenCalled();
  });

  it("uses the server account and its friend row by default", async () => {
    vi.stubEnv("DISCOGS_USERNAME", " dj ");
    getOwnership.mockResolvedValueOnce("passed").mockResolvedValueOnce("wanted");
    const result = await addToWantlist("9");
    expect(result).toMatchObject({ kind: "ok", response: { outcome: "restored" } });
    expect(mocks.ensureIdByUsername).toHaveBeenCalledWith("dj");
    expect(mocks.putWant).toHaveBeenCalledWith("dj", "9", { notes: undefined });
    vi.unstubAllEnvs();
  });

  it("is not configured without a token or DISCOGS_USERNAME", async () => {
    vi.stubEnv("DISCOGS_USERNAME", "dj");
    mocks.hasDiscogsToken.mockReturnValue(false);
    expect(await addToWantlist("9")).toEqual({ kind: "not_configured" });
    mocks.hasDiscogsToken.mockReturnValue(true);
    vi.stubEnv("DISCOGS_USERNAME", "");
    expect(await addToWantlist("9")).toEqual({ kind: "not_configured" });
    vi.unstubAllEnvs();
  });
});

describe("removeFromWantlist() (#1416)", () => {
  it("deletes the want and marks the album passed", async () => {
    getOwnership.mockResolvedValue("passed");
    mocks.deleteWant.mockResolvedValue({ removed: true });
    expect(await removeFromWantlist("9", {}, makeDeps())).toEqual({
      kind: "ok",
      response: { release_id: "9", outcome: "removed", ownership: "passed" },
    });
    expect(mocks.deleteWant).toHaveBeenCalledWith("dj", "9");
    expect(mocks.ownership.markPassed).toHaveBeenCalledWith(6, "9");
  });

  it("is a no-op for a want that is gone and an album that is not wanted", async () => {
    getOwnership.mockResolvedValue(null);
    mocks.deleteWant.mockResolvedValue({ removed: false });
    mocks.ownership.markPassed.mockResolvedValue(false);
    expect(await removeFromWantlist("9", {}, makeDeps())).toEqual({
      kind: "ok",
      response: { release_id: "9", outcome: "unchanged", ownership: null },
    });
  });

  it("changes nothing when Discogs refuses, and when there is no account", async () => {
    mocks.deleteWant.mockRejectedValue(Object.assign(new Error("HTTP 500"), { status: 500 }));
    expect(await removeFromWantlist("9", {}, makeDeps())).toEqual({
      kind: "discogs_error",
      status: 500,
      message: "HTTP 500",
    });
    expect(mocks.ownership.markPassed).not.toHaveBeenCalled();
    expect(await removeFromWantlist("9", {}, makeDeps({ accountUsername: () => null }))).toEqual({
      kind: "not_configured",
    });
  });

  it("uses the server account by default", async () => {
    vi.stubEnv("DISCOGS_USERNAME", "dj");
    getOwnership.mockResolvedValue("passed");
    mocks.deleteWant.mockResolvedValue({ removed: true });
    await removeFromWantlist("9");
    expect(mocks.deleteWant).toHaveBeenCalledWith("dj", "9");
    vi.unstubAllEnvs();
  });
});

describe("the exploration log hooks (#1437)", () => {
  it("logs a want with its dig, source and profile, and puts the dig in the Discogs notes", async () => {
    getOwnership.mockResolvedValueOnce(null).mockResolvedValueOnce("wanted");
    const deps = makeDeps();
    const result = await addToWantlist(
      "9",
      { notes: "first press", topic: " Afrobeat ", source: "mcp", profileId: "p1" },
      deps,
    );
    expect(result).toMatchObject({ kind: "ok", response: { outcome: "added" } });
    expect(mocks.putWant).toHaveBeenCalledWith("dj", "9", { notes: "first press\nDig: Afrobeat" });
    expect(mocks.ownership.markWanted).toHaveBeenCalledWith(6, "9", {
      wantedAt: "2026-12-06T10:00:00-08:00",
      notes: "first press\nDig: Afrobeat",
    });
    expect(deps.logExploration).toHaveBeenCalledWith(
      {
        kind: "wanted",
        discogs_release_id: 9,
        topic: "Afrobeat",
        evidence: { outcome: "added" },
      },
      { profileId: "p1", source: "mcp", releaseId: "9" },
    );
  });

  it("defaults to the album page, and names no library album when there is none", async () => {
    getOwnership.mockResolvedValue(null);
    const deps = makeDeps({ importRelease: vi.fn(async () => Promise.reject(new Error("x"))) });
    await addToWantlist("9", {}, deps);
    expect(deps.logExploration).toHaveBeenCalledWith(
      { kind: "wanted", discogs_release_id: 9, evidence: { outcome: "not_imported" } },
      { profileId: undefined, source: "album_page", releaseId: null },
    );
  });

  it("logs a removal as unwanted", async () => {
    getOwnership.mockResolvedValue("passed");
    mocks.deleteWant.mockResolvedValue({ removed: true });
    const deps = makeDeps();
    await removeFromWantlist("9", { topic: "Jazz", source: "cli" }, deps);
    expect(deps.logExploration).toHaveBeenCalledWith(
      { kind: "unwanted", discogs_release_id: 9, topic: "Jazz", evidence: { outcome: "removed" } },
      { profileId: undefined, source: "cli", releaseId: "9" },
    );
  });

  it("logs nothing when Discogs refused or the record is owned", async () => {
    const deps = makeDeps();
    getOwnership.mockResolvedValue("owned");
    await addToWantlist("9", { topic: "x" }, deps);
    mocks.deleteWant.mockRejectedValue(new Error("HTTP 500"));
    await removeFromWantlist("9", { topic: "x" }, deps);
    expect(deps.logExploration).not.toHaveBeenCalled();
  });

  it("never fails the wantlist call when logging fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    getOwnership.mockResolvedValue("wanted");
    mocks.deleteWant.mockResolvedValue({ removed: true });
    const throwing = makeDeps({
      logExploration: vi.fn(async () => Promise.reject(new Error("db down"))),
    });
    expect(await addToWantlist("9", {}, throwing)).toMatchObject({ kind: "ok" });
    expect(await removeFromWantlist("9", {}, throwing)).toMatchObject({ kind: "ok" });
    expect(console.error).toHaveBeenCalledWith(
      "[wantlist] exploration log failed:",
      expect.any(Error),
    );
    const refused = makeDeps({ logExploration: vi.fn(async () => false) });
    expect(await addToWantlist("9", {}, refused)).toMatchObject({ kind: "ok" });
  });

  it("logs through the exploration service by default", async () => {
    vi.stubEnv("DISCOGS_USERNAME", "dj");
    getOwnership.mockResolvedValue("wanted");
    await addToWantlist("9", { topic: "Afrobeat" });
    expect(mocks.logExplorationSafely).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "wanted", topic: "Afrobeat" }),
      { profileId: undefined, source: "album_page", releaseId: "9" },
    );
    vi.unstubAllEnvs();
  });

  it("adds the dig to the notes once, on its own line", () => {
    expect(notesWithTopic(undefined, undefined)).toBeUndefined();
    expect(notesWithTopic("first press", "  ")).toBe("first press");
    expect(notesWithTopic(undefined, "Afrobeat")).toBe("Dig: Afrobeat");
    expect(notesWithTopic("x", "Afrobeat")).toBe("x\nDig: Afrobeat");
    expect(notesWithTopic("x\nDig: Afrobeat", "Afrobeat")).toBe("x\nDig: Afrobeat");
  });
});

describe("importWantedRelease() and rememberWant() (#1416)", () => {
  const ok = { ingestError: null, albumError: null, albumsUpserted: 1, trackErrors: [] };

  it("fetches, saves and ingests the release as a want through the import's ingest", async () => {
    mocks.getReleaseDetails.mockResolvedValue({ id: 9 });
    mocks.ingest.mockResolvedValue({ ...ok, trackErrors: [{}] });
    expect(await importWantedRelease("dj", "9")).toEqual({ trackFailures: 1 });
    expect(mocks.manifest.createExportsDir).toHaveBeenCalled();
    expect(mocks.writeFileSync).toHaveBeenCalledWith(
      "/x/release_9.json",
      JSON.stringify({ id: 9 }, null, 2),
    );
    const [username, ids, options] = mocks.ingest.mock.calls[0];
    expect([username, ids]).toEqual(["dj", ["9"]]);
    expect(options.wantOnlyIds.has("9")).toBe(true);
    expect(options.releaseDelayMs).toBe(1200);
    expect(() => options.send("progress")).not.toThrow();
  });

  it("skips the fetch when the file is already saved", async () => {
    mocks.manifest.hasDownloadedRelease.mockReturnValue(true);
    mocks.ingest.mockResolvedValue(ok);
    await importWantedRelease("dj", "9");
    expect(mocks.getReleaseDetails).not.toHaveBeenCalled();
  });

  it("throws what the ingest reported", async () => {
    mocks.manifest.hasDownloadedRelease.mockReturnValue(true);
    mocks.ingest.mockResolvedValueOnce({ ...ok, ingestError: "tracks broke" });
    await expect(importWantedRelease("dj", "9")).rejects.toThrow("tracks broke");
    mocks.ingest.mockResolvedValueOnce({ ...ok, albumError: "album broke", albumsUpserted: 0 });
    await expect(importWantedRelease("dj", "9")).rejects.toThrow("album broke");
    mocks.ingest.mockResolvedValueOnce({ ...ok, albumsUpserted: 0 });
    await expect(importWantedRelease("dj", "9")).rejects.toThrow("The album was not saved");
  });

  it("adds the want to the wantlist manifest", () => {
    rememberWant("dj", "9");
    expect(mocks.manifest.saveManifest).toHaveBeenCalledWith("/x/wantlist.json", ["1", "9"]);
  });
});
