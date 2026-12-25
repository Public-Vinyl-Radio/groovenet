import { beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ heartbeat: vi.fn(), list: vi.fn() }));
vi.mock("@/server/services/providerRegistryService", () => ({
  providerRegistryService: service,
}));

import { GET } from "../route";
import { PUT } from "../[id]/route";

const put = (id: string, body: string) =>
  PUT(new Request(`http://x/api/providers/${id}`, { method: "PUT", body }), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/providers (#1676)", () => {
  it("lists the registry", async () => {
    service.list.mockResolvedValue([{ id: "apple-music" }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ providers: [{ id: "apple-music" }] });
  });

  it("answers 500 when the registry cannot be read", async () => {
    service.list.mockRejectedValue(new Error("db"));
    expect((await GET()).status).toBe(500);
  });
});

describe("PUT /api/providers/{id} (#1676)", () => {
  it("records a heartbeat", async () => {
    service.heartbeat.mockResolvedValue({ ok: true, response: { id: "apple-music" } });
    const res = await put("apple-music", '{"a":1}');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "apple-music" });
    expect(service.heartbeat).toHaveBeenCalledWith("apple-music", { a: 1 });
  });

  it("maps a rejected heartbeat to its status", async () => {
    service.heartbeat.mockResolvedValue({ ok: false, status: 400, error: "bad" });
    const res = await put("apple-music", "{}");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad" });
  });

  it("rejects a bad id and a body that is not JSON", async () => {
    expect((await put("Not_Valid", "{}")).status).toBe(400);
    expect((await put("apple-music", "nope")).status).toBe(400);
    expect(service.heartbeat).not.toHaveBeenCalled();
  });

  it("answers 500 when storing fails", async () => {
    service.heartbeat.mockRejectedValue(new Error("db"));
    expect((await put("apple-music", "{}")).status).toBe(500);
  });
});
