import type { AlbumOfTheDayEngineStats, AlbumOfTheDayStatsResponse } from "@groovenet/contracts";
import type { StatsPickRow } from "@/server/repositories/albumOfTheDayRepository";
import { BASELINE_ENGINE } from "./config";
import { addDays, dayNumber } from "./dates";
import { ENGINE_IDS, engineLabel } from "./engines";

/**
 * Per-engine stats for album of the day (#1628), pure so the numbers are
 * tested against hand counts.
 *
 * - **Shown:** every stored pick in the window (a day is only stored when it
 *   was pushed).
 * - **Scored:** picks from days whose listening window has closed and was
 *   evaluated after it closed, so a hit is final. That is the sample size.
 *   An Ollama pick that fell back is shown and counted as a fallback, but not
 *   scored: the rule-based pick says nothing about the model.
 * - **Hit rate:** hits / scored, where a hit is a fingerprinted vinyl spin of
 *   the album between the push and the end of the listening day (phase 1).
 * - **Baseline:** the random engine's hit rate over the same window.
 * - **Enough data:** at least `MIN_PICKS` scored picks for an engine and for
 *   the baseline. Below that no winner is named. There is no significance
 *   test: with ~30 picks a rate carries roughly ±15 points of noise, and the
 *   table shows the sample size so you can judge that yourself.
 */

export const MIN_PICKS = 30;
/** The vinyl-day comparison needs this many days on each side. */
export const MIN_VINYL_DAYS = 14;

type Tally = { scored: number; hits: number };
const rate = (t: Tally) => (t.scored ? t.hits / t.scored : null);
const pct = (value: number) => `${Math.round(value * 100)}%`;

const engineOrder = (id: string) => {
  const i = ENGINE_IDS.indexOf(id);
  return i < 0 ? ENGINE_IDS.length : i;
};

export function computeEngineStats(
  picks: StatsPickRow[],
  minPicks = MIN_PICKS,
): Pick<AlbumOfTheDayStatsResponse, "engines" | "verdict"> {
  const byEngine = new Map<string, StatsPickRow[]>();
  for (const pick of picks) byEngine.set(pick.engine, [...(byEngine.get(pick.engine) ?? []), pick]);

  const tally = (rows: StatsPickRow[]): Tally => {
    const scored = rows.filter((p) => p.final && !p.fallback);
    return { scored: scored.length, hits: scored.filter((p) => p.hit).length };
  };
  const baselineRate = rate(tally(byEngine.get(BASELINE_ENGINE) ?? []));
  const baselineScored = tally(byEngine.get(BASELINE_ENGINE) ?? []).scored;

  const engines: AlbumOfTheDayEngineStats[] = [...byEngine.entries()]
    .sort(([a], [b]) => engineOrder(a) - engineOrder(b) || a.localeCompare(b))
    .map(([engine, rows]) => {
      const t = tally(rows);
      const slots = [...new Set(rows.map((p) => p.slot))].sort((a, b) => a - b);
      return {
        engine,
        engine_label: engineLabel(engine),
        picks: rows.length,
        fallbacks: rows.filter((p) => p.fallback).length,
        scored: t.scored,
        hits: t.hits,
        rate: rate(t),
        enough_data: t.scored >= minPicks,
        baseline_rate: baselineRate,
        by_slot: slots.map((slot) => {
          const s = tally(rows.filter((p) => p.slot === slot));
          return { slot, ...s, rate: rate(s) };
        }),
      };
    });

  if (!picks.length) {
    return {
      engines,
      verdict: { status: "no_picks", leader: null, message: "No picks in this window yet." },
    };
  }
  const contenders = engines.filter((e) => e.engine !== BASELINE_ENGINE && e.enough_data);
  if (baselineScored < minPicks || !contenders.length) {
    const counts = engines.map((e) => `${e.engine_label} ${e.scored}`).join(", ");
    return {
      engines,
      verdict: {
        status: "not_enough_data",
        leader: null,
        message: `Not enough data yet to compare engines: each needs ${minPicks} scored picks, and Random too (${counts}).`,
      },
    };
  }
  // Both have at least `minPicks` scored picks, so their rates exist.
  const leaderRate = (e: AlbumOfTheDayEngineStats) => e.rate!;
  const leader = contenders.reduce((best, e) => (leaderRate(e) > leaderRate(best) ? e : best));
  const ahead = leaderRate(leader) > baselineRate!;
  return {
    engines,
    verdict: {
      status: "ready",
      leader: ahead ? leader.engine : null,
      message: ahead
        ? `${leader.engine_label} is ahead: ${pct(leaderRate(leader))} of ${leader.scored} picks played, against Random's ${pct(baselineRate!)} of ${baselineScored}. Small samples are noisy; no significance test.`
        : `No engine is ahead of Random yet (best: ${leader.engine_label} ${pct(leaderRate(leader))} of ${leader.scored}, Random ${pct(baselineRate!)} of ${baselineScored}).`,
    },
  };
}

/**
 * The vinyl-day rate since the feature started against the same number of
 * days before its first pick. Days are listening days (03:00 to 03:00); only
 * completed ones count, so today is left out. `vinylDays` are the listening
 * days that had a vinyl spin, in any range.
 */
export function computeVinylDays(input: {
  firstPickDate: string | null;
  today: string;
  vinylDays: string[];
  minDays?: number;
}): AlbumOfTheDayStatsResponse["vinyl_days"] {
  const { firstPickDate, today, vinylDays, minDays = MIN_VINYL_DAYS } = input;
  if (!firstPickDate) {
    return {
      first_pick_date: null,
      before: null,
      after: null,
      enough_data: false,
      message: "No picks yet, so nothing to compare.",
    };
  }
  const lastDone = addDays(today, -1);
  const days = Math.max(0, dayNumber(lastDone) - dayNumber(firstPickDate) + 1);
  const period = (from: string, to: string) => {
    const set = new Set(vinylDays.filter((d) => d >= from && d <= to));
    return {
      from,
      to,
      days,
      vinyl_days: set.size,
      rate: days ? set.size / days : null,
    };
  };
  const after = period(firstPickDate, lastDone);
  const before = period(addDays(firstPickDate, -days), addDays(firstPickDate, -1));
  const enough = days >= minDays;
  const line = `${before.vinyl_days} of ${days} days before, ${after.vinyl_days} of ${days} since ${firstPickDate}`;
  return {
    first_pick_date: firstPickDate,
    before,
    after,
    enough_data: enough,
    message: enough
      ? `Vinyl days: ${line} (${pct(before.rate!)} → ${pct(after.rate!)}).`
      : `Not enough days yet to compare (${days} of ${minDays}): ${line}.`,
  };
}
