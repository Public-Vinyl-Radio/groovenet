import { beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, POST } from "@/app/api/push/now-playing-tokens/route";

const bearerIdentity = vi.hoisted(() => vi.fn());
const repo = vi.hoisted(() => ({ register: vi.fn(), remove: vi.fn() }));
vi.mock("@/server/auth/currentUser", () => ({ bearerIdentity }));
vi.mock("@/server/repositories/nowPlayingPushRepository", () => ({
  nowPlayingPushRepository: repo,
}));

const URL = "http://localhost:3000/api/push/now-playing-tokens";
const TOKEN = "AB".repeat(32);
const user = { id: "user-1", name: "Adam", is_owner: true };

const request = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(URL, {
    method,
    headers: { authorization: "Bearer household", ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  bearerIdentity.mockResolvedValue({ user, scope: "write", tokenId: "device-1" });
  repo.register.mockResolvedValue({ changed: true });
  repo.remove.mockResolvedValue(2);
});

describe("POST /api/push/now-playing-tokens", () => {
  it("stores a session token for this device, lowercased", async () => {
    const res = await POST(
      request("POST", {
        kind: "session",
        token: TOKEN,
        player_id: "lounge",
        session_id: "player-lounge",
        server_url: "https://groovenet.example.ts.net/",
      }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ registered: true, changed: true });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(repo.register).toHaveBeenCalledWith({
      apiTokenId: "device-1",
      userId: "user-1",
      kind: "session",
      token: TOKEN.toLowerCase(),
      playerId: "lounge",
      sessionId: "player-lounge",
      environment: null,
      serverUrl: "https://groovenet.example.ts.net",
    });
  });

  it("stores the environment the app reports, and refuses an unknown one", async () => {
    const res = await POST(
      request("POST", { kind: "start", token: TOKEN, environment: "sandbox" }),
    );
    expect(res.status).toBe(200);
    expect(repo.register).toHaveBeenCalledWith(expect.objectContaining({ environment: "sandbox" }));
    repo.register.mockClear();
    const bad = await POST(request("POST", { kind: "start", token: TOKEN, environment: "dev" }));
    expect(bad.status).toBe(400);
    expect(repo.register).not.toHaveBeenCalled();
  });

  it("stores a start token without a player, taking the proxy's address", async () => {
    repo.register.mockResolvedValueOnce({ changed: false });
    const res = await POST(
      request(
        "POST",
        { kind: "start", token: TOKEN, player_id: "lounge" },
        { "x-forwarded-host": "groovenet.example.ts.net", "x-forwarded-proto": "https" },
      ),
    );
    expect(await res.json()).toEqual({ registered: true, changed: false });
    expect(repo.register).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "start",
        playerId: null,
        sessionId: null,
        serverUrl: "https://groovenet.example.ts.net",
      }),
    );
    await POST(
      request(
        "POST",
        { kind: "start", token: TOKEN },
        { "x-forwarded-host": "box:3000", "x-forwarded-proto": "http" },
      ),
    );
    expect(repo.register.mock.calls[1][0].serverUrl).toBe("http://box:3000");
    await POST(request("POST", { kind: "start", token: TOKEN }));
    expect(repo.register.mock.calls[2][0].serverUrl).toBe("http://localhost:3000");
  });

  it("refuses bad bodies", async () => {
    for (const body of [
      { kind: "session", token: TOKEN },
      { kind: "start", token: "not-hex" },
      { kind: "start", token: TOKEN, extra: 1 },
      { kind: "start", token: TOKEN, server_url: "ftp://x" },
      "{not json",
      "",
    ]) {
      const res = await POST(request("POST", body));
      expect(res.status).toBe(400);
    }
    expect(repo.register).not.toHaveBeenCalled();
  });

  it("needs a household token, and not an ingest one", async () => {
    bearerIdentity.mockResolvedValueOnce(null);
    expect((await POST(request("POST", { kind: "start", token: TOKEN }))).status).toBe(401);
    // The player key resolves to the owner with no token row: not a device.
    bearerIdentity.mockResolvedValueOnce({ user, scope: "write" });
    expect((await POST(request("POST", { kind: "start", token: TOKEN }))).status).toBe(401);
    bearerIdentity.mockResolvedValueOnce({ user, scope: "ingest", tokenId: "pi" });
    expect((await POST(request("POST", { kind: "start", token: TOKEN }))).status).toBe(403);
    bearerIdentity.mockResolvedValueOnce({ user, scope: "provider", tokenId: "worker" });
    expect((await POST(request("POST", { kind: "start", token: TOKEN }))).status).toBe(403);
  });

  it("answers 500 without echoing anything when storage fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    repo.register.mockRejectedValueOnce(new Error(`duplicate ${TOKEN}`));
    const res = await POST(request("POST", { kind: "start", token: TOKEN }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain(TOKEN);
    expect(error.mock.calls.flat().join(" ")).not.toContain(TOKEN);
  });
});

describe("DELETE /api/push/now-playing-tokens", () => {
  it("deletes every token of this device with no body", async () => {
    const res = await DELETE(request("DELETE"));
    expect(await res.json()).toEqual({ deleted: 2 });
    expect(repo.remove).toHaveBeenCalledWith("device-1", {
      token: undefined,
      kind: undefined,
      playerId: undefined,
    });
  });

  it("deletes the matching ones", async () => {
    await DELETE(request("DELETE", { kind: "session", player_id: "lounge", token: TOKEN }));
    expect(repo.remove).toHaveBeenCalledWith("device-1", {
      token: TOKEN.toLowerCase(),
      kind: "session",
      playerId: "lounge",
    });
    expect((await DELETE(request("DELETE", { kind: "other" }))).status).toBe(400);
  });
});
