import { serverPlayerSchema, type ServerPlayer } from "@groovenet/contracts";

/**
 * Follows the player worker's all-players event stream (`GET players/events`)
 * from the server side, for the push sender (#1550). That stream carries
 * snapshots only; position events are sent on per-player streams, never here.
 * Reconnects after `retryMs` until stopped.
 */
export type PlayerStreamHandlers = {
  /** The full list, on every (re)connect. */
  players(players: ServerPlayer[]): void;
  snapshot(player: ServerPlayer): void;
};

export type PlayerStreamOptions = {
  workerUrl: string;
  apiKey: string;
  fetch?: typeof fetch;
  retryMs?: number;
};

/** Parses `event:` / `data:` blocks out of an SSE text buffer; returns what's left over. */
export function parseSse(buffer: string, onEvent: (event: string, data: string) => void): string {
  const blocks = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = blocks.pop() as string;
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) onEvent(event, data.join("\n"));
  }
  return rest;
}

function dispatch(handlers: PlayerStreamHandlers, event: string, data: string): void {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return;
  }
  if (event === "players") {
    const list = (value as { players?: unknown[] }).players ?? [];
    handlers.players(list.flatMap((p) => serverPlayerSchema.safeParse(p).data ?? []));
  } else if (event === "snapshot") {
    const parsed = serverPlayerSchema.safeParse((value as { player?: unknown }).player);
    if (parsed.success) handlers.snapshot(parsed.data);
  }
}

/** Starts following; the returned function stops it. */
export function followPlayerEvents(
  options: PlayerStreamOptions,
  handlers: PlayerStreamHandlers,
): () => void {
  const doFetch = options.fetch ?? fetch;
  const retryMs = options.retryMs ?? 5_000;
  const controller = new AbortController();
  let retry: ReturnType<typeof setTimeout> | undefined;
  const base = options.workerUrl.endsWith("/") ? options.workerUrl : `${options.workerUrl}/`;

  const run = async () => {
    // One connection per attempt, always released before the next one opens:
    // a handler that throws mid-stream must not leave the old body open on the
    // worker while the retry opens another (#1605).
    const attempt = new AbortController();
    const stopAttempt = () => attempt.abort();
    controller.signal.addEventListener("abort", stopAttempt, { once: true });
    let release: (() => Promise<void>) | undefined;
    try {
      const response = await doFetch(new URL("players/events", base), {
        headers: { Authorization: `Bearer ${options.apiKey}`, Accept: "text/event-stream" },
        signal: attempt.signal,
        redirect: "error",
        cache: "no-store",
      });
      const body = response.body;
      release = () => body?.cancel() ?? Promise.resolve();
      if (!response.ok || !body) throw new Error(`worker answered ${response.status}`);
      const reader = body.pipeThrough(new TextDecoderStream()).getReader();
      release = () => reader.cancel();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer = parseSse(buffer + value, (event, data) => dispatch(handlers, event, data));
      }
    } catch (error) {
      if (!controller.signal.aborted)
        console.warn(
          `[now-playing-push] player events: ${error instanceof Error ? error.message : String(error)}`,
        );
    } finally {
      controller.signal.removeEventListener("abort", stopAttempt);
      attempt.abort();
      await release?.().catch(() => undefined);
    }
    if (controller.signal.aborted) return;
    retry = setTimeout(() => void run(), retryMs);
    retry.unref?.();
  };
  void run();

  return () => {
    controller.abort();
    clearTimeout(retry);
  };
}
