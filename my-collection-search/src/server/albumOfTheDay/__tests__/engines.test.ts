import { describe, expect, it } from "vitest";
import {
  engineLabel,
  ENGINE_IDS,
  neverSpunEngine,
  randomEngine,
  rediscoveryEngine,
  type EngineContext,
} from "../engines";
import { seededRng } from "../picker";
import { candidate, daysAgo, NOW } from "./fixtures";

const ctx = (over: Partial<EngineContext> = {}): EngineContext => ({
  date: "2026-12-22",
  weekday: 2,
  now: NOW,
  timeZone: "UTC",
  rng: () => 0,
  library: [],
  ...over,
});

describe("rediscovery engine", () => {
  it("prefers the well rated record that has waited longest", () => {
    const fresh = candidate({ albumId: 1, rating: 5, lastSpunAt: daysAgo(40) });
    const stale = candidate({ albumId: 2, rating: 5, lastSpunAt: daysAgo(700) });
    const poor = candidate({ albumId: 3, rating: 1, lastSpunAt: daysAgo(700) });
    const never = candidate({ albumId: 4, rating: 5, lastSpunAt: null });
    const scored = rediscoveryEngine.score([fresh, stale, poor, never], ctx());
    // Rating and staleness weigh the same: a 1★ record waiting 700 days trails a 5★ one from 40 days ago.
    expect(scored.map((s) => s.albumId)).toEqual([2, 1, 3]);
    expect(scored[0].reason).toBe("Last on the turntable a year ago, rated 5★");
    expect(scored[0].sides).toEqual([]);
  });

  it("brings a part-played record back with the sides that are waiting", () => {
    const partial = candidate({
      albumId: 5,
      title: "Hex",
      sides: ["A", "B", "C", "D"],
      freeSides: ["C", "D"],
      recentSides: [
        { key: "A", at: daysAgo(2) },
        { key: "B", at: daysAgo(1) },
      ],
      lastSpunAt: daysAgo(1),
    });
    const stale = candidate({ albumId: 6, rating: 4, lastSpunAt: daysAgo(730) });
    const [top] = rediscoveryEngine.score([stale, partial], ctx());
    expect(top).toMatchObject({
      albumId: 5,
      sides: ["C", "D"],
      reason: "You played A–B yesterday; C–D are waiting",
    });
  });

  it("dates a part play by its latest side", () => {
    const partial = candidate({
      sides: ["A", "B", "C"],
      freeSides: ["C"],
      recentSides: [
        { key: "A", at: daysAgo(1) },
        { key: "B", at: daysAgo(3) },
      ],
      lastSpunAt: daysAgo(1),
    });
    expect(rediscoveryEngine.score([partial], ctx())[0].reason).toBe(
      "You played A–B yesterday; C is waiting",
    );
  });

  it("says a single waiting side is", () => {
    const partial = candidate({
      sides: ["A", "B"],
      freeSides: ["B"],
      recentSides: [{ key: "A", at: new Date("2026-12-18T20:00:00Z") }],
      lastSpunAt: new Date("2026-12-18T20:00:00Z"),
    });
    expect(rediscoveryEngine.score([partial], ctx())[0].reason).toBe(
      "You played A on Friday; B is waiting",
    );
  });
});

describe("never spun engine", () => {
  it("ranks by the record's own rating, then the artist's, then the label's", () => {
    const rated = candidate({ albumId: 1, rating: 4 });
    const byArtist = candidate({ albumId: 2, artist: "Sade" });
    const byLabel = candidate({ albumId: 3, artist: "Nobody", label: "Strut" });
    const unknown = candidate({ albumId: 4, dateAdded: new Date("2019-05-01") });
    const bare = candidate({ albumId: 5 });
    const spun = candidate({ albumId: 6, rating: 5, lastSpunAt: daysAgo(3) });
    const library = [
      rated,
      byArtist,
      byLabel,
      unknown,
      bare,
      spun,
      candidate({ artist: "sade ", rating: 5 }),
      candidate({ artist: "Someone", label: "strut", rating: 2 }),
    ];
    const scored = neverSpunEngine.score(
      [rated, byArtist, byLabel, unknown, bare, spun],
      ctx({ library }),
    );
    // Unknown quality (4, 5) sits between a good prior and a poor one.
    expect(scored.map((s) => s.albumId)).toEqual([2, 1, 4, 5, 3]);
    const reasons = Object.fromEntries(scored.map((s) => [s.albumId, s.reason]));
    expect(reasons).toEqual({
      1: "Never played, rated 4★",
      2: "Never played; you rate Sade's other records 5★",
      3: "Never played; you rate other releases on Strut 2★",
      4: "Never played since you added it in 2019",
      5: "Never played",
    });
  });

  it("offers only the free sides of a part-rested record", () => {
    const c = candidate({ sides: ["A", "B", "C"], freeSides: ["C"] });
    expect(neverSpunEngine.score([c], ctx())[0].sides).toEqual(["C"]);
  });
});

describe("random baseline", () => {
  it("shuffles the pool with the seeded generator", () => {
    const pool = [1, 2, 3, 4, 5].map((albumId) => candidate({ albumId }));
    const a = randomEngine.score(pool, ctx({ rng: seededRng(7) })).map((s) => s.albumId);
    const b = randomEngine.score(pool, ctx({ rng: seededRng(7) })).map((s) => s.albumId);
    expect(a).toEqual(b);
    expect([...a].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(randomEngine.score(pool, ctx())[0].reason).toBe("A random pull from the shelf");
  });

  it("is registered with the others", () => {
    expect(ENGINE_IDS).toEqual(["rediscovery", "never_spun", "random", "ollama"]);
    expect(engineLabel("ollama")).toBe("Ollama");
    expect(engineLabel("never_spun")).toBe("Never spun");
    expect(engineLabel("future")).toBe("future");
  });
});
