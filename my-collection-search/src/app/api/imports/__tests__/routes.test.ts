import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  offer: vi.fn(),
  next: vi.fn(),
  result: vi.fn(),
  list: vi.fn(),
  resolve: vi.fn(),
  requestScan: vi.fn(),
}));
vi.mock("@/server/services/importOfferService", () => ({ importOfferService: svc }));

import { POST as offers } from "@/app/api/providers/[id]/offers/route";
import { POST as nextOffers } from "@/app/api/providers/[id]/offers/next/route";
import { POST as offerResult } from "@/app/api/providers/[id]/offers/[offerId]/result/route";
import { GET as list } from "../route";
import { POST as resolve } from "../[id]/route";
import { POST as scan } from "../scan/route";

const json = (body: unknown) =>
  new Request("http://x/api", { method: "POST", body: JSON.stringify(body) });
const bad = new Request("http://x/api", { method: "POST", body: "{nope" });
const params = <T extends object>(p: T) => ({ params: Promise.resolve(p) });
const ok = { ok: true, value: { fine: true } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/providers/{id}/offers", () => {
  it("answers with the service's value or its error status", async () => {
    svc.offer.mockResolvedValue(ok);
    const res = await offers(json({ a: 1 }), params({ id: "watch-folder" }));
    expect(await res.json()).toEqual({ fine: true });
    expect(svc.offer).toHaveBeenCalledWith("watch-folder", { a: 1 });
    svc.offer.mockResolvedValue({ ok: false, status: 409, error: "no library" });
    const refused = await offers(json({}), params({ id: "watch-folder" }));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "no library" });
  });

  it("rejects a bad id, a body that is not JSON and a crash", async () => {
    expect((await offers(json({}), params({ id: "Bad_Id" }))).status).toBe(400);
    expect((await offers(bad, params({ id: "watch-folder" }))).status).toBe(400);
    svc.offer.mockRejectedValue(new Error("db"));
    expect((await offers(json({}), params({ id: "watch-folder" }))).status).toBe(500);
  });
});

describe("POST /api/providers/{id}/offers/next", () => {
  it("answers, rejects a bad id and survives a crash", async () => {
    svc.next.mockResolvedValue(ok);
    expect((await nextOffers(json({}), params({ id: "watch-folder" }))).status).toBe(200);
    expect((await nextOffers(json({}), params({ id: "X" }))).status).toBe(400);
    svc.next.mockRejectedValue(new Error("redis"));
    expect((await nextOffers(json({}), params({ id: "watch-folder" }))).status).toBe(500);
  });
});

describe("POST /api/providers/{id}/offers/{offerId}/result", () => {
  it("passes the offer number and body on", async () => {
    svc.result.mockResolvedValue(ok);
    const req = json({ status: "completed" });
    expect((await offerResult(req, params({ id: "watch-folder", offerId: "12" }))).status).toBe(
      200,
    );
    expect(svc.result).toHaveBeenCalledWith("watch-folder", 12, { status: "completed" }, req);
  });

  it("rejects a bad id or offer number, a non-JSON body and a crash", async () => {
    for (const p of [
      { id: "X", offerId: "1" },
      { id: "watch-folder", offerId: "abc" },
      { id: "watch-folder", offerId: "0" },
    ]) {
      expect((await offerResult(json({}), params(p))).status).toBe(400);
    }
    expect((await offerResult(bad, params({ id: "watch-folder", offerId: "1" }))).status).toBe(400);
    svc.result.mockRejectedValue(new Error("x"));
    expect((await offerResult(json({}), params({ id: "watch-folder", offerId: "1" }))).status).toBe(
      500,
    );
  });
});

describe("GET /api/imports", () => {
  it("lists, and survives a crash", async () => {
    svc.list.mockResolvedValue({ results: [] });
    expect(await (await list()).json()).toEqual({ results: [] });
    svc.list.mockRejectedValue(new Error("db"));
    expect((await list()).status).toBe(500);
  });
});

describe("POST /api/imports/{id}", () => {
  it("settles an import", async () => {
    svc.resolve.mockResolvedValue(ok);
    expect((await resolve(json({ action: "skip" }), params({ id: "5" }))).status).toBe(200);
    expect(svc.resolve).toHaveBeenCalledWith(5, { action: "skip" });
  });

  it("rejects a bad id, a non-JSON body and a crash", async () => {
    expect((await resolve(json({}), params({ id: "x" }))).status).toBe(400);
    expect((await resolve(bad, params({ id: "5" }))).status).toBe(400);
    svc.resolve.mockRejectedValue(new Error("x"));
    expect((await resolve(json({}), params({ id: "5" }))).status).toBe(500);
  });
});

describe("POST /api/imports/scan", () => {
  it("reports whether a provider will scan, and survives a crash", async () => {
    svc.requestScan.mockResolvedValue(true);
    expect(await (await scan()).json()).toEqual({ requested: true });
    svc.requestScan.mockRejectedValue(new Error("redis"));
    expect((await scan()).status).toBe(500);
  });
});
