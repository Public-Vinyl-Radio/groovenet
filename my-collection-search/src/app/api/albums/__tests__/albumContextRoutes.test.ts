import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const m = vi.hoisted(() => ({
  getAlbumContext: vi.fn(),
  setAlbumWikipediaHidden: vi.fn(),
  start: vi.fn(),
  getRun: vi.fn(),
  getCurrentUser: vi.fn(),
}));
vi.mock("@/server/services/albumOpenDataService", () => ({
  getAlbumContext: m.getAlbumContext,
  setAlbumWikipediaHidden: m.setAlbumWikipediaHidden,
  AlbumContextError: class extends Error {
    constructor(
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));
vi.mock("@/server/services/albumContextBackfillService", () => ({
  albumContextBackfillService: { start: m.start, getRun: m.getRun },
}));
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser: m.getCurrentUser }));
import { AlbumContextError } from "@/server/services/albumOpenDataService";
import { GET as getContext } from "../[releaseId]/context/route";
import { PATCH as patchWiki } from "../[releaseId]/wikipedia/route";
import { POST as start } from "../context/backfill/route";
import { GET as poll } from "../context/backfill/[runId]/route";

const album = { params: Promise.resolve({ releaseId: "1065960" }) };
const url = (path: string) => `http://local/api/albums/1065960/${path}`;
const context = {
  release_id: "1065960",
  friend_id: 6,
  key: { kind: "master", id: 31598 },
  status: "matched",
  fetched_at: null,
  wikipedia: null,
  external_ids: [],
  bandcamp: [],
};
const run = {
  run_id: "r",
  total: 0,
  processed: 0,
  matched: 0,
  unconfirmed: 0,
  no_match: 0,
  with_summary: 0,
  skipped_no_artist: 0,
  failed: 0,
  requests: 0,
  errors: [],
  complete: true,
};
const patch = (body: string, query = "?friend_id=6") =>
  new NextRequest(url(`wikipedia${query}`), { method: "PATCH", body });
const post = (body: string) => new Request("http://local", { method: "POST", body });

beforeEach(() => {
  vi.resetAllMocks();
  m.getAlbumContext.mockResolvedValue(context);
  m.setAlbumWikipediaHidden.mockResolvedValue(context);
  m.start.mockResolvedValue(run);
  m.getRun.mockResolvedValue(run);
  m.getCurrentUser.mockResolvedValue({ id: 1, is_owner: true });
});

describe("GET /api/albums/{releaseId}/context", () => {
  it("returns stored context for one library's album", async () => {
    const res = await getContext(new NextRequest(url("context?friend_id=6")), album);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(context);
    expect(m.getAlbumContext).toHaveBeenCalledWith("1065960", 6);
  });
  it("needs friend_id, 404s a missing album and 500s anything else", async () => {
    expect((await getContext(new NextRequest(url("context")), album)).status).toBe(400);
    m.getAlbumContext.mockRejectedValueOnce(new AlbumContextError("Album not found", 404));
    expect((await getContext(new NextRequest(url("context?friend_id=6")), album)).status).toBe(404);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    m.getAlbumContext.mockRejectedValueOnce(new Error("db"));
    const res = await getContext(new NextRequest(url("context?friend_id=6")), album);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to load album context" });
    error.mockRestore();
  });
});

describe("PATCH /api/albums/{releaseId}/wikipedia", () => {
  it("lets the owner hide the summary", async () => {
    const res = await patchWiki(patch('{"hidden":true}'), album);
    expect(res.status).toBe(200);
    expect(m.setAlbumWikipediaHidden).toHaveBeenCalledWith("1065960", 6, true);
  });
  it("refuses another profile, because the summary is shared by every library", async () => {
    m.getCurrentUser.mockResolvedValueOnce({ id: 2, is_owner: false });
    expect((await patchWiki(patch('{"hidden":true}'), album)).status).toBe(403);
    m.getCurrentUser.mockResolvedValueOnce(null);
    expect((await patchWiki(patch('{"hidden":true}'), album)).status).toBe(403);
    expect(m.setAlbumWikipediaHidden).not.toHaveBeenCalled();
  });
  it("rejects bad input and maps errors", async () => {
    expect((await patchWiki(patch('{"hidden":"yes"}'), album)).status).toBe(400);
    expect((await patchWiki(patch('{"hidden":true}', ""), album)).status).toBe(400);
    expect((await patchWiki(patch("{"), album)).status).toBe(400);
    m.setAlbumWikipediaHidden.mockRejectedValueOnce(new AlbumContextError("none", 404));
    expect((await patchWiki(patch('{"hidden":true}'), album)).status).toBe(404);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    m.setAlbumWikipediaHidden.mockRejectedValueOnce(new Error("db"));
    expect((await patchWiki(patch('{"hidden":true}'), album)).status).toBe(500);
    error.mockRestore();
  });
});

describe("album context backfill routes", () => {
  it("starts a run and reads its progress", async () => {
    const res = await start(post('{"friend_id":6,"limit":10}'));
    expect(res.status).toBe(202);
    expect(m.start).toHaveBeenCalledWith({ friend_id: 6, limit: 10 });
    expect((await start(post(""))).status).toBe(202);
    expect(m.start).toHaveBeenLastCalledWith({});
    const polled = await poll(new Request("http://local"), {
      params: Promise.resolve({ runId: "r" }),
    });
    expect(await polled.json()).toEqual(run);
  });
  it("rejects bad requests, passes on 409 while off, and 500s the rest", async () => {
    expect((await start(post('{"limit":0}'))).status).toBe(400);
    expect((await start(post('{"release_id":"1"}'))).status).toBe(400);
    expect((await start(post("{"))).status).toBe(400);
    m.start.mockRejectedValueOnce(new AlbumContextError("Open data sources are off", 409));
    const off = await start(post("{}"));
    expect(off.status).toBe(409);
    expect(await off.json()).toEqual({ error: "Open data sources are off" });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    m.start.mockRejectedValueOnce("boom");
    expect((await start(post("{}"))).status).toBe(500);
    m.start.mockRejectedValueOnce(new Error(""));
    expect(await (await start(post("{}"))).json()).toEqual({ error: "Failed to start backfill" });
    m.getRun.mockResolvedValueOnce(null);
    const ctx = { params: Promise.resolve({ runId: "x" }) };
    expect((await poll(new Request("http://local"), ctx)).status).toBe(404);
    m.getRun.mockRejectedValueOnce(new Error("redis"));
    expect((await poll(new Request("http://local"), ctx)).status).toBe(500);
    error.mockRestore();
  });
});
