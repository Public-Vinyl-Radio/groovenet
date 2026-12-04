import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  read: vi.fn(),
  update: vi.fn(),
  settings: vi.fn(),
  setEnabled: vi.fn(),
  start: vi.fn(),
  estimate: vi.fn(),
  getRun: vi.fn(),
  getCurrentUser: vi.fn(),
}));
vi.mock("@/server/services/albumExtractedFactsService", () => ({
  albumExtractedFactsService: {
    read: m.read,
    update: m.update,
    settings: m.settings,
    setEnabled: m.setEnabled,
  },
  AlbumFactsError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/server/services/albumFactsBackfillService", () => ({
  albumFactsBackfillService: { start: m.start, estimate: m.estimate, getRun: m.getRun },
}));
vi.mock("@/server/auth/currentUser", () => ({
  getCurrentUser: m.getCurrentUser,
  hashSecret: vi.fn(),
  newSecret: vi.fn(),
  selectProfile: vi.fn(),
  cookieIdentity: vi.fn(),
}));
import { AlbumFactsError } from "@/server/services/albumExtractedFactsService";
import { GET as getFacts } from "../[releaseId]/extracted-facts/route";
import { PATCH as patchFact } from "../[releaseId]/extracted-facts/[factId]/route";
import { POST as start } from "../extracted-facts/backfill/route";
import { GET as estimate } from "../extracted-facts/backfill/estimate/route";
import { GET as poll } from "../extracted-facts/backfill/[runId]/route";
import { GET as getSettings, PUT as putSettings } from "../../settings/local-model/route";

const album = { params: Promise.resolve({ releaseId: "1065960" }) };
const one = (factId: string) => ({ params: Promise.resolve({ releaseId: "1065960", factId }) });
const facts = {
  release_id: "1065960",
  friend_id: 6,
  extraction_available: true,
  extraction: null,
  facts: [],
};
const run = {
  run_id: "r",
  model: "qwen3.5:9b-q4_K_M",
  total: 1,
  processed: 0,
  unchanged: 0,
  extracted: 0,
  no_input: 0,
  facts: 0,
  dropped: 0,
  failed: 0,
  ms_per_album: null,
  errors: [],
  complete: false,
};
const settings = {
  enabled: false,
  model: "m",
  configured: false,
  unavailable_reason: "OLLAMA_URL is not set",
};
const get = (q = "?friend_id=6") =>
  new NextRequest(`http://local/api/albums/1065960/extracted-facts${q}`);
const patch = (body: string, q = "?friend_id=6") =>
  new NextRequest(`http://local/api/albums/1065960/extracted-facts/3${q}`, {
    method: "PATCH",
    body,
  });
