import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const manifest = vi.hoisted(() => {
  return {
    saveManifest: vi.fn(),
    getReleaseWritePath: vi.fn(() => "/dev/null"),
    createExportsDir: vi.fn(),
    getManifestReleaseIds: vi.fn(),
    getManifestPath: vi.fn(() => "/dev/null"),
    deleteRelease: vi.fn(() => true),
    getTracksFromManifestReleases: vi.fn((): unknown[] => []),
    hasDownloadedRelease: vi.fn<(username: string, releaseId: string) => boolean>(() => false),
    getWantlistManifestPath: vi.fn(() => "/dev/null/wantlist"),
    getWantlistManifestReleaseIds: vi.fn((): string[] => []),
    loadAlbum: vi.fn((): Record<string, unknown> | null => null),
  };
});
const wantlist = vi.hoisted(() => ({
  readWantlist: vi.fn(async (): Promise<Map<string, unknown> | null> => null),
  syncWantlistOwnership: vi.fn(async (): Promise<Record<string, number> | null> => ({
    wanted: 0,
    promoted: 0,
    passed: 0,
    notes: 0,
    ratings: 0,
  })),
}));
vi.mock("@/server/services/discogsWantlistService", () => wantlist);
const discogs = vi.hoisted(() => ({
  getCollectionPage: vi.fn(),
  getReleaseDetails: vi.fn(),
  hasDiscogsToken: vi.fn(() => true),
}));
const factsRepo = vi.hoisted(() => ({
  listMissingMasters: vi.fn(async (): Promise<number[]> => []),
}));
const factsService = vi.hoisted(() => ({
  fillMasterYears: vi.fn(async () => ({ fetched: 0, not_found: 0, failed: 0 })),
}));
vi.mock("@/server/repositories/albumFactsRepository", () => ({ albumFactsRepository: factsRepo }));
vi.mock("@/server/services/albumFactsService", () => factsService);
const trackUpsert = vi.hoisted(() => ({ upsertTracks: vi.fn() }));
const albumUpsert = vi.hoisted(() => ({
  getAlbumsFromManifestReleases: vi.fn(),
  upsertAlbums: vi.fn(),
}));
const embeddingSync = vi.hoisted(() => ({ syncIdentityEmbeddings: vi.fn() }));
const repair = vi.hoisted(() => ({
  repairDiscogsCollectionFields: vi.fn(async () => ({ albums: [] as string[], tracks: 0 })),
}));

vi.mock("@/server/services/discogsManifestService", () => manifest);
vi.mock("@/server/services/discogsApiClient", () => discogs);
vi.mock("@/lib/serverDb", () => ({ dbPool: {} }));
const cleanup = vi.hoisted(() => ({
  cleanupDiscogsReleases: vi.fn(async (): Promise<Record<string, unknown>> => ({ friendId: null })),
}));
vi.mock("@/server/services/discogsCleanupService", () => cleanup);
vi.mock("@/server/services/trackUpsertService", () => trackUpsert);
vi.mock("@/server/services/albumUpsertService", () => albumUpsert);
vi.mock("@/server/services/trackEmbeddingSyncService", () => embeddingSync);
vi.mock("@/server/services/discogsCollectionRepairService", () => repair);
const promotions = vi.hoisted(() => ({
  albumPromotionService: { detectAfterImport: vi.fn(async (): Promise<number> => 0) },
}));
vi.mock("@/server/services/albumPromotionService", () => promotions);

import { runDiscogsImport, type DiscogsImportReporter } from "../discogsImportRunner";
import { setAnalyticsProvider } from "@/lib/analytics/server";
import { MemoryAnalyticsProvider } from "@/lib/analytics/providers/memory";

const analyticsEvents = new MemoryAnalyticsProvider();

const progress = vi.fn();

/** Run an import of `dj` to its end, as the worker would; a throw ends in its `Error:` line. */
async function runSync(reporter: Partial<DiscogsImportReporter> = {}) {
  const out: string[] = [];
  const run = runDiscogsImport("dj", {
    send: (text) => out.push(text),
    progress,
    ensureActive: () => {},
    ...reporter,
  }).then(
    () => undefined,
    (e: unknown) => {
      out.push(`Error: ${e instanceof Error ? e.message : String(e)}\n\n`);
    },
  );
  await vi.runAllTimersAsync();
  await run;
  return out.join("");
}

/** The output as `streamLines` hands it to a client: non-blank lines. */
const linesOf = (body: string) => body.split("\n").filter((line) => line.trim());

const page = (ids: number[]) => ({
  releases: ids.map((id) => ({ basic_information: { id } })),
  pagination: { page: 1, pages: 1 },
});

describe("runDiscogsImport — analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    analyticsEvents.reset();
    setAnalyticsProvider(analyticsEvents);
    vi.spyOn(console, "log").mockImplementation(() => {});
    // The route waits between release fetches to stay under Discogs' rate limit.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setAnalyticsProvider(null);
  });

  it("reports the start and the outcome of a sync, without the username, as pipeline work", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["1", "2"]);
    discogs.getCollectionPage.mockResolvedValue(page([2, 3]));
    discogs.getReleaseDetails.mockRejectedValue(new Error("429"));

    expect(await runSync()).toContain("All operations complete");

    expect(analyticsEvents.events.map((e) => [e.event, e.properties])).toEqual([
      ["discogs_sync_started", { manifest_ids_count: 2, source: "pipeline" }],
      [
        "discogs_sync_completed",
        {
          new_releases: 0,
          removed_releases: 1,
          error_count: 1,
          duration_ms: expect.any(Number),
          source: "pipeline",
        },
      ],
    ]);
  });
});

