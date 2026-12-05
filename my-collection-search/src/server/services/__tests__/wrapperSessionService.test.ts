import { beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/redis", () => ({ getRedisConnection: () => ({ get }) }));

import { readWrapperSession, WRAPPER_STATUS_KEY } from "../wrapperSessionService";

const NOW = Date.parse("2026-12-05T20:00:00.000Z");
const report = (state: unknown, agoMs = 30_000) =>
  JSON.stringify({ state, checked_at: NOW - agoMs });

describe("readWrapperSession", () => {
  beforeEach(() => get.mockReset());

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
