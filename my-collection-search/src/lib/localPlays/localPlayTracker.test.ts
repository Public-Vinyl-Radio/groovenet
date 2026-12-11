import { describe, expect, it } from "vitest";
import { LocalPlayTracker, type PlayerSample } from "./localPlayTracker";

const track = { track_id: "t1", friend_id: 3, release_id: "r1" };
const other = { track_id: "t2", friend_id: 3, release_id: "r2" };

function clock(start = Date.parse("2026-12-10T20:00:00.000Z")) {
  let at = start;
  return {
    now: () => new Date(at),
    advance: (seconds: number) => {
      at += seconds * 1000;
    },
  };
}

/** Plays positions from..to (inclusive) one second apart, collecting plays. */
function play(
  tracker: LocalPlayTracker,
  from: number,
  to: number,
  sample: Partial<PlayerSample> = {},
  advance?: (seconds: number) => void,
) {
  const plays = [];
  for (let position = from; position <= to; position++) {
    const result = tracker.update({ track, duration: 200, playing: true, ...sample, position });
    advance?.(1);
    if (result) plays.push(result);
  }
  return plays;
}

describe("LocalPlayTracker", () => {
  it("logs once at half the track, dated when the entry started", () => {
    const time = clock();
    const tracker = new LocalPlayTracker(time.now);
    const plays = play(tracker, 0, 150, {}, time.advance);
    expect(plays).toEqual([
      { track_id: "t1", friend_id: 3, release_id: "r1", played_at: "2026-12-10T20:00:00.000Z" },
    ]);
  });

  it("does not count paused time", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 50)).toEqual([]);
    expect(play(tracker, 51, 150, { playing: false })).toEqual([]);
    expect(play(tracker, 151, 199)).toEqual([]);
    expect(play(tracker, 200, 200)).toHaveLength(1);
  });

  it("does not count skipping ahead past half", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 10)).toEqual([]);
    expect(play(tracker, 150, 199)).toEqual([]);
  });

  it("never logs a track under 30 seconds", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 25, { duration: 25 })).toEqual([]);
  });

  it("judges an unknown duration by 240 s alone", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 239, { duration: 0 })).toEqual([]);
    expect(play(tracker, 240, 240, { duration: Number.NaN })).toHaveLength(1);
  });

  it("logs a replay of the same entry from the top as a second play", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 120)).toHaveLength(1);
    expect(play(tracker, 0, 99)).toEqual([]);
    expect(play(tracker, 100, 100)).toHaveLength(1);
  });

  it("treats a rewind before the play counts as the same entry", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 60)).toEqual([]);
    expect(play(tracker, 0, 39)).toEqual([]);
    expect(play(tracker, 40, 40)).toHaveLength(1);
  });

  it("starts a new entry when the track changes", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 60)).toEqual([]);
    expect(play(tracker, 0, 100, { track: other })).toEqual([
      expect.objectContaining({ track_id: "t2", release_id: "r2" }),
    ]);
  });

  it("stops counting an entry a server player took over", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 60)).toEqual([]);
    tracker.abandon();
    expect(play(tracker, 61, 199)).toEqual([]);
    // The next track counts again.
    expect(play(tracker, 0, 100, { track: other })).toHaveLength(1);
  });

  it("ignores abandon with nothing playing, and forgets the entry when the queue empties", () => {
    const tracker = new LocalPlayTracker();
    tracker.abandon();
    expect(play(tracker, 0, 60)).toEqual([]);
    expect(tracker.update({ track: null, position: 0, duration: null, playing: false })).toBeNull();
    expect(play(tracker, 0, 99)).toEqual([]);
    expect(play(tracker, 100, 100)).toHaveLength(1);
  });

  it("logs nothing for a track with no release", () => {
    const tracker = new LocalPlayTracker();
    expect(play(tracker, 0, 150, { track: { track_id: "t3", friend_id: 3 } })).toEqual([]);
  });

  it("dates the entry from when it first played, not when it loaded", () => {
    const time = clock();
    const tracker = new LocalPlayTracker(time.now);
    tracker.update({ track, position: 0, duration: 200, playing: false });
    time.advance(30);
    const [logged] = play(tracker, 0, 100, {}, time.advance);
    expect(logged?.played_at).toBe("2026-12-10T20:00:30.000Z");
  });
});