const post = (body: string) => new Request("http://local", { method: "POST", body });

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("extracted facts routes (#1334)", () => {
  it("reads an album's facts", async () => {
    m.read.mockResolvedValue(facts);
    const res = await getFacts(get(), album);
    expect(res.status).toBe(200);
    expect(m.read).toHaveBeenCalledWith("1065960", 6);
    expect((await getFacts(get(""), album)).status).toBe(400);
    m.read.mockRejectedValueOnce(new AlbumFactsError("Album not found", 404));
    expect((await getFacts(get(), album)).status).toBe(404);
    m.read.mockRejectedValueOnce(new Error("db"));
    expect((await getFacts(get(), album)).status).toBe(500);
  });

  it("lets only the owner edit or hide a fact", async () => {
    m.getCurrentUser.mockResolvedValue({ is_owner: false });
    expect((await patchFact(patch('{"hidden":true}'), one("3"))).status).toBe(403);
    expect(m.update).not.toHaveBeenCalled();
    m.getCurrentUser.mockResolvedValue({ is_owner: true });
    m.update.mockResolvedValue(facts);
    expect((await patchFact(patch('{"value":" Bay Area "}'), one("3"))).status).toBe(200);
    expect(m.update).toHaveBeenCalledWith("1065960", 6, 3, { value: "Bay Area" });
    expect((await patchFact(patch("{}"), one("3"))).status).toBe(400);
    expect((await patchFact(patch('{"hidden":true}', ""), one("3"))).status).toBe(400);
    expect((await patchFact(patch('{"hidden":true}'), one("x"))).status).toBe(400);
    expect((await patchFact(patch("{"), one("3"))).status).toBe(400);
    m.update.mockRejectedValueOnce(new AlbumFactsError("Fact not found", 404));
    expect((await patchFact(patch('{"hidden":true}'), one("3"))).status).toBe(404);
    m.update.mockRejectedValueOnce(new Error("db"));
    expect((await patchFact(patch('{"hidden":true}'), one("3"))).status).toBe(500);
  });

  it("estimates, starts and polls a backfill", async () => {
    m.estimate.mockResolvedValue({
      pending: 3,
      model: "m",
      ms_per_album: 9000,
      measured_albums: 4,
      estimated_seconds: 27,
    });
    const est = await estimate(new NextRequest("http://local/x?friend_id=6&limit=3&force=true"));
    expect(est.status).toBe(200);
    expect(m.estimate).toHaveBeenCalledWith({ friend_id: 6, limit: 3, force: true });
    expect((await estimate(new NextRequest("http://local/x?release_id=1"))).status).toBe(400);
    m.estimate.mockRejectedValueOnce(new AlbumFactsError("off", 409));
    expect((await estimate(new NextRequest("http://local/x"))).status).toBe(409);
    m.estimate.mockRejectedValueOnce(new Error("db"));
    expect((await estimate(new NextRequest("http://local/x"))).status).toBe(500);

    m.start.mockResolvedValue(run);
    expect((await start(post('{"friend_id":6,"limit":2}'))).status).toBe(202);
    expect((await start(post(""))).status).toBe(202);
    expect((await start(post('{"release_id":"1"}'))).status).toBe(400);
    expect((await start(post("{"))).status).toBe(400);
    m.start.mockRejectedValueOnce(new AlbumFactsError("Local-model extraction is off", 409));
    expect((await start(post("{}"))).status).toBe(409);
    m.start.mockRejectedValueOnce(new Error(""));
    const failed = await start(post("{}"));
    expect([failed.status, (await failed.json()).error]).toEqual([500, "Failed to start backfill"]);
    m.start.mockRejectedValueOnce("odd");
    expect((await start(post("{}"))).status).toBe(500);

    const runId = { params: Promise.resolve({ runId: "r" }) };
    m.getRun.mockResolvedValueOnce(run);
    expect((await poll(new Request("http://local"), runId)).status).toBe(200);
    m.getRun.mockResolvedValueOnce(null);
    expect((await poll(new Request("http://local"), runId)).status).toBe(404);
    m.getRun.mockRejectedValueOnce(new Error("redis"));
    expect((await poll(new Request("http://local"), runId)).status).toBe(500);
  });

  it("reads the setting, and lets only the owner switch it", async () => {
    m.settings.mockResolvedValue(settings);
    expect(await (await getSettings()).json()).toEqual(settings);
    m.settings.mockRejectedValueOnce(new Error("db"));
    expect((await getSettings()).status).toBe(500);
    const req = (body: string) =>
      new NextRequest("http://local/api/settings/local-model", { method: "PUT", body });
    m.getCurrentUser.mockResolvedValue({ id: 2, is_owner: false });
    expect((await putSettings(req('{"enabled":true}'))).status).toBe(403);
    expect(m.setEnabled).not.toHaveBeenCalled();
    m.getCurrentUser.mockResolvedValue({ id: 1, is_owner: true });
    m.setEnabled.mockResolvedValue({ ...settings, enabled: true });
    expect((await (await putSettings(req('{"enabled":true}'))).json()).enabled).toBe(true);
    expect((await putSettings(req('{"enabled":1}'))).status).toBe(400);
  });
});