describe("runDiscogsImport — auto-ingest and streamed failures", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    analyticsEvents.reset();
    setAnalyticsProvider(analyticsEvents);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The route waits between release fetches to stay under Discogs' rate limit.
    vi.useFakeTimers({ toFake: ["setTimeout"] });

    manifest.getManifestReleaseIds.mockReturnValue([]);
    manifest.getTracksFromManifestReleases.mockReturnValue([{ track_id: "t1" }]);
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    discogs.getReleaseDetails.mockResolvedValue({ id: 1 });
    trackUpsert.upsertTracks.mockResolvedValue({
      upserted: [{ track_id: "t1", friend_id: 1 }],
      errors: [],
    });
    embeddingSync.syncIdentityEmbeddings.mockResolvedValue({ queued: 1 });
    albumUpsert.getAlbumsFromManifestReleases.mockResolvedValue([]);
    albumUpsert.upsertAlbums.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setAnalyticsProvider(null);
  });

  it("enqueues embeddings for the upserted tracks and reports how many were queued", async () => {
    embeddingSync.syncIdentityEmbeddings.mockResolvedValueOnce({ queued: 1 });

    const body = await runSync();

    expect(embeddingSync.syncIdentityEmbeddings).toHaveBeenCalledWith([
      { track_id: "t1", friend_id: 1 },
    ]);
    expect(body).toContain("Embeddings: 1 queued for background generation");
    expect(body).toContain("Upserted 1 tracks to Postgres");
    expect(body).toContain("✅ Auto-ingest complete!");
    expect(body).not.toContain("track upsert failures");
    expect(body).toContain("All operations complete");
  });

  it("reports a failure to enqueue without failing the rest of the sync", async () => {
    embeddingSync.syncIdentityEmbeddings.mockRejectedValueOnce(new Error("redis down"));

    const body = await runSync();

    expect(body).toContain("⚠️  Failed to queue embeddings: redis down");
    expect(body).toContain("All operations complete");
  });

  it("stringifies a non-Error rejection when reporting the failure", async () => {
    embeddingSync.syncIdentityEmbeddings.mockRejectedValueOnce("redis down");

    const body = await runSync();

    expect(body).toContain("⚠️  Failed to queue embeddings: redis down");
  });

  it("streams release and track failures to the UI consumer and ends with a partial-failure summary", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1, 2, 3]));
    discogs.getReleaseDetails
      .mockResolvedValueOnce({ id: 1 })
      .mockResolvedValueOnce({ id: 2 })
      .mockRejectedValueOnce(new Error("429"));
    const successful = [{ track_id: "1-B1", friend_id: 1 }];
    const errors = [
      { trackId: "1-A1", releaseId: "1", username: "dj", error: "constraint violation" },
      { trackId: "1-A2", releaseId: "1", username: "dj", error: "connection lost" },
      { trackId: "2-A1", releaseId: "2", username: "dj", error: "timeout" },
    ];
    const tracks = [...successful, ...errors.map((e) => ({ track_id: e.trackId }))];
    manifest.getTracksFromManifestReleases.mockReturnValue(tracks);
    trackUpsert.upsertTracks.mockResolvedValue({ upserted: successful, errors });
    const lines = linesOf(await runSync());

    expect(lines).toContain("Release 1 fetched with track upsert failures (2):");
    expect(lines).toContain("Release 2 fetched with track upsert failures (1):");
    for (const error of errors) {
      expect(lines).toContain(`  - Track ${error.trackId}@dj: ${error.error}`);
    }
    expect(lines).toContain("Error for release ID 3: 429");
    expect(lines).toContain("  - Release 3: 429");
    expect(lines).toContain("Auto-ingest incomplete. Track upsert failures: 3.");
    expect(lines.at(-1)).toBe(
      "All operations complete with track upsert failures. Failed tracks: 3; affected releases: 2.",
    );
    expect(lines.join("\n")).not.toContain("✅ Auto-ingest complete!");
    expect(lines.join("\n")).not.toContain("🎉 All operations complete!");
    expect(trackUpsert.upsertTracks).toHaveBeenCalledWith(tracks);
    expect(albumUpsert.upsertAlbums).toHaveBeenCalledWith({}, [], { preserveManualFields: true });
    expect(embeddingSync.syncIdentityEmbeddings).toHaveBeenCalledWith(successful);
    expect(manifest.saveManifest).toHaveBeenCalledWith("/dev/null", ["1", "2"]);
    expect(analyticsEvents.events.at(-1)?.properties).toMatchObject({
      new_releases: 2,
      error_count: 4,
    });
  });

  it("reports an all-track failure, including an absent release ID, and closes the stream", async () => {
    trackUpsert.upsertTracks.mockResolvedValue({
      upserted: [],
      errors: [
        {
          trackId: "t1",
          username: "dj",
          error: "Could not resolve friend_id",
        },
      ],
    });
    const body = await runSync();
    expect(body).toContain("Upserted 0 tracks to Postgres");
    expect(body).toContain("Release unknown fetched with track upsert failures (1):");
    expect(body).toContain("Track t1@dj: Could not resolve friend_id");
    expect(body).toContain("Auto-ingest incomplete. Track upsert failures: 1.");
    expect(body).toContain(
      "All operations complete with track upsert failures. Failed tracks: 1; affected releases: 1.",
    );
    expect(embeddingSync.syncIdentityEmbeddings).toHaveBeenCalledWith([]);
  });

  it("keeps a soft-deleted no-op successful even when fewer tracks were upserted than loaded", async () => {
    manifest.getTracksFromManifestReleases.mockReturnValue([
      { track_id: "t1" },
      { track_id: "deleted" },
    ]);
    const body = await runSync();
    expect(body).toContain("Loaded 2 tracks");
    expect(body).toContain("Upserted 1 tracks to Postgres");
    expect(body).toContain("✅ Auto-ingest complete!");
    expect(body).toContain("🎉 All operations complete!");
    expect(body).not.toContain("track upsert failures");
    expect(analyticsEvents.events.at(-1)?.properties.error_count).toBe(0);
  });
});

