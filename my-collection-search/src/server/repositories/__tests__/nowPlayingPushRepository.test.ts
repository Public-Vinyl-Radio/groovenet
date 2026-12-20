import { beforeEach, describe, expect, it, vi } from "vitest";
import { nowPlayingPushRepository, type NowPlayingTokenInput } from "../nowPlayingPushRepository";

const dbQuery = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));

const input: NowPlayingTokenInput = {
  apiTokenId: "device-1",
  userId: "user-1",
  kind: "session",
  token: "aa".repeat(32),
  playerId: "lounge",
  sessionId: "player-lounge",
  serverUrl: "https://groovenet.example.ts.net",
};

describe("nowPlayingPushRepository", () => {
  beforeEach(() => vi.resetAllMocks());

  it("does nothing for a token already stored exactly so", async () => {
    clientQuery.mockResolvedValueOnce({ rowCount: 1 });
    expect(await nowPlayingPushRepository.register(input)).toEqual({ changed: false });
    expect(clientQuery).toHaveBeenCalledTimes(1);
  });

  it("moves the token out of other slots and upserts its own", async () => {
    clientQuery.mockResolvedValueOnce({ rowCount: 0 }).mockResolvedValue({ rowCount: 1 });
    expect(await nowPlayingPushRepository.register(input)).toEqual({ changed: true });
    const [, del, ins] = clientQuery.mock.calls;
    expect(del[0]).toContain("DELETE FROM now_playing_push_tokens");
    expect(del[1]).toEqual([input.token, "device-1", "session", "player-lounge"]);
    expect(ins[0]).toContain("ON CONFLICT (api_token_id, kind, (COALESCE(session_id, '')))");
    expect(ins[0]).toContain("ended_at = NULL");
  });

  it("removes a device's tokens by any filter, all of them with none", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 2 }).mockResolvedValueOnce({});
    expect(await nowPlayingPushRepository.remove("device-1")).toBe(2);
    expect(dbQuery.mock.calls[0][1]).toEqual(["device-1", null, null, null]);
    expect(
      await nowPlayingPushRepository.remove("device-1", {
        kind: "session",
        playerId: "lounge",
        token: "ab",
      }),
    ).toBe(0);
    expect(dbQuery.mock.calls[1][1]).toEqual(["device-1", "ab", "session", "lounge"]);
  });

  it("reads live sessions and start tokens of unrevoked devices", async () => {
    dbQuery.mockResolvedValue({ rows: [{ id: "r" }] });
    expect(await nowPlayingPushRepository.liveSessions("lounge")).toEqual([{ id: "r" }]);
    expect(dbQuery.mock.calls[0][0]).toContain("ended_at IS NULL");
    expect(dbQuery.mock.calls[0][0]).toContain("revoked_at IS NULL");
    expect(await nowPlayingPushRepository.startTokens()).toEqual([{ id: "r" }]);
    expect(dbQuery.mock.calls[1][0]).toContain("t.kind = 'start'");
  });

  it("drops a token, ends a player's sessions, and handles the lease", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await nowPlayingPushRepository.drop("ab");
    await nowPlayingPushRepository.endSessions("lounge");
    expect(dbQuery.mock.calls[0][1]).toEqual(["ab"]);
    expect(dbQuery.mock.calls[1][0]).toContain("SET ended_at = now()");
    expect(await nowPlayingPushRepository.acquireLease("blue", 30)).toBe(false);
    dbQuery.mockResolvedValueOnce({ rows: [{ owner: "blue" }] });
    expect(await nowPlayingPushRepository.acquireLease("blue", 30)).toBe(true);
    await nowPlayingPushRepository.releaseLease("blue");
    expect(dbQuery.mock.calls.at(-1)?.[1]).toEqual(["blue"]);
  });
});
