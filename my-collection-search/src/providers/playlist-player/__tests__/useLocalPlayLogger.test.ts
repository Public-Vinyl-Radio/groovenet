// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  PENDING_RETRY_MS,
  useLocalPlayLogger,
} from "@/providers/playlist-player/useLocalPlayLogger";
import { PENDING_PLAYS_KEY, readPendingPlays } from "@/lib/localPlays/pendingPlays";

const track = { track_id: "t1", friend_id: 3, release_id: "r1" };
type Props = Parameters<typeof useLocalPlayLogger>[0];

function setup(overrides: Partial<Props> = {}) {
  const post = vi.fn().mockResolvedValue({});
  const initial: Props = {
    track,
    position: 0,
    duration: 200,
    playing: true,
    airPlayActive: false,
    serverTarget: false,
    post,
    storage: () => window.localStorage,
    now: () => new Date("2026-12-10T20:00:00.000Z"),
    ...overrides,
  };
  const hook = renderHook((props: Props) => useLocalPlayLogger(props), { initialProps: initial });
  const playTo = async (to: number, extra: Partial<Props> = {}, from = 1) => {
    for (let position = from; position <= to; position++) {
      hook.rerender({ ...initial, ...extra, position });
    }
    await act(async () => {});
  };
  return { ...hook, post: (initial.post as typeof post) ?? post, playTo, initial };
}

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.useRealTimers());

describe("useLocalPlayLogger", () => {
  it("posts a browser spin once the shared threshold is reached", async () => {
    const { post, playTo } = setup();
    await playTo(99);
    expect(post).not.toHaveBeenCalled();
    await playTo(150, {}, 100);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        medium: "digital",
        context_type: "browser",
        output_name: "This browser",
        played_at: "2026-12-10T20:00:00.000Z",
        release_id: "r1",
      }),
    );
    expect(readPendingPlays(window.localStorage)).toEqual([]);
  });

  it("names AirPlay as the output while it is active", async () => {
    const { post, playTo } = setup({ airPlayActive: true });
    await playTo(100);
    expect(post.mock.calls[0]?.[0].output_name).toBe("AirPlay");
  });

  it("logs nothing while a server player is the target", async () => {
    const { post, playTo } = setup({ serverTarget: true });
    await playTo(150);
    expect(post).not.toHaveBeenCalled();
  });

  it("stops counting the entry when a server player takes over mid-track", async () => {
    const { post, playTo } = setup();
    await playTo(60);
    await playTo(61, { serverTarget: true }, 61);
    await playTo(199, { serverTarget: false }, 62);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps a play that failed offline and sends it when the browser is back online", async () => {
    const post = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const { playTo } = setup({ post });
    await playTo(100);
    expect(readPendingPlays(window.localStorage)).toHaveLength(1);

    post.mockResolvedValue({});
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(readPendingPlays(window.localStorage)).toEqual([]);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("sends plays left by an earlier visit on load, and a 409 counts as done", async () => {
    window.localStorage.setItem(
      PENDING_PLAYS_KEY,
      JSON.stringify([
        {
          track_id: "t9",
          friend_id: 3,
          release_id: "r9",
          played_at: "2026-12-09T20:00:00.000Z",
          output_name: "This browser",
        },
      ]),
    );
    const post = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("Digital play already logged"), { status: 409 }));
    setup({ post });
    await act(async () => {});
    expect(post).toHaveBeenCalledTimes(1);
    expect(readPendingPlays(window.localStorage)).toEqual([]);
  });

  it("retries every minute while plays are pending, and not otherwise", async () => {
    vi.useFakeTimers();
    const post = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const { playTo } = setup({ post });
    await playTo(100);
    expect(post).toHaveBeenCalledTimes(1); // the play; the empty queue on load posts nothing
    post.mockResolvedValue({});
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_RETRY_MS);
    });
    expect(readPendingPlays(window.localStorage)).toEqual([]);
    const calls = post.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PENDING_RETRY_MS);
    });
    expect(post).toHaveBeenCalledTimes(calls);
  });

  it("uses localStorage by default", async () => {
    const { post, playTo } = setup({ storage: undefined });
    await playTo(100);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("falls back to no storage when the browser refuses it", async () => {
    const spy = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    const { post, playTo } = setup({ storage: undefined });
    await playTo(100);
    expect(post).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("stops listening for the browser coming online when unmounted", async () => {
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = setup();
    unmount();
    expect(remove).toHaveBeenCalledWith("online", expect.any(Function));
    remove.mockRestore();
  });

  it("works without storage", async () => {
    const { post, playTo } = setup({ storage: () => null });
    await playTo(100);
    // Nothing persisted, so nothing to post from the queue.
    expect(post).not.toHaveBeenCalled();
  });
});
