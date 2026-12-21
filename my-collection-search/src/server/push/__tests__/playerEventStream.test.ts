import { afterEach, describe, expect, it, vi } from "vitest";
import type { ServerPlayer } from "@groovenet/contracts";
import { followPlayerEvents, parseSse } from "../playerEventStream";
import { player } from "./fixtures";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("parseSse", () => {
  it("reads complete blocks and keeps the partial one", () => {
    const events: Array<[string, string]> = [];
    const rest = parseSse(
      'event: snapshot\ndata: {"a":1}\n\n: heartbeat\n\ndata: x\r\ndata: y\r\n\r\nevent: snap',
      (event, data) => events.push([event, data]),
    );
    expect(events).toEqual([
      ["snapshot", '{"a":1}'],
      ["message", "x\ny"],
    ]);
    expect(rest).toBe("event: snap");
  });
});

function stream(chunks: string[], fail?: Error): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      if (fail) controller.error(fail);
      else controller.close();
    },
  });
}

describe("followPlayerEvents", () => {
  it("follows the worker's all-players stream with its key", async () => {
    const lounge = player();
    const players: ServerPlayer[][] = [];
    const snapshots: ServerPlayer[] = [];
    const doFetch = vi.fn(
      async () =>
        new Response(
          stream([
            `event: players\ndata: ${JSON.stringify({ players: [lounge, { id: "bad" }] })}\n\n`,
            `event: snapshot\ndata: ${JSON.stringify({ type: "snapshot", player: lounge }).slice(0, 20)}`,
            `${JSON.stringify({ type: "snapshot", player: lounge }).slice(20)}\n\n`,
            `event: snapshot\ndata: ${JSON.stringify({ player: { id: "bad" } })}\n\n`,
            "event: snapshot\ndata: not json\n\n",
            "event: players\ndata: {}\n\n",
            'event: position\ndata: {"player_id":"lounge"}\n\n',
          ]),
        ),
    );
    const stop = followPlayerEvents(
      {
        workerUrl: "http://player-worker:8090",
        apiKey: "k".repeat(32),
        fetch: doFetch,
        retryMs: 60_000,
      },
      { players: (list) => players.push(list), snapshot: (p) => snapshots.push(p) },
    );
    await vi.waitFor(() => expect(players).toHaveLength(2));
    stop();
    const [url, init] = doFetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe("http://player-worker:8090/players/events");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${"k".repeat(32)}`);
    expect(players[0]).toEqual([lounge]);
    expect(players[1]).toEqual([]);
    expect(snapshots).toEqual([lounge]);
  });

  it("uses the global fetch by default", async () => {
    const doFetch = vi.fn(async () => new Response(stream([])));
    vi.stubGlobal("fetch", doFetch);
    const stop = followPlayerEvents(
      { workerUrl: "http://w", apiKey: "k", retryMs: 60_000 },
      { players: () => {}, snapshot: () => {} },
    );
    await vi.waitFor(() => expect(doFetch).toHaveBeenCalled());
    stop();
    vi.unstubAllGlobals();
  });

  it("reconnects after the stream fails or the worker refuses, until stopped", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const doFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("no", { status: 503 }))
      .mockResolvedValueOnce(new Response(stream([], new Error("reset"))))
      .mockRejectedValueOnce("refused")
      .mockResolvedValue(new Response(stream([])));
    const stop = followPlayerEvents(
      { workerUrl: "http://player-worker:8090/", apiKey: "k", fetch: doFetch, retryMs: 1000 },
      { players: () => {}, snapshot: () => {} },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledWith("[now-playing-push] player events: worker answered 503");
    await vi.advanceTimersByTimeAsync(1000);
    expect(warn).toHaveBeenCalledWith("[now-playing-push] player events: reset");
    await vi.advanceTimersByTimeAsync(1000);
    expect(warn).toHaveBeenCalledWith("[now-playing-push] player events: refused");
    await vi.advanceTimersByTimeAsync(1000);
    expect(doFetch).toHaveBeenCalledTimes(4);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(doFetch).toHaveBeenCalledTimes(4);
  });

  it("closes the old stream before reconnecting when a handler throws (#1605)", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const events: string[] = [];
    const signals: AbortSignal[] = [];
    // An open worker stream: it never ends on its own, like the real one.
    const openStream = (n: number) => {
      const encoder = new TextEncoder();
      return new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`event: players\ndata: {"players":[]}\n\n`));
        },
        cancel() {
          events.push(`cancel ${n}`);
        },
      });
    };
    let n = 0;
    const doFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      n += 1;
      events.push(`fetch ${n}`);
      signals.push(init!.signal!);
      return new Response(openStream(n));
    });
    const stop = followPlayerEvents(
      { workerUrl: "http://w", apiKey: "k", fetch: doFetch, retryMs: 1000 },
      {
        players: () => {
          throw new Error("sender broke");
        },
        snapshot: () => {},
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledWith("[now-playing-push] player events: sender broke");
    expect(signals[0].aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(events).toEqual(["fetch 1", "cancel 1", "fetch 2", "cancel 2"]);
    stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(doFetch).toHaveBeenCalledTimes(2);
  });

  it("releases a refused response's body and copes with a missing one", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const cancelled = vi.fn();
    const refused = new Response(new ReadableStream<Uint8Array>({ cancel: cancelled }), {
      status: 503,
    });
    const doFetch = vi
      .fn()
      .mockResolvedValueOnce(refused)
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValue(new Response(stream([])));
    const stop = followPlayerEvents(
      { workerUrl: "http://w", apiKey: "k", fetch: doFetch, retryMs: 1000 },
      { players: () => {}, snapshot: () => {} },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(cancelled).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(console.warn).toHaveBeenLastCalledWith(
      "[now-playing-push] player events: worker answered 200",
    );
    stop();
  });

  it("stays quiet when stopped mid-request", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let abort: (() => void) | undefined;
    const doFetch = vi.fn(
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          abort = () => reject(new Error("aborted"));
          init?.signal?.addEventListener("abort", () => abort?.());
        }),
    );
    const stop = followPlayerEvents(
      { workerUrl: "http://w", apiKey: "k", fetch: doFetch as unknown as typeof fetch },
      { players: () => {}, snapshot: () => {} },
    );
    await vi.waitFor(() => expect(doFetch).toHaveBeenCalled());
    stop();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(warn).not.toHaveBeenCalled();
    expect(doFetch).toHaveBeenCalledTimes(1);
  });

  it("does not reconnect when stopped as the stream ends", async () => {
    let stop: () => void = () => {};
    const doFetch = vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          stop();
          controller.close();
        },
      });
      return new Response(body);
    });
    stop = followPlayerEvents(
      { workerUrl: "http://w", apiKey: "k", fetch: doFetch, retryMs: 1 },
      { players: () => {}, snapshot: () => {} },
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(doFetch).toHaveBeenCalledTimes(1);
  });
});
