import { describe, expect, it } from "vitest";
import { evaluateDay, type OutcomeSpin } from "../outcomes";

// 2026-12-22 listening day, UTC: 03:00 to 03:00; pushed at 07:00.
const day = {
  windowStart: new Date("2026-12-22T03:00:00Z"),
  windowEnd: new Date("2026-12-23T03:00:00Z"),
  notifiedAt: new Date("2026-12-22T07:00:00Z"),
  createdAt: new Date("2026-12-22T07:00:00Z"),
};
const picks = [
  { slot: 1, releaseId: "r1", friendId: 6 },
  { slot: 2, releaseId: "r2", friendId: 6 },
  { slot: 3, releaseId: "r3", friendId: 6 },
];
let id = 0;
const spin = (over: Partial<OutcomeSpin>): OutcomeSpin => ({
  id: ++id,
  releaseId: "r1",
  friendId: 6,
  playedAt: new Date("2026-12-22T20:00:00Z"),
  medium: "vinyl",
  provenance: "automatic",
  ...over,
});

describe("hit detection (#1627)", () => {
  it("counts a fingerprinted vinyl spin of a pick inside the window", () => {
    const s = spin({ playedAt: new Date("2026-12-23T01:30:00Z") });
    expect(evaluateDay(day, picks, [s])).toEqual({
      vinylSpins: 1,
      fingerprintedSpins: 1,
      hits: [{ slot: 1, spinId: s.id, at: s.playedAt }],
    });
  });

  it("doesn't count a spin after 03:00 the next morning", () => {
    const late = spin({ playedAt: new Date("2026-12-23T03:00:00Z") });
    expect(evaluateDay(day, picks, [late])).toEqual({
      vinylSpins: 0,
      fingerprintedSpins: 0,
      hits: [],
    });
  });

  it("counts a vinyl spin of an album that wasn't picked as a vinyl day, not a hit", () => {
    const other = spin({ releaseId: "r9" });
    expect(evaluateDay(day, picks, [other])).toEqual({
      vinylSpins: 1,
      fingerprintedSpins: 1,
      hits: [],
    });
  });

  it("ignores digital spins for both", () => {
    const digital = spin({ medium: "digital" });
    expect(evaluateDay(day, picks, [digital])).toEqual({
      vinylSpins: 0,
      fingerprintedSpins: 0,
      hits: [],
    });
  });

  it("needs play tracking for a hit; a manual spin still makes a vinyl day", () => {
    const manual = spin({ provenance: "manual" });
    expect(evaluateDay(day, picks, [manual])).toEqual({
      vinylSpins: 1,
      fingerprintedSpins: 0,
      hits: [],
    });
  });

  it("opens the hit window at the push, the vinyl day at the window start", () => {
    const breakfast = spin({ playedAt: new Date("2026-12-22T06:00:00Z") });
    expect(evaluateDay(day, picks, [breakfast]).hits).toEqual([]);
    expect(evaluateDay(day, picks, [breakfast]).vinylSpins).toBe(1);
    const unpushed = { ...day, notifiedAt: null, createdAt: new Date("2026-12-22T05:00:00Z") };
    expect(evaluateDay(unpushed, picks, [breakfast]).hits).toHaveLength(1);
  });

  it("takes the first spin per pick, across slots and libraries", () => {
    const second = spin({ playedAt: new Date("2026-12-22T21:00:00Z") });
    const first = spin({ playedAt: new Date("2026-12-22T19:00:00Z") });
    const sameTime = spin({ releaseId: "r2", playedAt: first.playedAt });
    const friend = spin({ releaseId: "r3", friendId: 2 });
    const outcome = evaluateDay(day, picks, [second, first, sameTime, friend]);
    expect(outcome.hits).toEqual([
      { slot: 1, spinId: first.id, at: first.playedAt },
      { slot: 2, spinId: sameTime.id, at: sameTime.playedAt },
    ]);
    expect(outcome.vinylSpins).toBe(4);
  });
});
