import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  eval: vi.fn(),
  isEnabled: vi.fn(),
  candidates: vi.fn(),
  countWithoutArtist: vi.fn(),
  isFresh: vi.fn(),
  save: vi.fn(),
  keyFor: vi.fn(),
  match: vi.fn(),
}));
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => m }));
vi.mock("@/server/repositories/artistOpenDataRepository", () => ({
  artistOpenDataRepository: { isEnabled: m.isEnabled },
}));
vi.mock("@/server/repositories/albumOpenDataRepository", () => ({
  albumOpenDataRepository: {},
}));
import { AlbumContextBackfillService } from "../albumContextBackfillService";
import { OpenDataDisabledError, type OpenDataHttp } from "../openDataHttp";

const http = { requests: 0 } as unknown as OpenDataHttp & { requests: number };
const service = () =>
  new AlbumContextBackfillService({
    repo: {
      candidates: m.candidates,
      countWithoutArtist: m.countWithoutArtist,
      isFresh: m.isFresh,
      save: m.save,
      keyFor: m.keyFor,
    },
    isEnabled: m.isEnabled,
    match: m.match,
    http: () => http,
  });
const candidate = {
  key: { kind: "master" as const, id: 31598 },
  title: "Abraxas",
  master_id: 31598,
  artist_wikidata: ["Q873384"],
};
const other = { ...candidate, key: { kind: "release" as const, id: 737224 }, master_id: null };
const initial = {
  run_id: "run",
  total: 1,
  processed: 0,
  matched: 0,
  unconfirmed: 0,
  no_match: 0,
  with_summary: 0,
  skipped_no_artist: 0,
  failed: 0,
  requests: 0,
  errors: [] as string[],
  complete: false,
};
const final = () =>
  JSON.parse(m.set.mock.calls.filter((c) => c[0] === "albumcontext:run:run").at(-1)![1]);
const summary = { lang: "en", title: "Abraxas (album)" };

beforeEach(() => {
  vi.resetAllMocks();
  http.requests = 0;
  m.set.mockResolvedValue("OK");
  m.get.mockResolvedValue("run");
  m.isEnabled.mockResolvedValue(true);
  m.candidates.mockResolvedValue([]);
  m.countWithoutArtist.mockResolvedValue(0);
  m.isFresh.mockResolvedValue(false);
  m.match.mockImplementation(async () => {
    http.requests += 2;
    return { status: "matched", ids: [], summary, reason: "" };
  });
});

