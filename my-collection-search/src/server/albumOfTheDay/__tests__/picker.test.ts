import { describe, expect, it } from "vitest";
import type { EngineWeight } from "../config";
import { addDays } from "../dates";
import type { AlbumEngine } from "../engines";
import { computePicks, hashSeed, seededRng, slotEngines, type ComputePicksInput } from "../picker";
import { candidate, daysAgo, NOW } from "./fixtures";

const THREE: EngineWeight[] = [
  { id: "rediscovery", weight: 1 },
  { id: "never_spun", weight: 1 },
  { id: "random", weight: 1 },
];

/** A pool where each engine has something: spun records and never-spun ones. */
const pool = () => [
  ...[1, 2, 3, 4].map((albumId) =>
    candidate({ albumId, lastSpunAt: daysAgo(200 * albumId), rating: 4 }),
  ),
  ...[5, 6, 7, 8].map((albumId) => candidate({ albumId, rating: 3 })),
];

const input = (over: Partial<ComputePicksInput> = {}): ComputePicksInput => ({
  config: { engines: THREE, picks: 3, timeZone: "UTC" },
  pool: pool(),
  date: "2026-12-22",
  weekday: 2,
  now: NOW,
  userId: "user-1",
  recentArtists: new Set(),
  ...over,
});

describe("engine selection and slot rotation (#1627)", () => {
  it("rotates the headline so each engine leads once every three days", () => {
    const heads = [0, 1, 2].map((d) => slotEngines(THREE, 3, addDays("2026-12-22", d), "u").slots);
    expect(new Set(heads.map((h) => h[0])).size).toBe(3);
    for (const slots of heads)
      expect([...slots].sort()).toEqual(["never_spun", "random", "rediscovery"]);
    // The rotation keeps config order: a shift of the same cycle.
    expect(heads[1]).toEqual([...heads[0].slice(1), heads[0][0]]);
  });

  it("draws by weight when there are more engines than slots, always keeping the baseline", () => {
    const four: EngineWeight[] = [...THREE.slice(0, 2), { id: "extra", weight: 0.0001 }, THREE[2]];
    const seen = new Set<string>();
    for (let d = 0; d < 30; d++) {
      const { slots, spare } = slotEngines(four, 2, addDays("2026-12-01", d), "u");
      expect(slots).toContain("random");
      expect(slots).toHaveLength(2);
      expect(spare).toHaveLength(2);
      slots.forEach((s) => seen.add(s));
    }
    // A near-zero weight almost never plays; the others both do.
    expect(seen.has("rediscovery") && seen.has("never_spun")).toBe(true);
    expect(seen.has("extra")).toBe(false);
  });

  it("takes the last engine when rounding leaves the roll unspent", () => {
    const { slots } = slotEngines(
      [
        { id: "a", weight: 0 },
        { id: "random", weight: 1 },
      ],
      1,
      "2026-12-22",
      "u",
    );
    expect(slots).toEqual(["random"]);
    const two = slotEngines(
      [
        { id: "a", weight: 0 },
        { id: "b", weight: 0 },
        { id: "random", weight: 1 },
      ],
      2,
      "2026-12-22",
      "u",
    );
    expect(two.slots).toContain("random");
    expect(two.slots).toHaveLength(2);
  });
});

describe("computePicks (#1627)", () => {
  it("makes three distinct picks, one per engine, stable on recompute", async () => {
    const picks = await computePicks(input());
    expect(picks).toHaveLength(3);
    expect(picks.map((p) => p.slot)).toEqual([1, 2, 3]);
    expect(new Set(picks.map((p) => p.engine)).size).toBe(3);
    expect(new Set(picks.map((p) => p.albumId)).size).toBe(3);
    expect(await computePicks(input())).toEqual(picks);
    const rediscovery = picks.find((p) => p.engine === "rediscovery")!;
    expect(rediscovery.albumId).toBeLessThanOrEqual(4);
    const never = picks.find((p) => p.engine === "never_spun")!;
    expect(never.albumId).toBeGreaterThanOrEqual(5);
  });

  it("never picks an artist twice in a day", async () => {
    const sameArtist = [1, 2, 3, 4].map((albumId) =>
      candidate({ albumId, artist: albumId < 4 ? "Sade" : "Other", lastSpunAt: daysAgo(100) }),
    );
    const picks = await computePicks(input({ pool: sameArtist }));
    expect(picks.map((p) => p.artist).sort()).toEqual(["Other", "Sade"]);
  });

  it("leaves out the artists of recent picks and rested albums", async () => {
    const p = [
      candidate({ albumId: 1, artist: "Sade", lastSpunAt: daysAgo(500) }),
      candidate({ albumId: 2, artist: "Kept", lastSpunAt: daysAgo(400) }),
      candidate({ albumId: 3, artist: "Rested", eligible: false, lastSpunAt: daysAgo(1) }),
    ];
    const picks = await computePicks(input({ pool: p, recentArtists: new Set(["sade"]) }));
    expect(picks.map((x) => x.albumId)).toEqual([2]);
  });

  it("hands an empty engine's slot to a spare one, and stops when none is left", async () => {
    const empty: AlbumEngine = { id: "empty", label: "Empty", score: () => [] };
    const always: AlbumEngine = {
      id: "random",
      label: "Random",
      score: (c) => c.map((x) => ({ albumId: x.albumId, sides: [], reason: "r", score: 1 })),
    };
    const spareOne: AlbumEngine = { ...always, id: "spare" };
    const picks = await computePicks(
      input({
        config: {
          engines: [
            { id: "empty", weight: 1 },
            { id: "random", weight: 1 },
            { id: "spare", weight: 1 },
          ],
          picks: 2,
          timeZone: "UTC",
        },
        engines: { empty, random: always, spare: spareOne },
      }),
    );
    expect(picks.map((p) => p.engine).sort()).toEqual(["random", "spare"]);

    const none = await computePicks(
      input({
        config: {
          engines: [
            { id: "empty", weight: 1 },
            { id: "random", weight: 1 },
          ],
          picks: 3,
          timeZone: "UTC",
        },
        engines: { empty, random: always },
      }),
    );
    expect(none.map((p) => p.engine)).toEqual(["random"]);
  });

  it("skips engines the registry doesn't have", async () => {
    const picks = await computePicks(
      input({
        config: { engines: [...THREE, { id: "gone", weight: 1 }], picks: 4, timeZone: "UTC" },
      }),
    );
    expect(picks).toHaveLength(3);
  });

  it("copies the album and sides into the pick", async () => {
    const only = candidate({
      albumId: 42,
      title: "Hex",
      artist: "Bark Psychosis",
      sides: ["A", "B", "C", "D"],
      freeSides: ["C", "D"],
      recentSides: [{ key: "A", at: daysAgo(2) }],
      lastSpunAt: daysAgo(2),
    });
    const [pick] = await computePicks(
      input({ pool: [only], config: { engines: THREE, picks: 1, timeZone: "UTC" } }),
    );
    expect(pick).toMatchObject({
      slot: 1,
      albumId: 42,
      releaseId: "r42",
      friendId: 6,
      title: "Hex",
      sides: ["C", "D"],
      sideLevel: true,
    });
  });
});

describe("seeds", () => {
  it("is deterministic and spread out", async () => {
    expect(hashSeed("a")).toBe(hashSeed("a"));
    expect(hashSeed("a")).not.toBe(hashSeed("b"));
    const rng = seededRng(1);
    const values = Array.from({ length: 100 }, rng);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThan(1);
  });
});
