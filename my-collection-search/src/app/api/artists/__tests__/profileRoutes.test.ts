import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  requireProfileArtist: vi.fn(),
  getArtistAbout: vi.fn(),
  uploadArtistImage: vi.fn(),
  saveBio: vi.fn(),
  start: vi.fn(),
  getRun: vi.fn(),
}));
vi.mock("@/server/services/artistProfileService", () => ({
  ...m,
  ArtistProfileError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/server/repositories/artistProfileRepository", () => ({ artistProfileRepository: m }));
vi.mock("@/server/services/artistAboutBackfillService", () => ({ artistAboutBackfillService: m }));
import { ArtistProfileError } from "@/server/services/artistProfileService";
import { PATCH } from "../[slug]/about/route";
import { POST as upload } from "../[slug]/image/route";
import { POST as start } from "../about/backfill/route";
import { GET as poll } from "../about/backfill/[runId]/route";
const ctx = { params: Promise.resolve({ slug: "artist" }) };
const run = {
  run_id: "r",
  total: 0,
  fetched: 0,
  failed: 0,
  with_bio: 0,
  with_image: 0,
  errors: [],
  complete: true,
};
const req = (body: string) => new Request("http://local", { method: "PATCH", body });
beforeEach(() => {
  vi.resetAllMocks();
  m.requireProfileArtist.mockResolvedValue({ id: 4, discogs_artist_id: "7" });
  m.getArtistAbout.mockResolvedValue({ bio: "manual" });
  m.start.mockResolvedValue(run);
  m.getRun.mockResolvedValue(run);
});
describe("artist profile routes", () => {
  it("edits and intentionally clears the bio", async () => {
    expect((await PATCH(req('{"bio":" hello "}'), ctx)).status).toBe(200);
    expect(m.saveBio).toHaveBeenCalledWith(4, "hello");
    expect(await (await PATCH(req('{"bio":""}'), ctx)).json()).toEqual({ bio: "manual" });
  });
  it.each(["{", "{}", '{"bio":2}', '{"bio":"x","extra":1}'])(
    "rejects invalid edit %s",
    async (body) => {
      expect((await PATCH(req(body), ctx)).status).toBe(400);
    },
  );
  it("reports missing, placeholder and failed bio writes", async () => {
    m.requireProfileArtist.mockRejectedValueOnce(new ArtistProfileError("missing", 404));
    expect((await PATCH(req('{"bio":"x"}'), ctx)).status).toBe(404);
    m.saveBio.mockRejectedValueOnce("db");
    expect((await PATCH(req('{"bio":"x"}'), ctx)).status).toBe(500);
    m.saveBio.mockRejectedValueOnce(new Error("db"));
    expect(await (await PATCH(req('{"bio":"x"}'), ctx)).json()).toEqual({ error: "db" });
  });
  it("accepts an image file and rejects missing file", async () => {
    const form = new FormData();
    form.set("file", new File(["png"], "a.png", { type: "image/png" }));
    m.uploadArtistImage.mockResolvedValue({ image_url: "/local" });
    expect(
      (await upload(new Request("http://local", { method: "POST", body: form }), ctx)).status,
    ).toBe(200);
    expect(
      (await upload(new Request("http://local", { method: "POST", body: new FormData() }), ctx))
        .status,
    ).toBe(400);
    m.uploadArtistImage.mockRejectedValueOnce(new ArtistProfileError("bad", 400));
    expect(
      (await upload(new Request("http://local", { method: "POST", body: form }), ctx)).status,
    ).toBe(400);
    m.uploadArtistImage.mockRejectedValueOnce("failed");
    expect(
      (await upload(new Request("http://local", { method: "POST", body: form }), ctx)).status,
    ).toBe(500);
  });
  it("starts a scoped run and supports an empty request", async () => {
    expect(
      (
        await start(
          new Request("http://local", { method: "POST", body: '{"friend_id":6,"limit":10}' }),
        )
      ).status,
    ).toBe(202);
    expect(m.start).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect((await start(new Request("http://local", { method: "POST" }))).status).toBe(202);
    expect((await start(req('{"limit":0}'))).status).toBe(400);
    expect((await start(req("{"))).status).toBe(400);
    m.start.mockRejectedValueOnce(new ArtistProfileError("busy", 409));
    expect((await start(req("{}"))).status).toBe(409);
    m.start.mockRejectedValueOnce("bad");
    expect((await start(req("{}"))).status).toBe(500);
  });
  it("reads counters and handles missing/failed runs", async () => {
    const context = { params: Promise.resolve({ runId: "r" }) };
    expect(await (await poll(req(""), context)).json()).toEqual(run);
    m.getRun.mockResolvedValueOnce(null);
    expect((await poll(req(""), context)).status).toBe(404);
    m.getRun.mockRejectedValueOnce("bad");
    expect((await poll(req(""), context)).status).toBe(500);
  });
});
it("provides a fallback message for an empty backfill error", async () => {
  m.start.mockRejectedValueOnce(new Error(""));
  expect(await (await start(req("{}"))).json()).toEqual({ error: "Failed to start backfill" });
});
it("reports Error instances and empty error messages when reading progress", async () => {
  const context = { params: Promise.resolve({ runId: "r" }) };
  m.getRun.mockRejectedValueOnce(new Error("redis"));
  expect(await (await poll(req(""), context)).json()).toEqual({ error: "redis" });
  m.getRun.mockRejectedValueOnce(new Error(""));
  expect(await (await poll(req(""), context)).json()).toEqual({
    error: "Failed to read backfill run",
  });
});
