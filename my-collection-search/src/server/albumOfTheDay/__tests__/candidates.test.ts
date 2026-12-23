import { describe, expect, it } from "vitest";
import {
  buildCandidates,
  formatSides,
  hasUsablePositions,
  pickHeadline,
  type RecentSpinEventRow,
} from "../candidates";
import { albumRow, daysAgo, NOW } from "./fixtures";

const opts = { now: NOW, cooldownDays: 30 };
const event = (over: Partial<RecentSpinEventRow>): RecentSpinEventRow => ({
  release_id: "r1",
  track_id: "x",
  side_key: null,
  played_at: daysAgo(2),
  medium: "vinyl",
  ...over,
});

describe("side-level cooldown (#1627)", () => {
  const doubleLp = albumRow({
    album_id: 1,
    positions: ["A1", "A2", "B1", "B2", "C1", "C2", "D1", "D2"],
  });

  it("keeps a 2LP whose sides A and B were spun, offering C and D", () => {
    const [c] = buildCandidates(
      [doubleLp],
      [{ release_id: "r1", medium: "vinyl", last_played_at: daysAgo(2) }],
      [event({ track_id: "t1-0" }), event({ track_id: "t1-3", played_at: daysAgo(3) })],
      opts,
    );
    expect(c).toMatchObject({
      sideLevel: true,
      sides: ["A", "B", "C", "D"],
      freeSides: ["C", "D"],
      eligible: true,
    });
    expect(c.recentSides).toEqual([
      { key: "A", at: daysAgo(2) },
      { key: "B", at: daysAgo(3) },
    ]);
  });

  it("rests the album once every side was spun", () => {
    const events = ["t1-0", "t1-2", "t1-4", "t1-6"].map((track_id) => event({ track_id }));
    const [c] = buildCandidates([doubleLp], [], events, opts);
    expect(c.freeSides).toEqual([]);
    expect(c.eligible).toBe(false);
  });

  it("frees a side once its spin is older than the cooldown", () => {
    const [c] = buildCandidates(
      [doubleLp],
      [],
      [event({ track_id: "t1-0", played_at: daysAgo(31) })],
      opts,
    );
    expect(c.freeSides).toEqual(["A", "B", "C", "D"]);
  });

  it("uses the recorded side when the track is no longer on the album", () => {
    const [c] = buildCandidates(
      [doubleLp],
      [],
      [event({ track_id: "gone", side_key: "c" }), event({ track_id: "gone", side_key: "Z" })],
      opts,
    );
    expect(c.freeSides).toEqual(["A", "B", "D"]);
  });

  it("ignores digital spins and other albums' spins", () => {
    const [c] = buildCandidates(
      [doubleLp],
      [{ release_id: "r1", medium: "digital", last_played_at: daysAgo(1) }],
      [
        event({ track_id: "t1-0", medium: "digital" }),
        event({ release_id: "r9", track_id: "t1-2" }),
      ],
      opts,
    );
    expect(c.freeSides).toEqual(["A", "B", "C", "D"]);
    expect(c.lastSpunAt).toBeNull();
  });

  it("keeps the latest vinyl spin across rows", () => {
    const [c] = buildCandidates(
      [doubleLp],
      [
        { release_id: "r1", medium: "vinyl", last_played_at: daysAgo(100) },
        { release_id: "r1", medium: "vinyl", last_played_at: daysAgo(50) },
        { release_id: "r1", medium: "vinyl", last_played_at: daysAgo(70) },
      ],
      [
        event({ track_id: "t1-0", played_at: daysAgo(5) }),
        event({ track_id: "t1-1", played_at: daysAgo(4) }),
        event({ track_id: "t1-0", played_at: daysAgo(6) }),
      ],
      opts,
    );
    expect(c.lastSpunAt).toEqual(daysAgo(50));
    expect(c.recentSides).toEqual([{ key: "A", at: daysAgo(4) }]);
  });
});

describe("album-level fallback (#1627)", () => {
  const noPositions = albumRow({ album_id: 2, positions: ["1", "2", null, "4"] });

  it("falls back to the whole album when positions aren't side letters", () => {
    const [c] = buildCandidates([noPositions], [], [], opts);
    expect(c).toMatchObject({ sideLevel: false, sides: [], freeSides: [], eligible: true });
  });

  it("rests the whole album after any vinyl spin in the cooldown", () => {
    const recent = buildCandidates(
      [noPositions],
      [{ release_id: "r2", medium: "vinyl", last_played_at: daysAgo(10) }],
      [],
      opts,
    );
    expect(recent[0].eligible).toBe(false);
    const old = buildCandidates(
      [noPositions],
      [{ release_id: "r2", medium: "vinyl", last_played_at: daysAgo(40) }],
      [],
      opts,
    );
    expect(old[0].eligible).toBe(true);
  });

  it("reads ratings: the album's own first, else the track average", () => {
    const [a, b, c] = buildCandidates(
      [
        albumRow({ album_rating: 5, avg_track_rating: 3 }),
        albumRow({ avg_track_rating: 3.5, date_added: new Date("2019-01-01") }),
        albumRow(),
      ],
      [],
      [],
      opts,
    );
    expect([a.rating, b.rating, c.rating]).toEqual([5, 3.5, null]);
    expect(b.dateAdded).toEqual(new Date("2019-01-01"));
  });

  it("reads sub-tracks and a lone side letter as sides", () => {
    const [c] = buildCandidates(
      [albumRow({ positions: ["A", "B1.a", "B1.b", "C5.1", "D2"] })],
      [],
      [],
      opts,
    );
    expect(c).toMatchObject({ sideLevel: true, sides: ["A", "B", "C", "D"] });
    const [dj] = buildCandidates([albumRow({ positions: ["AA1", "B1", "A1"] })], [], [], opts);
    expect(dj.sides).toEqual(["A", "B", "AA"]);
    expect(hasUsablePositions([{ track_id: "a", position: "Bonus" }])).toBe(false);
    expect(hasUsablePositions([{ track_id: "a", position: "A1 (edit)" }])).toBe(false);
  });

  it("leaves out a track with no position, such as a Discogs heading", () => {
    const [c] = buildCandidates(
      [albumRow({ positions: ["", "A1", "A2", "B1", null] })],
      [],
      [],
      opts,
    );
    expect(c).toMatchObject({ sideLevel: true, sides: ["A", "B"] });
    expect(hasUsablePositions([{ track_id: "a", position: " " }])).toBe(false);
  });

  it("needs every track to have a side letter", () => {
    expect(hasUsablePositions([])).toBe(false);
    expect(
      hasUsablePositions([
        { track_id: "a", position: "A1" },
        { track_id: "b", position: "AA1" },
      ]),
    ).toBe(true);
    expect(
      hasUsablePositions([
        { track_id: "a", position: "A1" },
        { track_id: "b", position: "1-2" },
      ]),
    ).toBe(false);
  });
});

describe("side labels", () => {
  it("joins consecutive sides with an en dash", () => {
    expect(formatSides(["C", "D"])).toBe("C–D");
    expect(formatSides(["A", "C"])).toBe("A, C");
    expect(formatSides(["A", "B", "D"])).toBe("A–B, D");
    expect(formatSides(["AA", "AB"])).toBe("AA, AB");
    expect(formatSides(["B"])).toBe("B");
  });

  it("names the sides offered, or just the record", () => {
    expect(pickHeadline("Hex", ["C", "D"])).toBe("sides C–D of Hex");
    expect(pickHeadline("Hex", ["C"])).toBe("side C of Hex");
    expect(pickHeadline("Hex", [])).toBe("Hex");
  });
});
