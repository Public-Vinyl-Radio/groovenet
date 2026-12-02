import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  eval: vi.fn(),
  isEnabled: vi.fn(),
  candidates: vi.fn(),
  isFresh: vi.fn(),
  save: vi.fn(),
  match: vi.fn(),
  storeImage: vi.fn(),
  image: vi.fn(),
  findArtist: vi.fn(),
}));
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => m }));
vi.mock("@/server/repositories/artistOpenDataRepository", () => ({
  artistOpenDataRepository: { isEnabled: m.isEnabled },
}));
vi.mock("../artistProfileService", async () => ({
  ArtistProfileError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
  storeArtistImage: vi.fn(),
  requireProfileArtist: vi.fn(),
}));
import { ArtistContextBackfillService } from "../artistContextBackfillService";
import { OpenDataDisabledError, type OpenDataHttp } from "../openDataHttp";

const http = { requests: 0, image: m.image } as unknown as OpenDataHttp & { requests: number };
const service = () =>
  new ArtistContextBackfillService({
    repo: { isEnabled: m.isEnabled, candidates: m.candidates, isFresh: m.isFresh, save: m.save },
    match: m.match,
    storeImage: m.storeImage,
    findArtist: m.findArtist,
    http: () => http,
  });
const candidate = {
  id: 1,
  name: "Santana",
  discogs_artist_id: "30724",
  is_placeholder: false,
  urls: [],
};
const initial = {
  run_id: "run",
  total: 1,
  processed: 0,
  matched: 0,
  unconfirmed: 0,
  no_match: 0,
  with_summary: 0,
  with_image: 0,
  images_skipped: 0,
  failed: 0,
  requests: 0,
  errors: [] as string[],
  complete: false,
};
const final = () =>
  JSON.parse(m.set.mock.calls.filter((c) => c[0] === "artistcontext:run:run").at(-1)![1]);
const summary = { lang: "en", title: "Santana (band)" };
const commons = {
  download_url: "https://upload.wikimedia.org/x.png",
  source_url: "https://upload.wikimedia.org/x.png",
  file_page_url: "https://commons.wikimedia.org/wiki/File:X.png",
  author: "Columbia Records",
  license: "Public domain",
  license_url: null,
};
beforeEach(() => {
  vi.resetAllMocks();
  http.requests = 0;
  m.set.mockResolvedValue("OK");
  m.get.mockResolvedValue("run");
  m.isEnabled.mockResolvedValue(true);
  m.candidates.mockResolvedValue([]);
  m.isFresh.mockResolvedValue(false);
  m.image.mockResolvedValue(Buffer.from("png"));
  m.storeImage.mockResolvedValue("/uploads/album-covers/artist_x.jpg");
  m.match.mockImplementation(async () => {
    http.requests += 4;
    return { status: "matched", ids: [], summary, image: commons, image_skipped: null };
  });
});

