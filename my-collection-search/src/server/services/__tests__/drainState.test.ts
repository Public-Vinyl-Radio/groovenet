import { afterEach, describe, expect, it, vi } from "vitest";
import { isDraining, markDraining, resetDrainState, watchForShutdown } from "../drainState";

afterEach(() => {
  resetDrainState();
  vi.restoreAllMocks();
});

describe("drainState (#1477)", () => {
  it("is not draining until marked", () => {
    expect(isDraining()).toBe(false);
    markDraining();
    expect(isDraining()).toBe(true);
    markDraining();
    expect(isDraining()).toBe(true);
  });

  it("starts draining on SIGTERM, with one listener however often it is started", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const once = vi.spyOn(process, "once").mockImplementation(() => process);
    watchForShutdown();
    watchForShutdown();
    expect(once).toHaveBeenCalledTimes(1);
    expect(once).toHaveBeenCalledWith("SIGTERM", expect.any(Function));

    const onSigterm = once.mock.calls[0][1] as () => void;
    expect(isDraining()).toBe(false);
    onSigterm();
    expect(isDraining()).toBe(true);
    expect(log).toHaveBeenCalledWith(
      "[drain] SIGTERM: finishing open responses; no new background jobs",
    );
  });
});
