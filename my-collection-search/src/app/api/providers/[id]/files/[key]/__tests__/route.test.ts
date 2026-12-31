import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  readFile: vi.fn(),
  putFile: vi.fn(),
  deleteFile: vi.fn(),
  bearer: vi.fn(),
}));
vi.mock("@/server/services/providerSettingsService", () => ({
  ProviderSettingsError: class extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
  providerSettingsService: m,
}));
vi.mock("@/server/auth/currentUser", () => ({ bearerIdentity: m.bearer }));

import { ProviderSettingsError } from "@/server/services/providerSettingsService";
import { DELETE, GET, PUT } from "../route";

const ctx = (id: string, key: string) => ({ params: Promise.resolve({ id, key }) });
const url = "http://x/api/providers/apple-music/files/cookies";

function upload(id = "apple-music", key = "cookies", form?: FormData) {
  const body =
    form ??
    (() => {
      const f = new FormData();
      f.set("file", new File(["abc"], "c.txt"));
      return f;
    })();
  return PUT(new Request(url, { method: "PUT", body }), ctx(id, key));
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/providers/{id}/files/{key} (#1724)", () => {
  it("hands the content to a provider token", async () => {
    m.bearer.mockResolvedValue({ scope: "provider" });
    m.readFile.mockResolvedValue({
      filename: "my cookies.txt",
      content: Buffer.from("abc"),
      updated_at: new Date("2026-12-31T10:00:00Z"),
    });
    const res = await GET(new Request(url), ctx("apple-music", "cookies"));
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("abc");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("X-Filename")).toBe("my%20cookies.txt");
  });

  it.each([
    ["no token", null],
    ["a read token", { scope: "read" }],
    ["an ingest token", { scope: "ingest" }],
  ])("refuses %s", async (_name, identity) => {
    m.bearer.mockResolvedValue(identity);
    const res = await GET(new Request(url), ctx("apple-music", "cookies"));
    expect(res.status).toBe(403);
    expect(m.readFile).not.toHaveBeenCalled();
  });

  it("accepts a write token, 404s before an upload, and rejects bad names", async () => {
    m.bearer.mockResolvedValue({ scope: "write" });
    m.readFile.mockResolvedValueOnce(null);
    expect((await GET(new Request(url), ctx("apple-music", "cookies"))).status).toBe(404);
    expect((await GET(new Request(url), ctx("Bad_ID", "cookies"))).status).toBe(400);
    expect((await GET(new Request(url), ctx("apple-music", "../x"))).status).toBe(400);
  });

  it("maps an undeclared file to 404 and a failure to 500", async () => {
    m.bearer.mockResolvedValue({ scope: "provider" });
    m.readFile.mockRejectedValueOnce(new ProviderSettingsError("not_found", "no such file"));
    expect((await GET(new Request(url), ctx("apple-music", "cookies"))).status).toBe(404);
    m.readFile.mockRejectedValueOnce(new Error("db"));
    expect((await GET(new Request(url), ctx("apple-music", "cookies"))).status).toBe(500);
  });
});

describe("PUT /api/providers/{id}/files/{key} (#1724)", () => {
  it("stores the upload", async () => {
    m.putFile.mockResolvedValue({ present: true, filename: "c.txt" });
    const res = await upload();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ file: { present: true, filename: "c.txt" } });
    expect(m.putFile).toHaveBeenCalledWith("apple-music", "cookies", "c.txt", Buffer.from("abc"));
  });

  it("rejects a missing file and bad names", async () => {
    expect((await upload("apple-music", "cookies", new FormData())).status).toBe(400);
    expect((await upload("apple-music", "Cookies")).status).toBe(400);
  });

  it("maps refusals: invalid to 400, undeclared to 404", async () => {
    m.putFile.mockRejectedValueOnce(new ProviderSettingsError("invalid", "empty"));
    expect((await upload()).status).toBe(400);
    m.putFile.mockRejectedValueOnce(new ProviderSettingsError("not_found", "none"));
    expect((await upload()).status).toBe(404);
  });
});

describe("DELETE /api/providers/{id}/files/{key} (#1724)", () => {
  it("removes the file", async () => {
    m.deleteFile.mockResolvedValue({ present: false });
    const res = await DELETE(new Request(url, { method: "DELETE" }), ctx("apple-music", "cookies"));
    expect(await res.json()).toEqual({ file: { present: false } });
    expect(m.deleteFile).toHaveBeenCalledWith("apple-music", "cookies");
  });

  it("rejects bad names and maps a failure to 500", async () => {
    const del = (id: string, key: string) =>
      DELETE(new Request(url, { method: "DELETE" }), ctx(id, key));
    expect((await del("Bad_ID", "cookies")).status).toBe(400);
    m.deleteFile.mockRejectedValueOnce(new Error("db"));
    expect((await del("apple-music", "cookies")).status).toBe(500);
  });
});
