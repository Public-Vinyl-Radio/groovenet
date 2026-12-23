import { describe, expect, it } from "vitest";
import type { StatsPickRow } from "@/server/repositories/albumOfTheDayRepository";
import { MIN_PICKS, computeEngineStats, computeVinylDays } from "../stats";

type Spec = { slot: number; hit: boolean; final?: boolean; fallback?: string | null };

/** Picks of one engine from a compact spec; days only need to be distinct. */
function picks(engine: string, specs: Spec[]): StatsPickRow[] {
  return specs.map((s, i) => ({
    pick_date: `2026-12-${String(i + 1).padStart(2, "0")}`,
    slot: s.slot,
    engine,
    fallback: s.fallback ?? null,
    hit: s.hit,
    final: s.final ?? true,
  }));
}
const times = (n: number, spec: Spec): Spec[] => Array.from({ length: n }, () => spec);

/**
 * Hand-counted fixture (every number below is counted by hand):
 *
 * random (10 scored, 2 hits = 20%): slot 1: 4 picks, 1 hit; slot 2: 3 picks, 1 hit; slot 3: 3 picks, 0 hits.
 *   Plus 2 picks from today, not final: shown, never scored.
 * rediscovery (10 scored, 5 hits = 50%): slot 1: 3, 2 hits; slot 2: 4, 2 hits; slot 3: 3, 1 hit.
 * ollama: 8 shown. 4 scored with 2 hits (50%); 2 fell back (one of them a hit, ignored); 2 are from today.
 */
const fixture = [
  ...picks("random", [
    ...times(3, { slot: 1, hit: false }),
    { slot: 1, hit: true },
    { slot: 2, hit: true },
    ...times(2, { slot: 2, hit: false }),
    ...times(3, { slot: 3, hit: false }),
    ...times(2, { slot: 1, hit: true, final: false }),
  ]),
  ...picks("rediscovery", [
    ...times(2, { slot: 1, hit: true }),
    { slot: 1, hit: false },
    ...times(2, { slot: 2, hit: true }),
    ...times(2, { slot: 2, hit: false }),
    { slot: 3, hit: true },
    ...times(2, { slot: 3, hit: false }),
  ]),
  ...picks("ollama", [
    { slot: 1, hit: true },
    { slot: 1, hit: true },
    { slot: 2, hit: false },
    { slot: 3, hit: false },
    { slot: 2, hit: true, fallback: "invalid" },
    { slot: 3, hit: false, fallback: "unavailable" },
    ...times(2, { slot: 1, hit: false, final: false }),
  ]),
];

describe("per-engine stats (#1628)", () => {
  const result = computeEngineStats(fixture, 10);
  const row = (id: string) => result.engines.find((e) => e.engine === id)!;

  it("counts picks shown, scored picks, hits and the rate, with the random baseline", () => {
    expect(row("random")).toMatchObject({
      picks: 12,
      scored: 10,
      hits: 2,
      rate: 0.2,
      fallbacks: 0,
    });
    expect(row("rediscovery")).toMatchObject({ picks: 10, scored: 10, hits: 5, rate: 0.5 });
    expect(row("rediscovery").baseline_rate).toBe(0.2);
    expect(row("random").baseline_rate).toBe(0.2);
  });

  it("scores an Ollama pick only when the model chose it, and counts the fallbacks", () => {
    expect(row("ollama")).toMatchObject({
      picks: 8,
      fallbacks: 2,
      scored: 4,
      hits: 2,
      rate: 0.5,
      enough_data: false,
    });
  });

  it("breaks the hit rate down by slot", () => {
    expect(row("random").by_slot).toEqual([
      { slot: 1, scored: 4, hits: 1, rate: 0.25 },
      { slot: 2, scored: 3, hits: 1, rate: 1 / 3 },
      { slot: 3, scored: 3, hits: 0, rate: 0 },
    ]);
    expect(row("rediscovery").by_slot).toEqual([
      { slot: 1, scored: 3, hits: 2, rate: 2 / 3 },
      { slot: 2, scored: 4, hits: 2, rate: 0.5 },
      { slot: 3, scored: 3, hits: 1, rate: 1 / 3 },
    ]);
  });

  it("orders the engines as registered and names a leader only among those with enough data", () => {
    expect(result.engines.map((e) => e.engine)).toEqual(["rediscovery", "random", "ollama"]);
    expect(result.verdict.status).toBe("ready");
    expect(result.verdict.leader).toBe("rediscovery");
    expect(result.verdict.message).toContain("Rediscovery is ahead: 50% of 10 picks played");
    expect(result.verdict.message).toContain("Random's 20% of 10");
    expect(result.verdict.message).toContain("no significance test");
  });

  it("says there isn't enough data below the minimum, naming no winner", () => {
    const small = computeEngineStats(fixture);
    expect(MIN_PICKS).toBe(30);
    expect(small.verdict.status).toBe("not_enough_data");
    expect(small.verdict.leader).toBeNull();
    expect(small.verdict.message).toContain("Not enough data yet");
    expect(small.verdict.message).toContain("30 scored picks");
    expect(small.verdict.message).toContain("Rediscovery 10, Random 10, Ollama 4");
    expect(small.engines.every((e) => !e.enough_data)).toBe(true);
  });

  it("needs the baseline's sample too", () => {
    const noBaseline = computeEngineStats([...fixture.filter((p) => p.engine !== "random")], 10);
    expect(noBaseline.verdict.status).toBe("not_enough_data");
    expect(noBaseline.engines.find((e) => e.engine === "rediscovery")!.baseline_rate).toBeNull();
  });

  it("names the best of several engines with enough data", () => {
    const rate = (engine: string, hits: number) =>
      picks(engine, [
        ...times(hits, { slot: 1, hit: true }),
        ...times(10 - hits, { slot: 1, hit: false }),
      ]);
    const lead = (a: number, b: number) =>
      computeEngineStats(
        [...rate("random", 1), ...rate("rediscovery", a), ...rate("never_spun", b)],
        10,
      ).verdict.leader;
    expect(lead(6, 3)).toBe("rediscovery");
    expect(lead(3, 6)).toBe("never_spun");
  });

  it("doesn't call an engine ahead of the baseline when it isn't", () => {
    const behind = computeEngineStats(
      [
        ...picks("random", [
          ...times(4, { slot: 1, hit: true }),
          ...times(6, { slot: 2, hit: false }),
        ]),
        ...picks("rediscovery", [{ slot: 1, hit: true }, ...times(9, { slot: 1, hit: false })]),
      ],
      10,
    );
    expect(behind.verdict).toMatchObject({ status: "ready", leader: null });
    expect(behind.verdict.message).toContain("No engine is ahead of Random yet");
  });

  it("reports an empty window, and an engine with nothing scored yet as no rate", () => {
    expect(computeEngineStats([]).verdict).toEqual({
      status: "no_picks",
      leader: null,
      message: "No picks in this window yet.",
    });
    const fresh = computeEngineStats(picks("never_spun", [{ slot: 1, hit: false, final: false }]));
    expect(fresh.engines[0]).toMatchObject({ picks: 1, scored: 0, rate: null });
    // An engine the registry doesn't know sorts last and keeps its id as its label.
    const unknown = computeEngineStats(
      [...picks("future", [{ slot: 1, hit: true }]), ...fixture],
      10,
    );
    const two = computeEngineStats([
      ...picks("zeta", [{ slot: 1, hit: true }]),
      ...picks("alpha", [{ slot: 1, hit: true }]),
    ]);
    expect(two.engines.map((e) => e.engine)).toEqual(["alpha", "zeta"]);
    expect(unknown.engines.at(-1)).toMatchObject({ engine: "future", engine_label: "future" });
  });
});

