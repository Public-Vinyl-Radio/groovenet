import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  NowPlayingPushSender,
  pushPayload,
  type NowPlayingPushDeps,
} from "../nowPlayingPushSender";
import type { PushOutcome } from "../apnsClient";
import type { NowPlayingTokenRow } from "@/server/repositories/nowPlayingPushRepository";
import { ENTRY_B, player, tokenRow } from "./fixtures";

type Sent = { token: string; event: string; payload: { aps: Record<string, unknown> } };

function setup(
  options: {
    sessions?: NowPlayingTokenRow[];
    starts?: NowPlayingTokenRow[];
    outcome?: (token: string) => PushOutcome;
  } = {},
) {
  const sent: Sent[] = [];
  let sessions = options.sessions ?? [tokenRow()];
  const repo = {
    liveSessions: vi.fn(async () => sessions),
    startTokens: vi.fn(async () => options.starts ?? []),
    endSessions: vi.fn(async () => {
      sessions = [];
    }),
    drop: vi.fn(async () => {}),
  } satisfies NowPlayingPushDeps["repo"];
  const push = vi.fn(async (token: string, payload: unknown) => {
    const p = payload as Sent["payload"];
    sent.push({ token, event: String(p.aps.event), payload: p });
    return options.outcome?.(token) ?? "sent";
  });
  const sender = new NowPlayingPushSender({ repo, push });
  return {
    sender,
    sent,
    repo,
    push,
    setSessions: (rows: NowPlayingTokenRow[]) => (sessions = rows),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-19T12:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pushPayload", () => {
  it("puts the event, an epoch-second timestamp and the attributes under aps", () => {
    expect(pushPayload("end", 1_800_000_000)).toEqual({
      aps: { event: "end", timestamp: 1_800_000_000 },
    });
  });
});

