import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST } from "@/app/api/push/alert-tokens/route";

const bearerIdentity = vi.hoisted(() => vi.fn());
const repo = vi.hoisted(() => ({ registerTarget: vi.fn(), removeTargets: vi.fn() }));
vi.mock("@/server/auth/currentUser", () => ({ bearerIdentity }));
vi.mock("@/server/repositories/notificationRepository", () => ({ notificationRepository: repo }));

const URL = "http://localhost:3000/api/push/alert-tokens";
const TOKEN = "AB".repeat(32);
const user = { id: "user-1", name: "Adam", is_owner: true };

const request = (method: string, body?: unknown) =>
  new Request(URL, {
    method,
    headers: { authorization: "Bearer household" },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  bearerIdentity.mockResolvedValue({ user, scope: "write", tokenId: "device-1" });
  repo.registerTarget.mockResolvedValue({ changed: true });
  repo.removeTargets.mockResolvedValue(1);
});

describe("POST /api/push/alert-tokens", () => {
  it("stores the device token for this device and profile, lowercased", async () => {
    const res = await POST(request("POST", { token: TOKEN }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ registered: true, changed: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(repo.registerTarget).toHaveBeenCalledWith({
      apiTokenId: "device-1",
      userId: "user-1",
      channel: "apns",
      address: TOKEN.toLowerCase(),
      environment: null,
    });
  });

  it("stores the environment the app reports, and refuses an unknown one", async () => {
    for (const environment of ["sandbox", "production"]) {
      await POST(request("POST", { token: TOKEN, environment }));
      expect(repo.registerTarget).toHaveBeenLastCalledWith(
        expect.objectContaining({ environment }),
      );
    }
    repo.registerTarget.mockClear();
    expect((await POST(request("POST", { token: TOKEN, environment: "staging" }))).status).toBe(
      400,
    );
    expect(repo.registerTarget).not.toHaveBeenCalled();
  });

  it("refuses a missing or malformed token and unknown fields", async () => {
    for (const body of [{}, { token: "not-hex" }, { token: TOKEN, kind: "start" }, "{"]) {
      const res = await POST(request("POST", body));
      expect(res.status).toBe(400);
    }
    expect(repo.registerTarget).not.toHaveBeenCalled();
  });

  it("needs a household token that is not an ingest token", async () => {
    bearerIdentity.mockResolvedValueOnce(null);
    expect((await POST(request("POST", { token: TOKEN }))).status).toBe(401);
    bearerIdentity.mockResolvedValueOnce({ user, scope: "write" });
    expect((await POST(request("POST", { token: TOKEN }))).status).toBe(401);
    bearerIdentity.mockResolvedValueOnce({ user, scope: "ingest", tokenId: "device-1" });
    expect((await POST(request("POST", { token: TOKEN }))).status).toBe(403);
  });

  it("answers 500 without logging the token", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.registerTarget.mockRejectedValueOnce(new Error(`insert ${TOKEN.toLowerCase()} failed`));
    const res = await POST(request("POST", { token: TOKEN }));
    expect(res.status).toBe(500);
    expect(error.mock.calls.flat().join(" ")).not.toContain(TOKEN.toLowerCase());
    error.mockRestore();
  });
});

describe("DELETE /api/push/alert-tokens", () => {
  it("deletes all of this device's tokens with no body", async () => {
    const res = await DELETE(request("DELETE"));
    expect(await res.json()).toEqual({ deleted: 1 });
    expect(repo.removeTargets).toHaveBeenCalledWith("device-1", undefined);
  });

  it("deletes the one token given", async () => {
    await DELETE(request("DELETE", { token: TOKEN }));
    expect(repo.removeTargets).toHaveBeenCalledWith("device-1", TOKEN.toLowerCase());
  });
});
