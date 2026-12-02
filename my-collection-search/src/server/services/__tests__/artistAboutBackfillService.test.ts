import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  set: vi.fn(),
  get: vi.fn(),
  eval: vi.fn(),
  candidates: vi.fn(),
  saveFetched: vi.fn(),
  getProfile: vi.fn(),
  fetchArtist: vi.fn(),
  storeImage: vi.fn(),
  sleep: vi.fn(),
}));
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => m }));
vi.mock("@/server/repositories/artistProfileRepository", () => ({
  artistProfileRepository: { ...m, get: m.getProfile },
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
}));
import { ArtistAboutBackfillService } from "../artistAboutBackfillService";
const service = () =>
  new ArtistAboutBackfillService({
    fetchArtist: m.fetchArtist,
    storeImage: m.storeImage,
    sleep: m.sleep,
  });
const candidate = { id: 1, name: "A", discogs_artist_id: "7", is_placeholder: false };
const initial = {
  run_id: "run",
  total: 1,
  fetched: 0,
  failed: 0,
  with_bio: 0,
  with_image: 0,
  errors: [] as string[],
  complete: false,
};
const final = () =>
  JSON.parse(m.set.mock.calls.filter((c) => c[0] === "artistabout:run:run").at(-1)![1]);
beforeEach(() => {
  vi.resetAllMocks();
  m.set.mockResolvedValue("OK");
  m.get.mockResolvedValue("run");
  m.getProfile.mockResolvedValue(null);
  m.candidates.mockResolvedValue([]);
  m.fetchArtist.mockResolvedValue({ profile: "Bio" });
  m.storeImage.mockResolvedValue("/local");
  m.sleep.mockResolvedValue(undefined);
});
afterEach(() => vi.unstubAllGlobals());
describe("artist backfill", () => {
  it("fetches once, stores raw data, counts and paces each artist", async () => {
    await service().execute(initial, [candidate]);
    expect(m.sleep).toHaveBeenCalledWith(2500);
    expect(m.saveFetched).toHaveBeenCalledWith(1, { profile: "Bio" }, "Bio", null);
    expect(final()).toMatchObject({ fetched: 1, with_bio: 1, complete: true });
  });
  it("skips placeholders and artists fetched since candidate selection", async () => {
    m.getProfile.mockResolvedValue({ fetched_at: new Date() });
    await service().execute(initial, [{ ...candidate, name: "Various" }, candidate]);
    expect(m.fetchArtist).not.toHaveBeenCalled();
  });
  it("caches empty and 404 responses without an image", async () => {
    m.fetchArtist.mockResolvedValue(null);
    await service().execute(initial, [candidate]);
    expect(m.saveFetched).toHaveBeenCalledWith(1, null, null, null);
    expect(final()).toMatchObject({ fetched: 1, with_bio: 0 });
  });
  it("downloads the Discogs image even beside a manual one, into its own slot", async () => {
    m.fetchArtist.mockResolvedValue({
      images: [{ type: "primary", uri: "https://i.discogs.com/x" }],
    });
    const fetch = vi.fn().mockResolvedValue(new Response("bytes"));
    vi.stubGlobal("fetch", fetch);
    await service().execute(initial, [candidate]);
    expect(m.storeImage).toHaveBeenCalledWith(Buffer.from("bytes"));
    expect(final().with_image).toBe(1);
    fetch.mockClear();
    fetch.mockResolvedValue(new Response("bytes"));
    m.getProfile.mockResolvedValue({ image_choice: "manual" });
    await service().execute(initial, [candidate]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    new Response("", { status: 500 }),
    new Response("x", { headers: { "content-length": "9999999" } }),
    new Response(null),
    new Response(new Uint8Array(5 * 1024 * 1024 + 1)),
  ])("leaves failed images retryable", async (response) => {
    m.fetchArtist.mockResolvedValue({
      images: [{ type: "primary", uri: "https://i.discogs.com/x" }],
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await service().execute(initial, [candidate]);
    expect(m.saveFetched).not.toHaveBeenCalled();
    expect(final().failed).toBe(1);
  });
  it("records bounded failures and releases its lease", async () => {
    m.fetchArtist.mockRejectedValue("failed");
    await service().execute({ ...initial, errors: Array(50).fill("old") }, [candidate]);
    expect(final().errors).toHaveLength(50);
    expect(m.eval).toHaveBeenCalledWith(
      expect.stringContaining("del"),
      1,
      "artistabout:lock",
      "run",
    );
    m.fetchArtist.mockRejectedValue(new Error("offline"));
    await service().execute(initial, [candidate]);
    expect(final().errors).toEqual(["1: offline"]);
  });
  it("stops if its lease is lost", async () => {
    m.get.mockResolvedValue("other");
    await service().execute(initial, [candidate]);
    expect(final()).toMatchObject({ failed: 1, errors: ["Backfill lease lost"], complete: true });
    expect(m.fetchArtist).not.toHaveBeenCalled();
  });
  it("starts a scoped bounded background job and reads its counters", async () => {
    const s = service();
    vi.spyOn(s, "execute").mockResolvedValue();
    const result = await s.start({ friend_id: 6, limit: 10 });
    expect(m.candidates).toHaveBeenCalledWith(6, 10);
    expect(result).toMatchObject({ total: 0, complete: false });
    m.get.mockResolvedValueOnce(JSON.stringify(result)).mockResolvedValueOnce(result.run_id);
    expect(await s.getRun(result.run_id)).toEqual(result);
    m.get.mockResolvedValue(null);
    expect(await s.getRun("missing")).toBeNull();
  });
  it("rejects overlapping jobs and releases failed starts", async () => {
    m.set.mockResolvedValueOnce(null);
    await expect(service().start()).rejects.toMatchObject({ status: 409 });
    m.candidates.mockRejectedValue(new Error("db"));
    await expect(service().start()).rejects.toThrow("db");
    expect(m.eval).toHaveBeenCalled();
  });
});

it("reports an interrupted run rather than polling forever after a restart", async () => {
  m.get.mockResolvedValueOnce(JSON.stringify(initial)).mockResolvedValueOnce(null);
  expect(await service().getRun("run")).toMatchObject({
    complete: true,
    failed: 1,
    errors: ["Run interrupted; start a new backfill to resume missing artists"],
  });
});
it.each([1, 0, "error"])("renews leases and stops on renewal failure (%s)", async (renewal) => {
  vi.useFakeTimers();
  try {
    if (renewal === "error") m.eval.mockRejectedValueOnce(new Error("redis")).mockResolvedValue(1);
    else m.eval.mockResolvedValue(renewal);
    m.sleep
      .mockImplementationOnce(() => new Promise((resolve) => setTimeout(resolve, 31000)))
      .mockResolvedValue(undefined);
    const work = service().execute(initial, [candidate, { ...candidate, id: 2 }]);
    await vi.advanceTimersByTimeAsync(31000);
    await work;
    expect(final().fetched).toBe(renewal === 1 ? 2 : 1);
  } finally {
    vi.useRealTimers();
  }
});
it("paces authenticated requests at the existing client rate", async () => {
  vi.stubEnv("DISCOGS_USER_TOKEN", "test-only");
  try {
    await service().execute(initial, [candidate]);
    expect(m.sleep).toHaveBeenCalledWith(1100);
  } finally {
    vi.unstubAllEnvs();
  }
});
it("logs a background abort without rejecting the queued request", async () => {
  const s = service();
  vi.spyOn(s, "execute").mockRejectedValue(new Error("redis write"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  await s.start();
  await Promise.resolve();
  expect(log).toHaveBeenCalledWith("Artist backfill aborted", expect.any(Error));
  log.mockRestore();
});
it("reports non-Error lease read failures", async () => {
  m.get.mockRejectedValue("redis unavailable");
  await service().execute(initial, [candidate]);
  expect(final().errors).toEqual(["redis unavailable"]);
});
it("uses the default paced client without injected sleep", async () => {
  vi.useFakeTimers();
  try {
    const api = await import("../discogsApiClient");
    const fetch = vi
      .spyOn(api, "getArtistDetails")
      .mockResolvedValue({ profile: "Default client" });
    const work = new ArtistAboutBackfillService().execute(initial, [candidate]);
    await vi.advanceTimersByTimeAsync(2500);
    await work;
    expect(fetch).toHaveBeenCalledWith("7");
    fetch.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});
it("records a non-Error fetch failure as a bounded message", async () => {
  m.fetchArtist.mockRejectedValue("offline");
  await service().execute(initial, [candidate]);
  expect(final().errors).toEqual(["1: offline"]);
});
