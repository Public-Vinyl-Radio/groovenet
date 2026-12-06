import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const service = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  promote: vi.fn(),
  keep: vi.fn(),
}));
vi.mock("@/server/services/albumPromotionService", () => ({ albumPromotionService: service }));

import { GET as list } from "../route";
import { GET as detail } from "../[id]/route";
import { POST as promote } from "../[id]/promote/route";
import { POST as keep } from "../[id]/keep/route";

const album = (release_id: string, ownership: "owned" | "wanted" | null) => ({
  release_id,
  title: "LP",
  artist: "Band",
  year: null,
  label: null,
  country: null,
  format: null,
  cover_url: null,
  ownership,
});
const promotion = {
  id: 1,
  friend_id: 6,
  master_id: 77,
  status: "pending",
  created_at: "2026-12-01T00:00:00.000Z",
  decided_at: null,
  wanted: album("W", "wanted"),
  owned: album("O", "owned"),
};
const mapping = { pairs: [], unmatched_wanted: [], unmatched_owned: [] };

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (body?: string) =>
  new NextRequest("http://app/api/albums/promotions/1/promote", { method: "POST", body });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/albums/promotions", () => {
  it("lists pending by default", async () => {
    service.list.mockResolvedValue([promotion]);
    const res = await list(
      new NextRequest("http://app/api/albums/promotions?friend_id=6&release_id=W"),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ promotions: [promotion] });
    expect(service.list).toHaveBeenCalledWith({ friend_id: 6, release_id: "W", status: "pending" });
  });

  it("400s a bad query and 500s a failure", async () => {
    expect((await list(new NextRequest("http://app/api/albums/promotions?status=x"))).status).toBe(
      400,
    );
    service.list.mockRejectedValueOnce(new Error("db"));
    const res = await list(new NextRequest("http://app/api/albums/promotions"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db" });
    service.list.mockRejectedValueOnce("odd");
    expect(await (await list(new NextRequest("http://app/api/albums/promotions"))).json()).toEqual({
      error: "Unknown error",
    });
  });
});

describe("GET /api/albums/promotions/{id}", () => {
  const req = new NextRequest("http://app/api/albums/promotions/1");

  it("returns the detail", async () => {
    service.get.mockResolvedValue({ promotion, mapping, wanted_tracks: [], owned_tracks: [] });
    const res = await detail(req, ctx("1"));
    expect(res.status).toBe(200);
    expect((await res.json()).mapping).toEqual(mapping);
    expect(service.get).toHaveBeenCalledWith(1);
  });

  it("400s a bad id, 404s a missing one, 500s a failure", async () => {
    expect((await detail(req, ctx("x"))).status).toBe(400);
    service.get.mockResolvedValueOnce(null);
    expect((await detail(req, ctx("2"))).status).toBe(404);
    service.get.mockRejectedValueOnce(new Error("db"));
    expect((await detail(req, ctx("2"))).status).toBe(500);
    service.get.mockRejectedValueOnce("odd");
    expect(await (await detail(req, ctx("2"))).json()).toEqual({ error: "Unknown error" });
  });
});

describe("POST /api/albums/promotions/{id}/promote", () => {
  const ok = {
    kind: "ok",
    response: { promotion, mapping, result: null, already_promoted: false },
  };

  it("an empty body means no fixes and a real promote", async () => {
    service.promote.mockResolvedValue(ok);
    const res = await promote(post(), ctx("1"));
    expect(res.status).toBe(200);
    expect(service.promote).toHaveBeenCalledWith(1, { pairs: [], dry_run: false });
  });

  it("passes fixes and dry_run through", async () => {
    service.promote.mockResolvedValue(ok);
    const body = JSON.stringify({ pairs: [{ from: "W-A1", to: null }], dry_run: true });
    await promote(post(body), ctx("1"));
    expect(service.promote).toHaveBeenCalledWith(1, {
      pairs: [{ from: "W-A1", to: null }],
      dry_run: true,
    });
  });

  it("400s a bad id, bad JSON or a bad body", async () => {
    expect((await promote(post(), ctx("0"))).status).toBe(400);
    expect((await promote(post("{"), ctx("1"))).status).toBe(400);
    expect((await promote(post('{"pairs":"x"}'), ctx("1"))).status).toBe(400);
    expect(service.promote).not.toHaveBeenCalled();
  });

  it("maps each refusal to a status", async () => {
    const cases: Array<[object, number]> = [
      [{ kind: "not_found" }, 404],
      [{ kind: "kept" }, 409],
      [{ kind: "stale" }, 409],
      [{ kind: "invalid_pairs", message: "W-A1 is mapped twice" }, 400],
    ];
    for (const [outcome, status] of cases) {
      service.promote.mockResolvedValueOnce(outcome);
      expect((await promote(post(), ctx("1"))).status).toBe(status);
    }
    service.promote.mockResolvedValueOnce({ kind: "invalid_pairs", message: "bad" });
    expect(await (await promote(post(), ctx("1"))).json()).toEqual({ error: "bad" });
  });

  it("500s a failure", async () => {
    service.promote.mockRejectedValueOnce(new Error("db"));
    expect((await promote(post(), ctx("1"))).status).toBe(500);
    service.promote.mockRejectedValueOnce("odd");
    expect(await (await promote(post(), ctx("1"))).json()).toEqual({ error: "Unknown error" });
  });
});

describe("POST /api/albums/promotions/{id}/keep", () => {
  const req = new NextRequest("http://app/api/albums/promotions/1/keep", { method: "POST" });

  it("keeps both", async () => {
    service.keep.mockResolvedValue({ kind: "ok", promotion: { ...promotion, status: "kept" } });
    const res = await keep(req, ctx("1"));
    expect(res.status).toBe(200);
    expect((await res.json()).promotion.status).toBe("kept");
  });

  it("400s, 404s, 409s and 500s", async () => {
    expect((await keep(req, ctx("-1"))).status).toBe(400);
    service.keep.mockResolvedValueOnce({ kind: "not_found" });
    expect((await keep(req, ctx("1"))).status).toBe(404);
    service.keep.mockResolvedValueOnce({ kind: "promoted" });
    expect((await keep(req, ctx("1"))).status).toBe(409);
    service.keep.mockRejectedValueOnce(new Error("db"));
    expect((await keep(req, ctx("1"))).status).toBe(500);
    service.keep.mockRejectedValueOnce("odd");
    expect(await (await keep(req, ctx("1"))).json()).toEqual({ error: "Unknown error" });
  });
});