describe("NowPlayingPushSender", () => {
  it("catches open sessions up on first sight, with the device's server URL", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(1);
    expect(sent[0].event).toBe("update");
    expect(sent[0].payload.aps.timestamp).toBe(Math.floor(Date.now() / 1000));
    expect(sent[0].payload.aps.attributes).toMatchObject({
      serverURL: "https://groovenet.example.ts.net",
      title: "First",
      positionTimestamp: new Date("2026-12-19T12:00:00Z").getTime() / 1000,
    });
  });

  it("never pushes for position ticks", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    for (let i = 1; i <= 5; i++) {
      await vi.advanceTimersByTimeAsync(5000);
      sender.observe(player({ position: 10 + 5 * i + 1 }, { revision: 7 + i }));
    }
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(1);
  });

  it("folds a volume burst into one push after a second of quiet", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    sent.length = 0;
    for (const volume of [41, 45, 50, 55]) {
      sender.observe(player({ volume }));
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(700);
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.aps.attributes).toMatchObject({ volume: 0.55 });
  });

  it("sends at most 5 s after the first change of a long burst", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    sent.length = 0;
    for (let i = 0; i < 12; i++) {
      sender.observe(player({ volume: 41 + i }));
      await vi.advanceTimersByTimeAsync(500);
    }
    // 6 s of drag: the 5 s cap fired once mid-burst.
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.aps.attributes).toMatchObject({ volume: 0.5 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(2);
  });

  it("pushes a track change and a seek", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player({ current_entry_id: ENTRY_B, position: 0 }));
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player({ current_entry_id: ENTRY_B, position: 120 }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(
      sent.map((s) => (s.payload.aps.attributes as { title: string; position: number }).position),
    ).toEqual([10, 0, 120]);
  });

  it("ends the session 2 minutes after a stop, then marks it ended", async () => {
    const { sender, sent, repo } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player({ status: "stopped" }));
    await vi.advanceTimersByTimeAsync(119_000);
    expect(sent.map((s) => s.event)).toEqual(["update"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.map((s) => s.event)).toEqual(["update", "end"]);
    expect(sent[1].payload).toEqual({
      aps: { event: "end", timestamp: Math.floor(Date.now() / 1000) },
    });
    expect(repo.endSessions).toHaveBeenCalledWith("lounge");
  });

  it("keeps the session when playback resumes within the stop window", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player({ status: "stopped" }));
    await vi.advanceTimersByTimeAsync(60_000);
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent.map((s) => s.event)).toEqual(["update", "update"]);
  });

  it("ends the session 30 minutes into a pause, and an error counts as a pause", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player({ status: "paused" }));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    // Paused → error keeps the same 30 minute timer.
    sender.observe(player({ status: "error" }));
    await vi.advanceTimersByTimeAsync(19 * 60_000);
    expect(sent.map((s) => s.event)).toEqual(["update", "update", "update"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.map((s) => s.event)).toEqual(["update", "update", "update", "end"]);
  });

  it("sends nothing at the end when no session is open", async () => {
    const { sender, sent, repo } = setup({ sessions: [] });
    sender.observe(player({ status: "stopped" }));
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(sent).toHaveLength(0);
    expect(repo.endSessions).not.toHaveBeenCalled();
  });

  it("starts a session on devices without one when the player begins playing", async () => {
    const start = tokenRow({
      id: "s1",
      kind: "start",
      token: "bb".repeat(32),
      player_id: null,
      session_id: null,
      api_token_id: "device-2",
    });
    const covered = tokenRow({
      id: "s2",
      kind: "start",
      token: "cc".repeat(32),
      player_id: null,
      session_id: null,
    });
    const { sender, sent } = setup({ starts: [start, covered] });
    sender.observe(player({ status: "stopped" }));
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.map((s) => [s.event, s.token])).toEqual([
      ["update", "aa".repeat(32)],
      ["start", "bb".repeat(32)],
    ]);
    expect(sent[1].payload.aps.attributes).toMatchObject({
      id: "player-lounge",
      status: "playing",
    });
    // Pause and play again: the same stretch, no second start.
    sender.observe(player({ status: "paused" }));
    await vi.advanceTimersByTimeAsync(1000);
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.filter((s) => s.event === "start")).toHaveLength(1);
  });

  it("starts again after the session was ended by a long pause", async () => {
    const start = tokenRow({
      id: "s1",
      kind: "start",
      token: "bb".repeat(32),
      player_id: null,
      session_id: null,
    });
    const { sender, sent } = setup({ starts: [start] });
    sender.observe(player({ status: "paused" }));
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(sent.map((s) => s.event)).toEqual(["update", "end"]);
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.map((s) => s.event)).toEqual(["update", "end", "start"]);
  });

  it("does not start a session for a player already playing at first sight", async () => {
    const start = tokenRow({
      kind: "start",
      player_id: null,
      session_id: null,
      api_token_id: "device-2",
    });
    const { sender, sent } = setup({ sessions: [], starts: [start] });
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(0);
  });

  it("drops a token APNs rejects, by row id in the log only", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { sender, repo } = setup({ outcome: () => "drop" });
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    expect(repo.drop).toHaveBeenCalledWith("aa".repeat(32));
    expect(info.mock.calls.flat().join(" ")).not.toContain("aa".repeat(32));
    expect(info).toHaveBeenCalledWith("[now-playing-push] dropping token row-1: APNs rejected it");
  });

  it("logs database failures without tokens and keeps going", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { sender, repo } = setup();
    repo.liveSessions.mockRejectedValueOnce(new Error(`lookup of ${"dd".repeat(20)} failed`));
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    expect(warn).toHaveBeenCalledWith("[now-playing-push] update failed: lookup of [token] failed");
    repo.liveSessions.mockRejectedValueOnce("boom");
    sender.observe(player({ status: "stopped" }));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(warn).toHaveBeenCalledWith("[now-playing-push] end failed: boom");
  });

  it("ends the sessions of a player the worker no longer lists", async () => {
    const { sender, sent } = setup();
    sender.forget("unknown");
    sender.observe(player());
    sender.forget("lounge");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(sent.map((s) => s.event)).toEqual(["end"]);
  });

  it("stops every timer and ignores snapshots once stopped", async () => {
    const { sender, sent } = setup();
    sender.observe(player({ status: "paused" }));
    sender.stop();
    sender.observe(player({ volume: 90 }));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(sent).toHaveLength(0);
  });

  it("skips a flush whose snapshot lost its card", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    // Stop arrives in the same tick: the pending update is cancelled.
    sender.observe(player({ current_entry_id: null }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(0);
  });

  it("sends nothing from a flush that fires after stop", async () => {
    const { sender, sent } = setup();
    sender.observe(player());
    // Timers survive in the fake clock only if stop missed them; prove flush checks too.
    const flush = (sender as unknown as { flush(s: unknown): Promise<void> }).flush.bind(sender);
    sender.stop();
    await flush({ player: player(), at: 0, pendingStart: true, started: true, observed: null });
    expect(sent).toHaveLength(0);
  });

  it("never pushes because a token arrived: only snapshots drive it", async () => {
    const { sender, sent, setSessions } = setup({ sessions: [] });
    sender.observe(player());
    await vi.advanceTimersByTimeAsync(1000);
    // The device now reports its session token (the route stores it); nothing else happens.
    setSessions([tokenRow()]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sent).toHaveLength(0);
  });
});
