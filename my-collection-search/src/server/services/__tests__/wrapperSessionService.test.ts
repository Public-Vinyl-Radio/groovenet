import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
const getProvider = vi.hoisted(() => vi.fn());
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => ({ get }) }));
vi.mock("@/server/repositories/downloadProviderRepository", () => ({
  downloadProviderRepository: { get: getProvider },
}));

import { readWrapperSession, WRAPPER_STATUS_KEY } from "../wrapperSessionService";

const NOW = Date.parse("2026-12-05T20:00:00.000Z");
const report = (state: unknown, agoMs = 30_000) =>
  JSON.stringify({ state, checked_at: NOW - agoMs });

describe("readWrapperSession", () => {
  beforeEach(() => {
    get.mockReset();
    getProvider.mockReset();
    getProvider.mockResolvedValue(null);
  });

  it("reads the key the worker writes", async () => {
    get.mockResolvedValue(null);
    await readWrapperSession(NOW);
    expect(get).toHaveBeenCalledWith(WRAPPER_STATUS_KEY);
    expect(WRAPPER_STATUS_KEY).toBe("wrapper:session");
  });

  it("is null when no worker reports a wrapper", async () => {
    get.mockResolvedValue(null);
    expect(await readWrapperSession(NOW)).toBeNull();
  });

  it("is null for a value that is not JSON", async () => {
    get.mockResolvedValue("not json");
    expect(await readWrapperSession(NOW)).toBeNull();
  });

  it.each(["signed_in", "signed_out", "unreachable"])(
    "passes a fresh %s through",
    async (state) => {
      get.mockResolvedValue(report(state));
      expect(await readWrapperSession(NOW)).toEqual({
        state,
        checked_at: new Date(NOW - 30_000).toISOString(),
      });
    },
  );

  it("calls a report from a worker that went quiet unknown, keeping its time", async () => {
    get.mockResolvedValue(report("signed_in", 11 * 60_000));
    expect(await readWrapperSession(NOW)).toEqual({
      state: "unknown",
      checked_at: new Date(NOW - 11 * 60_000).toISOString(),
    });
  });

  it("calls an unrecognised state unknown", async () => {
    get.mockResolvedValue(report("logged_out"));
    expect((await readWrapperSession(NOW))?.state).toBe("unknown");
  });

  it("calls a report with no time unknown and omits the time", async () => {
    get.mockResolvedValue(JSON.stringify({ state: "signed_in" }));
    expect(await readWrapperSession(NOW)).toEqual({ state: "unknown" });
  });

  it("defaults the clock to now", async () => {
    get.mockResolvedValue(JSON.stringify({ state: "signed_out", checked_at: Date.now() }));
    expect((await readWrapperSession())?.state).toBe("signed_out");
  });
});

describe("readWrapperSession from the apple-music provider (#1676)", () => {
  const provider = (checks: unknown, contract = 1) => ({
    id: "apple-music",
    contract,
    health: { state: "ok", checks },
  });
  const check = (state: string, agoMs = 30_000) => [
    {
      id: "session",
      label: "Session",
      state,
      checked_at: new Date(NOW - agoMs).toISOString(),
    },
  ];

  beforeEach(() => get.mockReset());

  it("derives the session from the provider's check, without touching Redis", async () => {
    getProvider.mockResolvedValue(provider(check("signed_out")));
    expect(await readWrapperSession(NOW)).toEqual({
      state: "signed_out",
      checked_at: new Date(NOW - 30_000).toISOString(),
    });
    expect(getProvider).toHaveBeenCalledWith("apple-music");
    expect(get).not.toHaveBeenCalled();
  });

  it("calls a stale or unknown check unknown", async () => {
    getProvider.mockResolvedValue(provider(check("signed_in", 11 * 60_000)));
    expect((await readWrapperSession(NOW))?.state).toBe("unknown");
    getProvider.mockResolvedValue(provider(check("logged_out")));
    expect((await readWrapperSession(NOW))?.state).toBe("unknown");
  });

  it("calls a check with an unreadable time unknown and omits the time", async () => {
    getProvider.mockResolvedValue(
      provider([{ id: "session", label: "S", state: "signed_in", checked_at: "later" }]),
    );
    expect(await readWrapperSession(NOW)).toEqual({ state: "unknown" });
  });

  it.each([
    ["no provider row", null],
    ["no session check", provider([{ id: "other", label: "O", state: "ok", checked_at: "x" }])],
    ["no checks at all", provider(undefined)],
    ["an unsupported contract", provider(check("signed_in"), 9)],
    ["unreadable health", { id: "apple-music", contract: 1, health: { nope: true } }],
  ])("falls back to the Redis key with %s", async (_name, row) => {
    getProvider.mockResolvedValue(row);
    get.mockResolvedValue(report("signed_in"));
    expect((await readWrapperSession(NOW))?.state).toBe("signed_in");
  });

  it("falls back to the Redis key when the registry cannot be read", async () => {
    getProvider.mockRejectedValue(new Error("db down"));
    get.mockResolvedValue(report("unreachable"));
    expect((await readWrapperSession(NOW))?.state).toBe("unreachable");
  });
});