describe("vinyl days before and after the first pick (#1628)", () => {
  const dates = (from: string, ...offsets: number[]) =>
    offsets.map((o) =>
      new Date(Date.parse(`${from}T00:00:00Z`) + o * 86_400_000).toISOString().slice(0, 10),
    );

  it("compares the same number of completed listening days before and since the first pick", () => {
    // First pick 2026-12-01, today 2026-12-22: 21 completed days (1 to 21 December).
    // Before: 10 to 30 November. Hand count: 7 vinyl days before, 12 since.
    const before = dates("2026-11-10", 0, 2, 4, 6, 8, 10, 20);
    const after = dates("2026-12-01", 0, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 20);
    const result = computeVinylDays({
      firstPickDate: "2026-12-01",
      today: "2026-12-22",
      // A day outside both periods, today (not complete) and a duplicate don't count.
      vinylDays: [...before, ...after, "2026-11-09", "2026-12-22", after[0]],
    });
    expect(result.before).toEqual({
      from: "2026-11-10",
      to: "2026-11-30",
      days: 21,
      vinyl_days: 7,
      rate: 7 / 21,
    });
    expect(result.after).toEqual({
      from: "2026-12-01",
      to: "2026-12-21",
      days: 21,
      vinyl_days: 12,
      rate: 12 / 21,
    });
    expect(result.enough_data).toBe(true);
    expect(result.message).toBe(
      "Vinyl days: 7 of 21 days before, 12 of 21 since 2026-12-01 (33% → 57%).",
    );
  });

  it("says there aren't enough days yet, and still shows the counts", () => {
    const result = computeVinylDays({
      firstPickDate: "2026-12-15",
      today: "2026-12-22",
      vinylDays: ["2026-12-16", "2026-12-17", "2026-12-10"],
    });
    expect(result.enough_data).toBe(false);
    expect(result.after).toMatchObject({ days: 7, vinyl_days: 2 });
    expect(result.before).toMatchObject({ from: "2026-12-08", to: "2026-12-14", vinyl_days: 1 });
    expect(result.message).toBe(
      "Not enough days yet to compare (7 of 14): 1 of 7 days before, 2 of 7 since 2026-12-15.",
    );
  });

  it("has nothing to compare before the first day completes, or before any pick", () => {
    const today = computeVinylDays({
      firstPickDate: "2026-12-22",
      today: "2026-12-22",
      vinylDays: [],
    });
    expect(today.after).toMatchObject({ days: 0, rate: null });
    expect(today.enough_data).toBe(false);
    expect(computeVinylDays({ firstPickDate: null, today: "2026-12-22", vinylDays: [] })).toEqual({
      first_pick_date: null,
      before: null,
      after: null,
      enough_data: false,
      message: "No picks yet, so nothing to compare.",
    });
  });
});