describe("runDiscogsImport — master years (#1331)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    manifest.getManifestReleaseIds.mockReturnValue([]);
    manifest.getTracksFromManifestReleases.mockReturnValue([]);
    discogs.getCollectionPage.mockResolvedValue(page([1, 2, 3]));
    discogs.getReleaseDetails.mockImplementation(async (id: string) => ({ id: Number(id) }));
    discogs.hasDiscogsToken.mockReturnValue(true);
    factsRepo.listMissingMasters.mockResolvedValue([]);
    trackUpsert.upsertTracks.mockResolvedValue({ upserted: [], errors: [] });
    embeddingSync.syncIdentityEmbeddings.mockResolvedValue({ queued: 0 });
    albumUpsert.getAlbumsFromManifestReleases.mockResolvedValue([
      { release_id: "1", release_facts: { master_id: 10 } },
      { release_id: "2", release_facts: { master_id: null } },
      { release_id: "3" },
    ]);
    albumUpsert.upsertAlbums.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("fetches the batch's missing master years at the release pace, after the albums", async () => {
    factsRepo.listMissingMasters.mockResolvedValue([10]);
    factsService.fillMasterYears.mockResolvedValue({ fetched: 1, not_found: 0, failed: 0 });
    const body = await runSync();
    expect(factsRepo.listMissingMasters).toHaveBeenCalledWith({ masterIds: [10] });
    expect(factsService.fillMasterYears).toHaveBeenCalledWith(
      [10],
      expect.objectContaining({ delayMs: 1200, ensureActive: expect.any(Function) }),
    );
    expect(body).toContain("Fetching 1 master release year(s)");
    expect(body).toContain("Master years: 1 fetched, 0 not found, 0 failed");
  });

  it("asks Discogs nothing when every master is stored, or without a token", async () => {
    await runSync();
    expect(factsService.fillMasterYears).not.toHaveBeenCalled();

    factsRepo.listMissingMasters.mockResolvedValue([10]);
    discogs.hasDiscogsToken.mockReturnValue(false);
    await runSync();
    expect(factsService.fillMasterYears).not.toHaveBeenCalled();

    albumUpsert.getAlbumsFromManifestReleases.mockResolvedValue([{ release_id: "3" }]);
    factsRepo.listMissingMasters.mockClear();
    await runSync();
    expect(factsRepo.listMissingMasters).not.toHaveBeenCalled();
  });

  it("reports a master-year failure without failing the import", async () => {
    factsRepo.listMissingMasters.mockRejectedValue(new Error("db down"));
    const body = await runSync();
    expect(body).toContain("Master year fetch error: db down");
    expect(body).toContain("Auto-ingest complete");
  });
});

describe("runDiscogsImport — collection date repair (#847)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setAnalyticsProvider(new MemoryAnalyticsProvider());
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    manifest.getManifestReleaseIds.mockReturnValue(["1", "2"]);
    discogs.getReleaseDetails.mockRejectedValue(new Error("429"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setAnalyticsProvider(null);
  });

  it("repairs the releases already imported, from the listing's earliest copy", async () => {
    discogs.getCollectionPage.mockResolvedValue({
      releases: [
        { basic_information: { id: 1 }, date_added: "2024-05-01T00:00:00-07:00" },
        { basic_information: { id: 1 }, date_added: "2023-02-01T00:00:00-08:00" },
        { basic_information: { id: 1 }, date_added: "2025-01-01T00:00:00-08:00" },
        { basic_information: { id: 2 } },
        { basic_information: { id: 3 }, date_added: "2026-01-01T00:00:00-08:00" },
      ],
      pagination: { page: 1, pages: 1 },
    });
    repair.repairDiscogsCollectionFields.mockResolvedValueOnce({ albums: ["1"], tracks: 4 });

    const body = await runSync();

    expect(repair.repairDiscogsCollectionFields).toHaveBeenCalledTimes(1);
    const [username, ids, dates] = repair.repairDiscogsCollectionFields.mock
      .calls[0] as unknown as [string, string[], Map<string, string>];
    expect(username).toBe("dj");
    // Release 3 is new: it gets its date when it is fetched, not here.
    expect(ids).toEqual(["1", "1", "1", "2"]);
    expect(dates.get("1")).toBe("2023-02-01T00:00:00-08:00");
    expect(dates.has("2")).toBe(false);
    expect(discogs.getReleaseDetails).toHaveBeenCalledTimes(1);
    expect(body).toContain("Repaired 1 albums and 4 tracks from collection dates");
  });

  it("reports a repair failure and carries on with the sync", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    repair.repairDiscogsCollectionFields.mockRejectedValueOnce(new Error("db down"));

    const body = await runSync();

    expect(body).toContain("Collection date repair error: db down");
    expect(body).toContain("All operations complete");
  });

  it("names a non-Error repair failure", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    repair.repairDiscogsCollectionFields.mockRejectedValueOnce("boom");

    expect(await runSync()).toContain("Collection date repair error: boom");
  });
});

