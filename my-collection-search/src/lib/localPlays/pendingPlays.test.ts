import { describe, expect, it, vi } from "vitest";
import {
  PENDING_PLAYS_KEY,
  addPendingPlay,
  browserOutputName,
  failureOutcome,
  flushPendingPlays,
  readPendingPlays,
  writePendingPlays,
  type PendingPlay,
} from "./pendingPlays";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  };
}

const play = (n: number, extra: Partial<PendingPlay> = {}): PendingPlay => ({
  track_id: `t${n}`,
  friend_id: 3,
  release_id: `r${n}`,
  played_at: `2026-12-10T20:0${n}:00.000Z`,
  output_name: "This browser",
  ...extra,
});

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

describe("pending plays storage", () => {
  it("reads nothing from empty, missing, corrupt or throwing storage", () => {
    expect(readPendingPlays(null)).toEqual([]);
    expect(readPendingPlays(memoryStorage())).toEqual([]);
    expect(readPendingPlays(memoryStorage({ [PENDING_PLAYS_KEY]: "{nope" }))).toEqual([]);
    expect(readPendingPlays(memoryStorage({ [PENDING_PLAYS_KEY]: '{"a":1}' }))).toEqual([]);
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {},
    };
    expect(readPendingPlays(throwing)).toEqual([]);
  });

  it("keeps only well-formed entries", () => {
    const storage = memoryStorage({
      [PENDING_PLAYS_KEY]: JSON.stringify([play(1), { track_id: "x" }, null, "junk"]),
    });
    expect(readPendingPlays(storage)).toEqual([play(1)]);
  });

  it("adds a play once per entry and survives a full store", () => {
    const storage = memoryStorage();
    addPendingPlay(storage, play(1));
    addPendingPlay(storage, play(1, { output_name: "AirPlay" }));
    expect(readPendingPlays(storage)).toEqual([play(1, { output_name: "AirPlay" })]);
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(() => writePendingPlays(full, [play(2)])).not.toThrow();
  });

  it("caps the queue at the newest 500", () => {
    const storage = memoryStorage();
    writePendingPlays(
      storage,
      Array.from({ length: 510 }, (_, i) => play(1, { track_id: `t${i}` })),
    );
    const kept = readPendingPlays(storage);
    expect(kept).toHaveLength(500);
    expect(kept[0]?.track_id).toBe("t10");
  });
});

describe("failureOutcome", () => {
  it("counts a duplicate as done, refusals as dropped and the rest as retryable", () => {
    expect(failureOutcome(httpError(409, "Digital play already logged"))).toBe("done");
    expect(failureOutcome(httpError(409, "Something else"))).toBe("drop");
    expect(failureOutcome(httpError(404, "Album not found"))).toBe("drop");
    expect(failureOutcome(httpError(400, "Invalid spin payload"))).toBe("drop");
    expect(failureOutcome(httpError(429, "Too many"))).toBe("retry");
    expect(failureOutcome(httpError(408, "Timeout"))).toBe("retry");
    expect(failureOutcome(httpError(500, "boom"))).toBe("retry");
    expect(failureOutcome(new TypeError("Failed to fetch"))).toBe("retry");
    expect(failureOutcome(null)).toBe("retry");
  });
});

describe("flushPendingPlays", () => {
  it("posts each play as a browser digital spin and empties the queue", async () => {
    const storage = memoryStorage();
    addPendingPlay(storage, play(1, { output_name: "x".repeat(300) }));
    const post = vi.fn().mockResolvedValue({});
    await expect(flushPendingPlays(storage, post)).resolves.toEqual({ sent: 1, remaining: 0 });
    expect(post).toHaveBeenCalledWith({
      friend_id: 3,
      release_id: "r1",
      medium: "digital",
      played_at: "2026-12-10T20:01:00.000Z",
      context_type: "browser",
      output_name: "x".repeat(255),
      track_refs: [{ track_id: "t1", friend_id: 3 }],
    });
    expect(readPendingPlays(storage)).toEqual([]);
  });

  it("keeps plays after an offline failure and sends them on the next flush", async () => {
    const storage = memoryStorage();
    addPendingPlay(storage, play(1));
    addPendingPlay(storage, play(2));
    const offline = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(flushPendingPlays(storage, offline)).resolves.toEqual({ sent: 0, remaining: 2 });
    expect(offline).toHaveBeenCalledTimes(1);

    const online = vi.fn().mockResolvedValue({});
    await expect(flushPendingPlays(storage, online)).resolves.toEqual({ sent: 2, remaining: 0 });
    expect(online.mock.calls.map(([body]) => body.played_at)).toEqual([
      "2026-12-10T20:01:00.000Z",
      "2026-12-10T20:02:00.000Z",
    ]);
  });

  it("treats a 409 duplicate as logged and drops a refused play", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = memoryStorage();
    addPendingPlay(storage, play(1));
    addPendingPlay(storage, play(2));
    addPendingPlay(storage, play(3));
    const post = vi
      .fn()
      .mockRejectedValueOnce(httpError(409, "Digital play already logged"))
      .mockRejectedValueOnce(httpError(404, "Album not found"))
      .mockResolvedValueOnce({});
    await expect(flushPendingPlays(storage, post)).resolves.toEqual({ sent: 2, remaining: 0 });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe("browserOutputName", () => {
  it("names this browser, or AirPlay while it is active", () => {
    expect(browserOutputName(false)).toBe("This browser");
    expect(browserOutputName(true)).toBe("AirPlay");
  });
});
