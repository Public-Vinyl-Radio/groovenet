import { beforeEach, describe, expect, it, vi } from "vitest";
import abraxas from "@/lib/discogs/__tests__/fixtures/release_abraxas.json";
import empty from "@/lib/discogs/__tests__/fixtures/release_empty.json";

const redis = vi.hoisted(() => {
  const hashes = new Map<string, Record<string, string>>();
  const lists = new Map<string, string[]>();
  const setHash = (k: string, f: string | Record<string, string>, v?: string) =>
    hashes.set(k, { ...(hashes.get(k) ?? {}), ...(typeof f === "string" ? { [f]: v! } : f) });
  const pipeline = () => {
    const ops: Array<() => void> = [];
    const api = {
      hincrby: (k: string, f: string, n: number) => {
        ops.push(() => {
          const h = hashes.get(k) ?? {};
          h[f] = String(parseInt(h[f] ?? "0", 10) + n);
          hashes.set(k, h);
        });
        return api;
      },
      hset: (k: string, f: string | Record<string, string>, v?: string) => {
        ops.push(() => setHash(k, f, v));
        return api;
      },
      rpush: (k: string, v: string) => {
        ops.push(() => lists.set(k, [...(lists.get(k) ?? []), v]));
        return api;
      },
      ltrim: () => api,
      expire: () => api,
      exec: async () => {
        ops.forEach((op) => op());
        return [];
      },
    };
    return api;
  };
  return {
    hashes,
    lists,
    multi: pipeline,
    pipeline,
    hset: async (k: string, f: Record<string, string>) => setHash(k, f),
    hgetall: async (k: string) => hashes.get(k) ?? {},
    lrange: async (k: string) => lists.get(k) ?? [],
  };
});
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => redis }));

const repo = vi.hoisted(() => ({
  listBackfillCandidates: vi.fn(),
  writeFacts: vi.fn(),
  listMissingMasters: vi.fn(),
  saveMaster: vi.fn(),
  refreshOriginalYears: vi.fn(),
}));
vi.mock("@/server/repositories/albumFactsRepository", () => ({ albumFactsRepository: repo }));

const manifest = vi.hoisted(() => ({ getReleasePath: vi.fn(), loadAlbum: vi.fn() }));
vi.mock("@/server/services/discogsManifestService", () => manifest);

const client = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/serverDb", () => ({
  dbPool: {},
  withDbTransaction: (fn: (c: typeof client) => unknown) => fn(client),
}));

const discogs = vi.hoisted(() => ({ getMasterYear: vi.fn(), hasDiscogsToken: vi.fn(() => true) }));
vi.mock("@/server/services/discogsApiClient", () => discogs);

import { AlbumAboutBackfillService, runKey } from "../albumAboutBackfillService";
import { MASTER_REQUEST_DELAY_MS } from "../albumFactsService";

const candidates = [
  { release_id: "1065960", friend_id: 6, username: "saegey" },
  { release_id: "15639647", friend_id: 6, username: "saegey" },
  { release_id: "404", friend_id: 6, username: "saegey" },
];

function service(opts: { token?: boolean } = {}) {
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  const fetchMaster = vi.fn();
  const s = new AlbumAboutBackfillService({
    hasToken: () => opts.token ?? true,
    masters: { sleep, fetchMaster },
  });
  return { s, sleep, fetchMaster };
}

async function runToEnd(s: AlbumAboutBackfillService, request = {}) {
  repo.listBackfillCandidates.mockResolvedValue(candidates);
  const started = await s.start(request);
  // `start` runs the work in the background; wait for it to finish.
  await vi.waitFor(async () => expect((await s.getRun(started.run_id))?.complete).toBe(true));
  return { started, run: await s.getRun(started.run_id) };
}

beforeEach(() => {
  vi.clearAllMocks();
  redis.hashes.clear();
  redis.lists.clear();
  manifest.getReleasePath.mockImplementation((_u: string, id: string) =>
    id === "404" ? null : `/x/release_${id}.json`,
  );
  manifest.loadAlbum.mockImplementation((p: string) =>
    p.includes("1065960") ? { ...abraxas, formats: [{ descriptions: ["LP", "Reissue"] }] } : empty,
  );
  repo.writeFacts.mockResolvedValue("written");
  repo.listMissingMasters.mockResolvedValue([]);
  repo.refreshOriginalYears.mockResolvedValue(0);
});