describe("runDiscogsImport — resume and checkpoints (#1182)", () => {
  const ids = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

  beforeEach(() => {
    vi.clearAllMocks();
    analyticsEvents.reset();
    setAnalyticsProvider(analyticsEvents);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });

    manifest.getManifestReleaseIds.mockReturnValue([]);
    manifest.hasDownloadedRelease.mockReturnValue(false);
    manifest.saveManifest.mockImplementation(() => {});
    manifest.deleteRelease.mockImplementation(() => true);
    manifest.getTracksFromManifestReleases.mockImplementation(((
      _username: string,
      releaseIds: string[],
    ) => releaseIds.map((id) => ({ track_id: `${id}-A1` }))) as never);
    discogs.getReleaseDetails.mockImplementation(async (id: string) => ({ id: Number(id) }));
    trackUpsert.upsertTracks.mockImplementation(async (tracks: { track_id: string }[]) => ({
      upserted: tracks.map((t) => ({ ...t, friend_id: 1 })),
      errors: [],
    }));
    albumUpsert.getAlbumsFromManifestReleases.mockImplementation(
      async (_username: string, releaseIds: string[]) => releaseIds.map((id) => ({ id })),
    );
    albumUpsert.upsertAlbums.mockImplementation(
      async (_pool: unknown, albums: unknown[]) => albums,
    );
    embeddingSync.syncIdentityEmbeddings.mockImplementation(async (tracks: unknown[]) => ({
      queued: tracks.length,
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setAnalyticsProvider(null);
  });

  const savedIds = () => manifest.saveManifest.mock.calls.map((call) => (call as unknown[])[1]);

  it("resumes releases already on disk without fetching or waiting for them", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1, 2, 3]));
    manifest.hasDownloadedRelease.mockImplementation((_u: string, id: string) => id !== "2");
    const timeout = vi.spyOn(globalThis, "setTimeout");

    const body = await runSync();

    expect(manifest.hasDownloadedRelease).toHaveBeenCalledWith("dj", "1");
    expect(discogs.getReleaseDetails).toHaveBeenCalledTimes(1);
    expect(discogs.getReleaseDetails).toHaveBeenCalledWith("2");
    expect(timeout.mock.calls.filter(([, ms]) => ms === 1200)).toHaveLength(1);
    expect(body).toContain("Resuming 2 new releases already on disk");
    expect(body).toContain("New IDs to fetch: 1\n");
    expect(body).toContain("Already downloaded release ID: 1");
    expect(body).toContain("Saved release ID: 2");
    expect(body).toContain("Already downloaded release ID: 3");
    expect(body).toContain("New releases downloaded: 3");
    expect(savedIds().at(-1)).toEqual(["1", "2", "3"]);
    expect(manifest.getTracksFromManifestReleases).toHaveBeenCalledWith("dj", ["1", "2", "3"]);
    expect(albumUpsert.getAlbumsFromManifestReleases).toHaveBeenCalledWith("dj", ["1", "2", "3"]);
  });

  it("stamps a downloaded release with the date it joined the collection", async () => {
    discogs.getCollectionPage.mockResolvedValue({
      releases: [
        { basic_information: { id: 1 }, date_added: "2024-05-01T00:00:00-07:00" },
        { basic_information: { id: 2 } },
      ],
      pagination: { page: 1, pages: 1 },
    });
    const withDate: Record<string, unknown> = { id: 1 };
    const without: Record<string, unknown> = { id: 2 };
    discogs.getReleaseDetails.mockImplementation(async (id: string) =>
      String(id) === "1" ? withDate : without,
    );

    await runSync();

    expect(withDate.date_added).toBe("2024-05-01T00:00:00-07:00");
    expect(without.date_added).toBeUndefined();
  });

  it("fetches a release again when its file on disk doesn't parse", async () => {
    // hasDownloadedRelease is false for an unparseable file (tested in the
    // manifest service), so the route treats it as not yet downloaded.
    discogs.getCollectionPage.mockResolvedValue(page([7]));
    manifest.hasDownloadedRelease.mockReturnValue(false);

    const body = await runSync();

    expect(discogs.getReleaseDetails).toHaveBeenCalledWith("7");
    expect(body).not.toContain("Resuming");
    expect(body).toContain("Saved release ID: 7");
  });

  it("checkpoints the manifest and ingests each batch of 25 with only that batch's IDs", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["900", "901"]);
    discogs.getCollectionPage.mockResolvedValue(page([900, ...ids(1, 30).map(Number)]));

    const body = await runSync();

    const batch1 = ids(1, 25);
    const batch2 = ids(26, 30);
    expect(savedIds()[0]).toEqual(["900", ...batch1]);
    expect(savedIds().at(-1)).toEqual(["900", ...batch1, ...batch2]);
    expect(manifest.getTracksFromManifestReleases.mock.calls).toEqual([
      ["dj", batch1],
      ["dj", batch2],
    ]);
    expect(albumUpsert.getAlbumsFromManifestReleases.mock.calls).toEqual([
      ["dj", batch1],
      ["dj", batch2],
    ]);
    expect(trackUpsert.upsertTracks).toHaveBeenCalledTimes(2);
    expect(trackUpsert.upsertTracks.mock.calls[1][0]).toHaveLength(5);
    expect(embeddingSync.syncIdentityEmbeddings).toHaveBeenCalledTimes(2);
    // Batch 1 is in the manifest before it is ingested, and in Postgres
    // before batch 2 is fetched.
    expect(manifest.saveManifest.mock.invocationCallOrder[0]).toBeLessThan(
      trackUpsert.upsertTracks.mock.invocationCallOrder[0],
    );
    expect(trackUpsert.upsertTracks.mock.invocationCallOrder[0]).toBeLessThan(
      discogs.getReleaseDetails.mock.invocationCallOrder[25],
    );
    expect(body).toContain("--- Ingesting batch 1 of 2 ---");
    expect(body.match(/--- Starting Auto-Ingest ---/g)).toHaveLength(1);
    expect(body).toContain("Total IDs: 31 (added: 30, failed: 0)");
    expect(body).toContain("✅ Auto-ingest complete!");
    expect(body).toContain("🎉 All operations complete!");
    expect(analyticsEvents.events.at(-1)?.properties).toMatchObject({
      new_releases: 30,
      removed_releases: 1,
      error_count: 0,
    });
  });

  it("keeps batch 1 in the manifest when batch 2 throws, and saves the rest on the way out", async () => {
    discogs.getCollectionPage.mockResolvedValue(page(ids(1, 30).map(Number)));
    manifest.saveManifest
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        throw new Error("disk full");
      });

    const body = await runSync();

    expect(savedIds()).toEqual([ids(1, 25), ids(1, 30), ids(1, 30)]);
    expect(body).toContain("Error: disk full");
    expect(body).not.toContain("All operations complete");
    // Batch 1 reached Postgres; batch 2 was never ingested.
    expect(manifest.getTracksFromManifestReleases.mock.calls).toEqual([["dj", ids(1, 25)]]);
  });

  it("skips ingest for a batch where every fetch failed", async () => {
    discogs.getCollectionPage.mockResolvedValue(page(ids(1, 26).map(Number)));
    discogs.getReleaseDetails.mockImplementation(async (id: string) => {
      if (Number(id) <= 25) throw "nope";
      return { id: Number(id) };
    });

    const body = await runSync();

    expect(body).not.toContain("--- Ingesting batch");
    expect(manifest.getTracksFromManifestReleases.mock.calls).toEqual([["dj", ["26"]]]);
    expect(body).toContain("Error for release ID 1: nope");
    expect(body).toContain("Total IDs: 1 (added: 1, failed: 25)");
  });

  it("starts the auto-ingest section even when only earlier batches downloaded", async () => {
    discogs.getCollectionPage.mockResolvedValue(page(ids(1, 26).map(Number)));
    discogs.getReleaseDetails.mockImplementation(async (id: string) => {
      if (id === "26") throw new Error("gone");
      return { id: Number(id) };
    });

    const body = await runSync();

    expect(manifest.getTracksFromManifestReleases).toHaveBeenCalledTimes(1);
    expect(body).toContain("--- Starting Auto-Ingest ---");
    expect(body).toContain("✅ Auto-ingest complete!");
  });

  it("reports an ingest failure in a batch and carries on with the next", async () => {
    discogs.getCollectionPage.mockResolvedValue(page(ids(1, 26).map(Number)));
    trackUpsert.upsertTracks.mockRejectedValueOnce(new Error("db down"));

    const body = await runSync();

    expect(body).toContain("❌ Auto-ingest error: db down");
    expect(trackUpsert.upsertTracks).toHaveBeenCalledTimes(2);
    expect(body).not.toContain("✅ Auto-ingest complete!");
    expect(body).toContain("All operations complete");
  });

  it("stops between releases when the reporter says the import must stop", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1, 2, 3]));
    let calls = 0;
    const body = await runSync({
      ensureActive: () => {
        calls += 1;
        // Page listing, then release 1; release 2 is where it stops.
        if (calls > 2) throw new Error("lease lost");
      },
    });

    expect(discogs.getReleaseDetails).toHaveBeenCalledTimes(1);
    expect(body).toContain("Error: lease lost");
    expect(savedIds().at(-1)).toEqual(["1"]);
    expect(trackUpsert.upsertTracks).not.toHaveBeenCalled();
  });

  it("reports structured progress as it goes", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["9"]);
    discogs.getCollectionPage.mockResolvedValue(page([1, 2]));
    discogs.getReleaseDetails.mockRejectedValueOnce(new Error("404"));

    await runSync();

    const patches = progress.mock.calls.map(([patch]) => patch);
    expect(patches[0]).toEqual({ phase: "listing" });
    expect(patches).toContainEqual({ found: 2 });
    expect(patches).toContainEqual({ phase: "fetching", total: 2, fetched: 0 });
    expect(patches).toContainEqual({ removed: 1 });
    expect(patches).toContainEqual({ fetched: 1, failed_releases: 1 });
    expect(patches).toContainEqual({ fetched: 2, failed_releases: 1 });
    expect(patches).toContainEqual({ added: 1 });
    expect(patches.at(-1)).toEqual({ phase: "ingesting" });
  });

  it("returns what it did", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1, 2]));
    discogs.getReleaseDetails.mockRejectedValueOnce(new Error("404"));
    trackUpsert.upsertTracks.mockRejectedValueOnce(new Error("db down"));
    const run = runDiscogsImport("dj", { send: () => {}, progress, ensureActive: () => {} });
    await vi.runAllTimersAsync();

    expect(await run).toEqual({
      added: 1,
      removed: 0,
      failedReleases: [{ releaseId: "1", error: "404" }],
      trackFailures: 0,
      ingestError: "db down",
      wantsFound: null,
      wanted: 0,
      promoted: 0,
      passed: 0,
    });
  });

  it("saves nothing when the collection can't be listed", async () => {
    discogs.getCollectionPage.mockRejectedValue(new Error("HTTP 500"));

    const body = await runSync();

    expect(body).toContain("Error: HTTP 500");
    expect(manifest.saveManifest).not.toHaveBeenCalled();
  });

  it("logs a manifest that can't be saved on the way out", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    manifest.saveManifest.mockImplementation(() => {
      throw new Error("read-only");
    });

    const body = await runSync();

    expect(body).toContain("Error: read-only");
    expect(manifest.saveManifest).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith(
      "[Discogs Sync] Could not save manifest:",
      expect.any(Error),
    );
  });

  it("reads every collection page, stopping at an empty one", async () => {
    discogs.getCollectionPage
      .mockResolvedValueOnce({ ...page([1]), pagination: { page: 1, pages: 3 } })
      .mockResolvedValueOnce({ pagination: { page: 2, pages: 3 } });

    const body = await runSync();

    expect(discogs.getCollectionPage).toHaveBeenCalledTimes(2);
    expect(body).toContain("Page 2 - releases found: 0");
    expect(savedIds().at(-1)).toEqual(["1"]);
  });

  it("deletes removed releases and keeps them out of every checkpoint", async () => {
    const removed = ids(100, 111);
    manifest.getManifestReleaseIds.mockReturnValue(["1", ...removed]);
    discogs.getCollectionPage.mockResolvedValue(page([1, 2]));
    cleanup.cleanupDiscogsReleases.mockResolvedValueOnce({
      friendId: 4,
      deletedTracksCount: 30,
      deletedAlbumsCount: 12,
    });

    const body = await runSync();

    expect(body).toContain("Detected 12 releases removed");
    expect(body).toContain("Deleted local files 10/12...");
    expect(body).toContain("✅ Deleted 30 tracks and 12 albums for removed releases");
    expect(savedIds().every((saved) => !(saved as string[]).includes("100"))).toBe(true);
    expect(savedIds().at(-1)).toEqual(["1", "2"]);
  });

  it("counts only files actually deleted, and reports a failed DB cleanup", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["1", "100"]);
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    manifest.deleteRelease.mockImplementation(() => false);
    cleanup.cleanupDiscogsReleases.mockRejectedValueOnce("db gone");

    const body = await runSync();

    expect(body).toContain("⚠️  Error deleting releases: db gone");
    expect(savedIds().at(-1)).toEqual(["1"]);
  });

  it("deletes files only after the DB cleanup, and goes on past one already gone", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["1", "100", "101"]);
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    manifest.deleteRelease.mockReturnValueOnce(false).mockReturnValueOnce(true);
    cleanup.cleanupDiscogsReleases.mockResolvedValueOnce({
      friendId: 1,
      deletedTracksCount: 4,
      deletedAlbumsCount: 2,
      keptReleaseIds: [],
    });

    const body = await runSync();

    expect(manifest.deleteRelease.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      "100",
      "101",
    ]);
    expect(body).not.toContain("Error deleting releases");
    expect(savedIds().at(-1)).toEqual(["1"]);
  });

  it("names an Error from the DB cleanup", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["100"]);
    discogs.getCollectionPage.mockResolvedValue(page([]));
    cleanup.cleanupDiscogsReleases.mockRejectedValueOnce(new Error("db gone"));

    expect(await runSync()).toContain("⚠️  Error deleting releases: db gone");
  });

  it.each([[new Error("bad album")], ["bad album"]])(
    "reports an album ingest failure (%s) and still queues embeddings",
    async (failure) => {
      discogs.getCollectionPage.mockResolvedValue(page([1]));
      albumUpsert.upsertAlbums.mockRejectedValueOnce(failure);

      const body = await runSync();

      expect(body).toContain("⚠️  Album ingest error: bad album");
      expect(embeddingSync.syncIdentityEmbeddings).toHaveBeenCalledTimes(1);
    },
  );

  it("names a non-Error ingest failure", async () => {
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    trackUpsert.upsertTracks.mockRejectedValueOnce("db down");

    expect(await runSync()).toContain("❌ Auto-ingest error: db down");
  });

  it("names a non-Error sync failure", async () => {
    discogs.getCollectionPage.mockRejectedValue("offline");

    expect(await runSync()).toContain("Error: offline");
  });
});

