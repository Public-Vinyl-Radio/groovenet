import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  chooseArtistImage: vi.fn(),
  setArtistWikipediaHidden: vi.fn(),
  start: vi.fn(),
  getRun: vi.fn(),
  isEnabled: vi.fn(),
  setEnabled: vi.fn(),
  getCurrentUser: vi.fn(),
}));
vi.mock("@/server/services/artistProfileService", () => ({
  chooseArtistImage: m.chooseArtistImage,
  setArtistWikipediaHidden: m.setArtistWikipediaHidden,
  ArtistProfileError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/server/services/artistContextBackfillService", () => ({
  artistContextBackfillService: { start: m.start, getRun: m.getRun },
}));
vi.mock("@/server/repositories/artistOpenDataRepository", () => ({
  artistOpenDataRepository: { isEnabled: m.isEnabled, setEnabled: m.setEnabled },
}));
vi.mock("@/server/auth/currentUser", () => ({
  getCurrentUser: m.getCurrentUser,
  hashSecret: vi.fn(),
  newSecret: vi.fn(),
  selectProfile: vi.fn(),
  cookieIdentity: vi.fn(),
}));
import { ArtistProfileError } from "@/server/services/artistProfileService";
import { PUT as choose } from "../[slug]/image/choice/route";
import { PATCH as wiki } from "../[slug]/wikipedia/route";
import { POST as start } from "../context/backfill/route";
import { GET as poll } from "../context/backfill/[runId]/route";
import { GET as getSettings, PUT as putSettings } from "../../settings/open-data/route";

const ctx = { params: Promise.resolve({ slug: "santana" }) };
const req = (body: string, method = "PUT") => new Request("http://local", { method, body });
const run = {
  run_id: "r",
  total: 0,
  processed: 0,
  matched: 0,
  unconfirmed: 0,
  no_match: 0,
  with_summary: 0,
  with_image: 0,
  images_skipped: 0,
  failed: 0,
  requests: 0,
  errors: [],
  complete: true,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("image choice route", () => {
  it("validates, stores and maps errors", async () => {
    m.chooseArtistImage.mockResolvedValue({ image_choice: "commons" });
    expect((await choose(req('{"choice":"commons"}'), ctx)).status).toBe(200);
    expect(m.chooseArtistImage).toHaveBeenCalledWith("santana", "commons");
    expect((await choose(req('{"choice":"bandcamp"}'), ctx)).status).toBe(400);
    expect((await choose(req("{"), ctx)).status).toBe(400);
    m.chooseArtistImage.mockRejectedValueOnce(new ArtistProfileError("No discogs image", 400));
    expect((await choose(req('{"choice":"discogs"}'), ctx)).status).toBe(400);
    m.chooseArtistImage.mockRejectedValueOnce("db");
    const failed = await choose(req('{"choice":null}'), ctx);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Failed to choose image" });
  });
});

describe("Wikipedia visibility route", () => {
  it("validates, stores and maps errors", async () => {
    m.setArtistWikipediaHidden.mockResolvedValue({});
    expect((await wiki(req('{"hidden":true}', "PATCH"), ctx)).status).toBe(200);
    expect(m.setArtistWikipediaHidden).toHaveBeenCalledWith("santana", true);
    expect((await wiki(req('{"hidden":"yes"}', "PATCH"), ctx)).status).toBe(400);
    expect((await wiki(req("x", "PATCH"), ctx)).status).toBe(400);
    m.setArtistWikipediaHidden.mockRejectedValueOnce(new ArtistProfileError("No summary", 404));
    expect((await wiki(req('{"hidden":false}', "PATCH"), ctx)).status).toBe(404);
    m.setArtistWikipediaHidden.mockRejectedValueOnce(new Error("db"));
    expect((await wiki(req('{"hidden":false}', "PATCH"), ctx)).status).toBe(500);
    m.setArtistWikipediaHidden.mockRejectedValueOnce("db");
    expect(await (await wiki(req('{"hidden":false}', "PATCH"), ctx)).json()).toEqual({
      error: "Failed to update Wikipedia summary",
    });
  });
});

describe("open-data backfill routes", () => {
  it("starts with 202, refuses with 409 while off, validates", async () => {
    m.start.mockResolvedValue(run);
    expect((await start(new Request("http://local", { method: "POST" }))).status).toBe(202);
    expect(m.start).toHaveBeenCalledWith({});
    expect(
      (await start(new Request("http://local", { method: "POST", body: '{"limit":0}' }))).status,
    ).toBe(400);
    expect((await start(new Request("http://local", { method: "POST", body: "{" }))).status).toBe(
      400,
    );
    m.start.mockRejectedValueOnce(new ArtistProfileError("Open data sources are off", 409));
    const off = await start(new Request("http://local", { method: "POST", body: "{}" }));
    expect(off.status).toBe(409);
    expect(console.error).not.toHaveBeenCalled();
    m.start.mockRejectedValueOnce(new Error(""));
    expect(await (await start(new Request("http://local", { method: "POST" }))).json()).toEqual({
      error: "Failed to start backfill",
    });
    m.start.mockRejectedValueOnce("odd");
    expect((await start(new Request("http://local", { method: "POST" }))).status).toBe(500);
  });
  it("polls a run", async () => {
    const params = { params: Promise.resolve({ runId: "r" }) };
    m.getRun.mockResolvedValueOnce(run);
    expect(await (await poll(new Request("http://local"), params)).json()).toEqual(run);
    m.getRun.mockResolvedValueOnce(null);
    expect((await poll(new Request("http://local"), params)).status).toBe(404);
    m.getRun.mockRejectedValueOnce(new Error("redis"));
    expect((await poll(new Request("http://local"), params)).status).toBe(500);
  });
});

describe("open-data settings route", () => {
  it("reads the setting with the sites it contacts", async () => {
    m.isEnabled.mockResolvedValue(false);
    const body = await (await getSettings()).json();
    expect(body.enabled).toBe(false);
    expect(body.sites.map((s: { name: string }) => s.name)).toEqual([
      "Wikipedia",
      "Wikidata",
      "Wikimedia Commons",
      "MusicBrainz",
    ]);
    m.isEnabled.mockRejectedValueOnce(new Error("db"));
    expect((await getSettings()).status).toBe(500);
  });
  it("lets only the owner switch it", async () => {
    m.getCurrentUser.mockResolvedValue({ id: 2, is_owner: false });
    expect((await putSettings(req('{"enabled":true}'))).status).toBe(403);
    expect(m.setEnabled).not.toHaveBeenCalled();
    m.getCurrentUser.mockResolvedValue({ id: 1, is_owner: true });
    m.setEnabled.mockResolvedValue(true);
    const ok = await putSettings(req('{"enabled":true}'));
    expect(ok.status).toBe(200);
    expect((await ok.json()).enabled).toBe(true);
    expect((await putSettings(req('{"enabled":1}'))).status).toBe(400);
  });
});
