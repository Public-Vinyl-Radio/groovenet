import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ describe: vi.fn(), save: vi.fn() }));
vi.mock("@/server/services/providerSettingsService", () => ({
  providerSettingsService: service,
}));

import { GET, PUT } from "../route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (id: string, query = "?friend_id=2") =>
  GET(new Request(`http://x/api/providers/${id}/settings${query}`), ctx(id));
const put = (id: string, body: string) =>
  PUT(new Request(`http://x/api/providers/${id}/settings`, { method: "PUT", body }), ctx(id));

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/providers/{id}/settings (#1724)", () => {
  it("returns the form for a library", async () => {
    service.describe.mockResolvedValue({ provider_id: "yt-dlp", friend_id: 2 });
    const res = await get("yt-dlp");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ provider_id: "yt-dlp", friend_id: 2 });
    expect(service.describe).toHaveBeenCalledWith("yt-dlp", 2);
  });

  it("rejects a bad id and a bad friend_id", async () => {
    expect((await get("Bad_ID")).status).toBe(400);
    expect((await get("yt-dlp", "")).status).toBe(400);
    expect((await get("yt-dlp", "?friend_id=-1")).status).toBe(400);
  });

  it("answers 404 for a provider without settings and 500 on failure", async () => {
    service.describe.mockResolvedValueOnce(null);
    expect((await get("yt-dlp")).status).toBe(404);
    service.describe.mockRejectedValueOnce(new Error("db"));
    expect((await get("yt-dlp")).status).toBe(500);
  });
});

describe("PUT /api/providers/{id}/settings (#1724)", () => {
  it("saves the values and returns the refreshed form", async () => {
    service.save.mockResolvedValue({ a: 1 });
    service.describe.mockResolvedValue({ values: { a: 1 } });
    const res = await put("yt-dlp", '{"friend_id":2,"values":{"a":1}}');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ values: { a: 1 } });
    expect(service.save).toHaveBeenCalledWith("yt-dlp", 2, { a: 1 });
  });

  it("rejects a bad id and a bad body", async () => {
    expect((await put("Bad_ID", "{}")).status).toBe(400);
    expect((await put("yt-dlp", "nope")).status).toBe(400);
    expect((await put("yt-dlp", '{"friend_id":0,"values":{}}')).status).toBe(400);
  });

  it("answers 404 without a schema and 500 on failure", async () => {
    service.save.mockResolvedValueOnce(null);
    expect((await put("yt-dlp", '{"friend_id":2,"values":{}}')).status).toBe(404);
    service.save.mockRejectedValueOnce(new Error("db"));
    expect((await put("yt-dlp", '{"friend_id":2,"values":{}}')).status).toBe(500);
  });
});