describe("open-data backfill", () => {
  it("refuses to start while open data is off, before taking the lock", async () => {
    m.isEnabled.mockResolvedValue(false);
    await expect(service().start()).rejects.toMatchObject({ status: 409 });
    expect(m.set).not.toHaveBeenCalled();
    expect(m.candidates).not.toHaveBeenCalled();
  });
  it("starts a scoped bounded job, reads it back, and rejects overlaps", async () => {
    const s = service();
    vi.spyOn(s, "execute").mockResolvedValue();
    const run = await s.start({ friend_id: 6, limit: 10 });
    expect(m.candidates).toHaveBeenCalledWith(6, 10, undefined, undefined);
    expect(run).toMatchObject({ total: 0, complete: false });
    m.get.mockResolvedValueOnce(JSON.stringify(run)).mockResolvedValueOnce(run.run_id);
    expect(await s.getRun(run.run_id)).toEqual(run);
    m.get.mockResolvedValueOnce(JSON.stringify(run)).mockResolvedValueOnce(null);
    expect(await s.getRun(run.run_id)).toMatchObject({ complete: true, failed: 1 });
    m.get.mockResolvedValue(null);
    expect(await s.getRun("missing")).toBeNull();
    m.set.mockResolvedValueOnce(null);
    await expect(s.start()).rejects.toMatchObject({ status: 409 });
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
  it("refreshes one artist by slug, even when fresh", async () => {
    const s = service();
    const execute = vi.spyOn(s, "execute").mockResolvedValue();
    m.findArtist.mockResolvedValue({ id: 1271 });
    m.candidates.mockResolvedValue([candidate]);
    await s.start({ artist: "santana" });
    expect(m.findArtist).toHaveBeenCalledWith("santana");
    expect(m.candidates).toHaveBeenCalledWith(undefined, undefined, undefined, 1271);
    expect(execute).toHaveBeenCalledWith(expect.anything(), [candidate], true);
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
    expect(error).toHaveBeenCalledWith("Open-data backfill aborted", expect.any(Error));
  });
  it("matches, stores the Commons image locally with attribution, and counts", async () => {
    await service().execute(initial, [candidate]);
    expect(m.image).toHaveBeenCalledWith(commons.download_url);
    expect(m.storeImage).toHaveBeenCalledWith(Buffer.from("png"));
    expect(m.save).toHaveBeenCalledWith(1, {
      status: "matched",
      ids: [],
      summary,
      image: {
        source_url: commons.source_url,
        file_page_url: commons.file_page_url,
        author: "Columbia Records",
        license: "Public domain",
        license_url: null,
        url: "/uploads/album-covers/artist_x.jpg",
      },
    });
    expect(final()).toMatchObject({
      processed: 1,
      matched: 1,
      with_summary: 1,
      with_image: 1,
      requests: 4,
      complete: true,
    });
  });
  it("counts unconfirmed, no-match and licence skips without downloading", async () => {
    m.match
      .mockResolvedValueOnce({
        status: "unconfirmed",
        ids: [],
        summary: null,
        image: null,
        image_skipped: null,
      })
      .mockResolvedValueOnce({
        status: "disambiguation",
        ids: [],
        summary: null,
        image: null,
        image_skipped: "Licence not allowed: gfdl",
      });
    await service().execute(initial, [candidate, { ...candidate, id: 2 }]);
    expect(m.image).not.toHaveBeenCalled();
    expect(final()).toMatchObject({ unconfirmed: 1, no_match: 1, images_skipped: 1 });
  });
  it("skips placeholders and artists matched since selection", async () => {
    m.isFresh.mockResolvedValue(true);
    await service().execute(initial, [{ ...candidate, name: "Various" }, candidate]);
    expect(m.match).not.toHaveBeenCalled();
    expect(final().processed).toBe(0);
  });
  it("leaves failures retryable with bounded errors", async () => {
    m.match.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce("odd");
    await service().execute(initial, [candidate, { ...candidate, id: 2 }]);
    expect(m.save).not.toHaveBeenCalled();
    expect(final()).toMatchObject({ failed: 2, errors: ["1: offline", "2: odd"] });
    m.match.mockRejectedValue(new Error("offline"));
    await service().execute({ ...initial, errors: Array(50).fill("old") }, [candidate]);
    expect(final().errors).toHaveLength(50);
  });
  it("stops at once when open data is turned off mid-run", async () => {
    m.match.mockRejectedValueOnce(new OpenDataDisabledError());
    await service().execute(initial, [candidate, { ...candidate, id: 2 }]);
    expect(m.match).toHaveBeenCalledTimes(1);
    expect(final()).toMatchObject({
      failed: 1,
      errors: ["Open data sources were turned off; stopped"],
      complete: true,
    });
  });
  it("stops if its lease is lost", async () => {
    m.get.mockResolvedValue("other");
    await service().execute(initial, [candidate]);
    expect(final()).toMatchObject({ errors: ["Backfill lease lost"], complete: true });
    m.get.mockRejectedValue("redis down");
    await service().execute(initial, [candidate]);
    expect(final().errors).toEqual(["redis down"]);
  });
  it("renews its lease while running and notices when it is lost", async () => {
    vi.useFakeTimers();
    try {
      let release!: () => void;
      m.match.mockImplementation(
        () =>
          new Promise((resolve) => {
            release = () =>
              resolve({
                status: "no_match",
                ids: [],
                summary: null,
                image: null,
                image_skipped: null,
              });
          }),
      );
      m.eval.mockResolvedValueOnce(0);
      const running = service().execute(initial, [candidate, { ...candidate, id: 2 }]);
      await vi.advanceTimersByTimeAsync(30000);
      release();
      await running;
      expect(final().errors).toEqual(["Backfill lease lost"]);
      m.eval.mockRejectedValueOnce(new Error("redis"));
      const again = service().execute(initial, [candidate, { ...candidate, id: 2 }]);
      await vi.advanceTimersByTimeAsync(30000);
      release();
      await again;
      expect(final().errors).toEqual(["Backfill lease lost"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