describe("album open-data backfill", () => {
  it("refuses to start while open data is off, before taking the lock", async () => {
    m.isEnabled.mockResolvedValue(false);
    await expect(service().start()).rejects.toMatchObject({
      status: 409,
      message: "Open data sources are off. Turn them on in Settings → Open data first.",
    });
    expect(m.set).not.toHaveBeenCalled();
    expect(m.candidates).not.toHaveBeenCalled();
  });
  it("starts a scoped bounded job with the skipped count, reads it back, and rejects overlaps", async () => {
    const s = service();
    vi.spyOn(s, "execute").mockResolvedValue();
    m.countWithoutArtist.mockResolvedValue(7);
    const run = await s.start({ friend_id: 6, limit: 10 });
    expect(m.candidates).toHaveBeenCalledWith({ friendId: 6, releaseId: undefined, limit: 10 });
    expect(m.countWithoutArtist).toHaveBeenCalledWith({ friendId: 6, releaseId: undefined });
    expect(run).toMatchObject({ total: 0, skipped_no_artist: 7, complete: false });
    expect(m.set).toHaveBeenCalledWith("artistcontext:lock", run.run_id, "EX", 120, "NX");
    m.get.mockResolvedValueOnce(JSON.stringify(run)).mockResolvedValueOnce(run.run_id);
    expect(await s.getRun(run.run_id)).toEqual(run);
    m.get.mockResolvedValueOnce(JSON.stringify(run)).mockResolvedValueOnce(null);
    expect(await s.getRun(run.run_id)).toMatchObject({ complete: true, failed: 1 });
    m.get.mockResolvedValue(null);
    expect(await s.getRun("missing")).toBeNull();
    m.set.mockResolvedValueOnce(null);
    await expect(s.start()).rejects.toMatchObject({
      status: 409,
      message: "An open-data backfill is already running",
    });
    m.set.mockResolvedValue("OK");
    m.candidates.mockRejectedValueOnce(new Error("db"));
    await expect(s.start()).rejects.toThrow("db");
    expect(m.eval).toHaveBeenCalledWith(
      expect.stringContaining("del"),
      1,
      "artistcontext:lock",
      expect.any(String),
    );
  });
  it("refreshes one album by release ID, even when fresh, and 404s an unknown one", async () => {
    const s = service();
    const execute = vi.spyOn(s, "execute").mockResolvedValue();
    m.keyFor.mockResolvedValueOnce(candidate.key);
    m.candidates.mockResolvedValue([candidate]);
    await s.start({ friend_id: 6, release_id: "1065960" });
    expect(m.keyFor).toHaveBeenCalledWith("1065960", 6);
    expect(execute).toHaveBeenCalledWith(expect.anything(), [candidate], true);
    m.keyFor.mockResolvedValueOnce(undefined);
    await expect(s.start({ friend_id: 6, release_id: "x" })).rejects.toMatchObject({
      status: 404,
    });
    execute.mockRestore();
    m.isFresh.mockResolvedValue(true);
    await service().execute(initial, [candidate], true);
    expect(m.isFresh).not.toHaveBeenCalled();
    expect(m.match).toHaveBeenCalledTimes(1);
  });
  it("logs an execution that aborts in the background", async () => {
    const s = service();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(s, "execute").mockRejectedValue(new Error("boom"));
    await s.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(error).toHaveBeenCalledWith("Album open-data backfill aborted", expect.any(Error));
  });
  it("matches, saves by key, shares one discography cache, and counts", async () => {
    m.match
      .mockImplementationOnce(async () => {
        http.requests += 4;
        return { status: "matched", ids: [], summary, reason: "" };
      })
      .mockResolvedValueOnce({ status: "unconfirmed", ids: [], summary: null, reason: "" })
      .mockResolvedValueOnce({ status: "no_match", ids: [], summary: null, reason: "" });
    await service().execute({ ...initial, total: 3 }, [candidate, other, candidate]);
    expect(m.save).toHaveBeenNthCalledWith(1, candidate.key, {
      status: "matched",
      ids: [],
      summary,
    });
    expect(m.save).toHaveBeenNthCalledWith(
      2,
      other.key,
      expect.objectContaining({ summary: null }),
    );
    const caches = m.match.mock.calls.map((c) => c[2]);
    expect(caches[0]).toBeInstanceOf(Map);
    expect(caches[1]).toBe(caches[0]);
    expect(final()).toMatchObject({
      processed: 3,
      matched: 1,
      unconfirmed: 1,
      no_match: 1,
      with_summary: 1,
      requests: 4,
      complete: true,
    });
  });
  it("skips works matched since selection", async () => {
    m.isFresh.mockResolvedValue(true);
    await service().execute(initial, [candidate]);
    expect(m.match).not.toHaveBeenCalled();
    expect(final().processed).toBe(0);
  });
  it("leaves failures retryable with bounded errors", async () => {
    m.match.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce("odd");
    await service().execute(initial, [candidate, other]);
    expect(m.save).not.toHaveBeenCalled();
    expect(final()).toMatchObject({
      failed: 2,
      errors: ["master 31598: offline", "release 737224: odd"],
    });
    m.match.mockRejectedValue(new Error("offline"));
    await service().execute({ ...initial, errors: Array(50).fill("old") }, [candidate]);
    expect(final().errors).toHaveLength(50);
  });
  it("stops at once when open data is turned off mid-run", async () => {
    m.match.mockRejectedValueOnce(new OpenDataDisabledError());
    await service().execute(initial, [candidate, other]);
    expect(m.match).toHaveBeenCalledTimes(1);
    expect(final()).toMatchObject({
      failed: 1,
      errors: ["Open data sources were turned off; stopped"],
      complete: true,
    });
  });
  it("builds a real OpenDataHttp by default", async () => {
    await new AlbumContextBackfillService().execute(initial, []);
    expect(final()).toMatchObject({ requests: 0, complete: true });
  });
  it("stops if its lease is lost", async () => {
    m.get.mockResolvedValue("other");
    await service().execute(initial, [candidate]);
    expect(final()).toMatchObject({ errors: ["Backfill lease lost"], complete: true });
    m.get.mockRejectedValue("redis down");
    await service().execute(initial, [candidate]);
    expect(final().errors).toEqual(["redis down"]);
  });
});