describe("AlbumAboutBackfillService", () => {
  it("parses every album's release file through getReleasePath and counts what it found", async () => {
    const { s } = service();
    const { started, run } = await runToEnd(s, { friend_id: 6 });
    expect(started).toMatchObject({ total: 3, phase: "facts", complete: false });
    expect(repo.listBackfillCandidates).toHaveBeenCalledWith(6);
    expect(manifest.getReleasePath).toHaveBeenCalledWith("saegey", "1065960");
    expect(repo.writeFacts).toHaveBeenCalledWith(
      client,
      "1065960",
      6,
      expect.objectContaining({ master_id: 31598 }),
      expect.any(String),
      { force: false },
    );
    expect(run).toMatchObject({
      phase: "done",
      complete: true,
      parsed: 2,
      unchanged: 0,
      missing_files: 1,
      failed: 0,
      with_credits: 1,
      with_companies: 1,
      with_notes: 1,
      reissue_format: 1,
    });
  });

  it("is idempotent: unchanged albums are counted and nothing is rewritten unless forced", async () => {
    repo.writeFacts.mockResolvedValue("unchanged");
    const { s } = service();
    const { run } = await runToEnd(s);
    expect(run).toMatchObject({ parsed: 0, unchanged: 2 });
    await runToEnd(s, { force: true });
    expect(repo.writeFacts).toHaveBeenLastCalledWith(
      client,
      expect.any(String),
      6,
      expect.anything(),
      expect.any(String),
      { force: true },
    );
  });

  it("counts an album deleted mid-run as missing and a failure as failed, then carries on", async () => {
    repo.writeFacts.mockResolvedValueOnce("no_album").mockRejectedValueOnce(new Error("boom"));
    const { s } = service();
    const { run } = await runToEnd(s);
    expect(run).toMatchObject({ missing_files: 2, failed: 1, parsed: 0 });
    expect(run?.errors).toEqual(["15639647@6: boom"]);
  });

  it("fetches missing master years one request per delay, saving each as it goes", async () => {
    repo.listMissingMasters.mockResolvedValue([10, 11, 12]);
    const { s, sleep, fetchMaster } = service();
    fetchMaster
      .mockResolvedValueOnce({ found: true, year: 1974 })
      .mockResolvedValueOnce({ found: false })
      .mockRejectedValueOnce(new Error("HTTP 500"));
    const { run } = await runToEnd(s, { friend_id: 6, master_limit: 3 });
    expect(repo.listMissingMasters).toHaveBeenCalledWith({ friendId: 6, limit: 3 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([
      MASTER_REQUEST_DELAY_MS,
      MASTER_REQUEST_DELAY_MS,
    ]);
    expect(repo.saveMaster.mock.calls).toEqual([
      [10, 1974, "found"],
      [11, null, "not_found"],
    ]);
    // The failure stores nothing, so the next run asks again: resumable.
    expect(run?.masters).toEqual({ total: 3, fetched: 1, not_found: 1, failed: 1, skipped: null });
    expect(run?.errors).toEqual(["master 12: HTTP 500"]);
  });

  it("makes no Discogs call without a token or with masters: false", async () => {
    for (const [opts, request, skipped] of [
      [{ token: false }, {}, "no_token"],
      [{}, { masters: false }, "disabled"],
    ] as const) {
      const { s, fetchMaster } = service(opts);
      const { started, run } = await runToEnd(s, request);
      expect(started.masters.skipped).toBe(skipped);
      expect(run?.masters.skipped).toBe(skipped);
      expect(repo.listMissingMasters).not.toHaveBeenCalled();
      expect(fetchMaster).not.toHaveBeenCalled();
    }
  });

  it("ends by recomputing original years: the library's, or every album's (#1338)", async () => {
    repo.refreshOriginalYears.mockResolvedValueOnce(121).mockResolvedValueOnce(3);
    const { s } = service();
    const { started, run } = await runToEnd(s, { friend_id: 6, masters: false });
    expect(started.original_years_updated).toBe(0);
    expect(run?.original_years_updated).toBe(121);
    expect(repo.refreshOriginalYears).toHaveBeenLastCalledWith(client, { friendId: 6 });

    const all = await runToEnd(s, { masters: false });
    expect(all.run?.original_years_updated).toBe(3);
    expect(repo.refreshOriginalYears).toHaveBeenLastCalledWith(client, { all: true });
  });

  it("reports a failed recompute as an error and still finishes", async () => {
    repo.refreshOriginalYears
      .mockRejectedValueOnce(new Error("lock timeout"))
      .mockRejectedValueOnce("odd");
    const { s } = service();
    const { run } = await runToEnd(s, { masters: false });
    expect(run?.complete).toBe(true);
    expect(run?.original_years_updated).toBe(0);
    expect(run?.errors).toContain("original years: lock timeout");
    expect((await runToEnd(s, { masters: false })).run?.errors).toContain("original years: odd");
  });

  it("defaults the token check to the server's Discogs token", async () => {
    discogs.hasDiscogsToken.mockReturnValueOnce(false);
    const started = await new AlbumAboutBackfillService().start({});
    expect(started.masters.skipped).toBe("no_token");
  });

  it("returns null for an unknown run and reads a half-written one", async () => {
    const { s } = service();
    expect(await s.getRun("nope")).toBeNull();
    redis.hashes.set(runKey("r"), { phase: "weird", masters_skipped: "", total: "x" });
    expect(await s.getRun("r")).toMatchObject({
      run_id: "r",
      phase: "facts",
      complete: false,
      total: 0,
    });
  });

  it("names a non-Error failure and logs a run that aborts outside an album", async () => {
    repo.writeFacts.mockRejectedValueOnce("odd");
    const { s } = service();
    const { run } = await runToEnd(s, { masters: false });
    expect(run?.errors).toEqual(["1065960@6: odd"]);

    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.listMissingMasters.mockRejectedValueOnce(new Error("db down"));
    repo.listBackfillCandidates.mockResolvedValue([]);
    await s.start({});
    await vi.waitFor(() =>
      expect(logged).toHaveBeenCalledWith(
        "[album-about] run %s aborted:",
        expect.any(String),
        expect.any(Error),
      ),
    );
  });
});
