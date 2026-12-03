import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OPEN_DATA_LOCK,
  acquireOpenDataLease,
  holdsOpenDataLease,
  keepOpenDataLease,
  releaseOpenDataLease,
} from "../openDataLease";

const redis = () => ({ set: vi.fn(), get: vi.fn(), eval: vi.fn() });
afterEach(() => vi.useRealTimers());

describe("open-data lease", () => {
  it("is one lock for artist and album runs", async () => {
    const r = redis();
    r.set.mockResolvedValueOnce("OK").mockResolvedValueOnce(null);
    expect(await acquireOpenDataLease(r, "a")).toBe(true);
    expect(await acquireOpenDataLease(r, "b")).toBe(false);
    expect(r.set).toHaveBeenCalledWith(OPEN_DATA_LOCK, "a", "EX", 120, "NX");
    await releaseOpenDataLease(r, "a");
    expect(r.eval).toHaveBeenCalledWith(expect.stringContaining("del"), 1, OPEN_DATA_LOCK, "a");
    r.get.mockResolvedValueOnce("a").mockResolvedValueOnce("b");
    expect(await holdsOpenDataLease(r, "a")).toBe(true);
    expect(await holdsOpenDataLease(r, "a")).toBe(false);
  });
  it("renews every 30 s and notices a lost lease", async () => {
    vi.useFakeTimers();
    const r = redis();
    r.get.mockResolvedValue("a");
    r.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const lease = keepOpenDataLease(r, "a");
    await vi.advanceTimersByTimeAsync(30000);
    expect(r.eval).toHaveBeenCalledWith(expect.stringContaining("expire"), 1, OPEN_DATA_LOCK, "a");
    expect(await lease.lost()).toBe(false);
    await vi.advanceTimersByTimeAsync(30000);
    expect(await lease.lost()).toBe(true);
    lease.stop();
    r.eval.mockRejectedValueOnce(new Error("redis"));
    const failing = keepOpenDataLease(r, "a");
    await vi.advanceTimersByTimeAsync(30000);
    expect(await failing.lost()).toBe(true);
    failing.stop();
  });
});