describe("runDiscogsImport — wantlist (#1384)", () => {
  // Hand-built fixtures in the documented `GET /users/{username}/wants` shape.
  const wantsOf = (...entries: Array<[string, Partial<Record<string, unknown>>?]>) =>
    new Map(
      entries.map(([id, extra]) => [
        id,
        { release_id: id, date_added: "2026-03-14T09:30:00-07:00", notes: "", rating: 0, ...extra },
      ]),
    );

  beforeEach(() => {
    vi.clearAllMocks();
    analyticsEvents.reset();
    setAnalyticsProvider(analyticsEvents);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });

    manifest.getManifestReleaseIds.mockReturnValue([]);
    manifest.getWantlistManifestReleaseIds.mockReturnValue([]);
    manifest.hasDownloadedRelease.mockReturnValue(false);
    manifest.saveManifest.mockImplementation(() => {});
    manifest.deleteRelease.mockImplementation(() => true);
    manifest.loadAlbum.mockReturnValue(null);
    manifest.getTracksFromManifestReleases.mockImplementation(((
      _username: string,
      releaseIds: string[],
    ) => releaseIds.map((id) => ({ track_id: `${id}-A1` }))) as never);
    discogs.getReleaseDetails.mockImplementation(async (id: string) => ({ id: Number(id) }));
    trackUpsert.upsertTracks.mockImplementation(async (tracks: { track_id: string }[]) => ({
      upserted: tracks,
      errors: [],
    }));
    albumUpsert.getAlbumsFromManifestReleases.mockImplementation(
      async (_username: string, releaseIds: string[]) =>
        releaseIds.map((id) => ({ release_id: id })),
    );
    albumUpsert.upsertAlbums.mockImplementation(
      async (_pool: unknown, albums: unknown[]) => albums,
    );
    embeddingSync.syncIdentityEmbeddings.mockResolvedValue({ queued: 0 });
    cleanup.cleanupDiscogsReleases.mockResolvedValue({
      friendId: 1,
      deletedTracksCount: 0,
      deletedAlbumsCount: 0,
      keptReleaseIds: [],
    });
    wantlist.syncWantlistOwnership.mockResolvedValue({
      wanted: 1,
      promoted: 0,
      passed: 0,
      notes: 1,
      ratings: 1,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setAnalyticsProvider(null);
  });

  const savedManifests = () =>
    Object.fromEntries(
      manifest.saveManifest.mock.calls.map(([path, ids]) => [path, ids] as [string, string[]]),
    );

  it("with the setting off, reads no wantlist and changes no ownership", async () => {
    wantlist.readWantlist.mockResolvedValue(null);
    discogs.getCollectionPage.mockResolvedValue(page([1]));

    await runSync();

    expect(wantlist.readWantlist).toHaveBeenCalledWith("dj", expect.any(Object));
    expect(manifest.getWantlistManifestReleaseIds).not.toHaveBeenCalled();
    expect(wantlist.syncWantlistOwnership).not.toHaveBeenCalled();
    expect(Object.keys(savedManifests())).toEqual(["/dev/null"]);
    expect(progress).not.toHaveBeenCalledWith(expect.objectContaining({ wants_found: 0 }));
  });

  it("imports a want as wanted, and a release in both once, from the collection", async () => {
    wantlist.readWantlist.mockResolvedValue(wantsOf(["10"], ["1"]));
    discogs.getCollectionPage.mockResolvedValue(page([1]));

    const out = await runSync();

    expect(discogs.getReleaseDetails.mock.calls.map((c) => c[0])).toEqual(["1", "10"]);
    const upserted = albumUpsert.upsertAlbums.mock.calls.flatMap((c) => c[1]);
    expect(upserted).toEqual([{ release_id: "1" }, { release_id: "10", ownership: "wanted" }]);
    expect(savedManifests()).toEqual({ "/dev/null": ["1"], "/dev/null/wantlist": ["10"] });
    expect(wantlist.syncWantlistOwnership).toHaveBeenCalledWith("dj", ["1"], expect.any(Map));
    expect(progress).toHaveBeenCalledWith({ wants_found: 2 });
    expect(progress).toHaveBeenCalledWith({ wanted: 1, promoted: 0, passed: 0 });
    expect(out).toContain("Wantlist: 1 wanted, 0 promoted, 0 passed (notes 1, ratings 1)");
  });

  it("keeps a release that left the collection but is still wanted, and its file", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["1", "2"]);
    manifest.hasDownloadedRelease.mockImplementation((_u, id) => id === "2");
    wantlist.readWantlist.mockResolvedValue(wantsOf(["2"]));
    discogs.getCollectionPage.mockResolvedValue(page([1]));

    await runSync();

    expect(cleanup.cleanupDiscogsReleases).not.toHaveBeenCalled();
    expect(manifest.deleteRelease).not.toHaveBeenCalled();
    expect(discogs.getReleaseDetails).not.toHaveBeenCalled();
    expect(savedManifests()).toEqual({ "/dev/null": ["1"], "/dev/null/wantlist": ["2"] });
  });

  it("drops a passed want from its manifest without deleting anything", async () => {
    manifest.getWantlistManifestReleaseIds.mockReturnValue(["10", "11"]);
    wantlist.readWantlist.mockResolvedValue(wantsOf(["10"]));
    discogs.getCollectionPage.mockResolvedValue(page([]));

    const out = await runSync();

    expect(manifest.deleteRelease).not.toHaveBeenCalled();
    expect(discogs.getReleaseDetails).not.toHaveBeenCalled();
    expect(savedManifests()["/dev/null/wantlist"]).toEqual(["10"]);
    expect(out).toContain("No new releases to ingest");
    expect(wantlist.syncWantlistOwnership).toHaveBeenCalled();
  });

  it("takes a bought want from disk with the date it joined the collection", async () => {
    manifest.getWantlistManifestReleaseIds.mockReturnValue(["10"]);
    manifest.hasDownloadedRelease.mockReturnValue(true);
    manifest.loadAlbum.mockReturnValue({ id: 10, title: "Bought" });
    wantlist.readWantlist.mockResolvedValue(wantsOf(["10"]));
    discogs.getCollectionPage.mockResolvedValue({
      releases: [{ basic_information: { id: 10 }, date_added: "2026-05-01T00:00:00-07:00" }],
      pagination: { page: 1, pages: 1 },
    });
    const fs = (await import("fs")).default;
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});

    await runSync();

    expect(discogs.getReleaseDetails).not.toHaveBeenCalled();
    expect(JSON.parse(String(write.mock.calls[0][1]))).toEqual({
      id: 10,
      title: "Bought",
      date_added: "2026-05-01T00:00:00-07:00",
    });
    // Ingested as a collection release, then promoted by the sync.
    expect(albumUpsert.upsertAlbums.mock.calls[0][1]).toEqual([{ release_id: "10" }]);
    expect(savedManifests()).toEqual({ "/dev/null": ["10"], "/dev/null/wantlist": [] });
  });

  it("leaves a saved file alone when its date already matches or it can't be read", async () => {
    manifest.hasDownloadedRelease.mockReturnValue(true);
    wantlist.readWantlist.mockResolvedValue(null);
    discogs.getCollectionPage.mockResolvedValue({
      releases: [
        { basic_information: { id: 1 }, date_added: "2026-05-01T00:00:00-07:00" },
        { basic_information: { id: 2 }, date_added: "2026-05-02T00:00:00-07:00" },
        { basic_information: { id: 3 } },
      ],
      pagination: { page: 1, pages: 1 },
    });
    manifest.getReleaseWritePath.mockImplementation(((_u: string, id: string) =>
      id === "1" ? null : "x") as never);
    manifest.loadAlbum.mockImplementation(((p: string | null) =>
      p === null ? null : { date_added: "2026-05-02T00:00:00-07:00" }) as never);
    const fs = (await import("fs")).default;
    const write = vi.spyOn(fs, "writeFileSync").mockImplementation(() => {});

    await runSync();

    expect(write).not.toHaveBeenCalled();
    manifest.getReleaseWritePath.mockImplementation(() => "/dev/null");
  });

  it("keeps wanted and passed albums the cleanup reports, and deletes the rest", async () => {
    manifest.getManifestReleaseIds.mockReturnValue(["1", "2", "3"]);
    wantlist.readWantlist.mockResolvedValue(null);
    discogs.getCollectionPage.mockResolvedValue(page([1]));
    cleanup.cleanupDiscogsReleases.mockResolvedValue({
      friendId: 1,
      deletedTracksCount: 2,
      deletedAlbumsCount: 1,
      keptReleaseIds: ["3"],
    });

    const out = await runSync();

    expect(cleanup.cleanupDiscogsReleases).toHaveBeenCalledWith("dj", ["2", "3"]);
    expect(manifest.deleteRelease.mock.calls.map((c) => (c as unknown[])[1])).toEqual(["2"]);
    expect(out).toContain("Kept 1 wanted or passed albums that are not in the collection");
  });

  it("reports an ownership sync failure and finishes the import", async () => {
    wantlist.readWantlist.mockResolvedValue(wantsOf(["10"]));
    wantlist.syncWantlistOwnership.mockRejectedValueOnce(new Error("db down"));
    discogs.getCollectionPage.mockResolvedValue(page([]));

    const out = await runSync();

    expect(out).toContain("⚠️  Ownership sync error: db down");
    expect(out).toContain("All operations complete");
  });

  it("returns the wantlist's counts, and none when the library has no row", async () => {
    wantlist.readWantlist.mockResolvedValue(wantsOf(["10"], ["11"]));
    discogs.getCollectionPage.mockResolvedValue(page([]));
    wantlist.syncWantlistOwnership.mockResolvedValueOnce({
      wanted: 2,
      promoted: 1,
      passed: 3,
      notes: 0,
      ratings: 0,
    });
    const run = runDiscogsImport("dj", { send: () => {}, progress, ensureActive: () => {} });
    await vi.runAllTimersAsync();
    expect(await run).toMatchObject({ wantsFound: 2, wanted: 2, promoted: 1, passed: 3 });

    wantlist.syncWantlistOwnership.mockResolvedValueOnce(null);
    const again = runDiscogsImport("dj", { send: () => {}, progress, ensureActive: () => {} });
    await vi.runAllTimersAsync();
    expect(await again).toMatchObject({ wantsFound: 2, wanted: 0, promoted: 0, passed: 0 });
  });
});

describe("runDiscogsImport — other pressings of wanted albums (#1387)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    manifest.getManifestReleaseIds.mockReturnValue(["1"]);
    discogs.getCollectionPage.mockResolvedValue(page([1]));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("checks for promotions at the end of every import and says when it found some", async () => {
    promotions.albumPromotionService.detectAfterImport.mockResolvedValueOnce(2);
    const out = await runSync();
    expect(promotions.albumPromotionService.detectAfterImport).toHaveBeenCalledWith("dj");
    expect(out).toContain("Found 2 wanted albums bought as another pressing");
    expect(out).toContain("All operations complete");
  });

  it("says nothing when there are none", async () => {
    expect(await runSync()).not.toContain("another pressing");
  });

  it("reports a failed check and finishes the import", async () => {
    promotions.albumPromotionService.detectAfterImport.mockRejectedValueOnce(new Error("boom"));
    const out = await runSync();
    expect(out).toContain("Promotion check error: boom");
    expect(out).toContain("All operations complete");
  });
});
