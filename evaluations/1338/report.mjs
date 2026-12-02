#!/usr/bin/env node
/**
 * Metrics for #1338: Selector's lists with the era signal on the pressing
 * year (arm A) and on the original year (arm B), from `pair.mjs`'s `-all`
 * file. The #1196 metrics (`listMetrics` via `perSeedMetrics`), each arm
 * measured twice:
 *
 *  - **by pressing year**: seed and picks bucketed by `pressing_year`, what
 *    arm A optimises;
 *  - **by original year**: bucketed by `original_year` (the original, else
 *    the pressing), what arm B optimises.
 *
 * Era fit is same era, era ±1 and mean |Δyear|; then genre overlap, vibe
 * similarity and distinct artists, which don't depend on the view. Paired
 * per seed (B against A) with #1196's sign test, overall and per stratum.
 * Also the Jaccard between the arms' lists and how many are identical.
 *
 *   node evaluations/1338/report.mjs --paired eval-data/1338/review-results-all.json \
 *     [--output eval-data/1338/summary.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { computeEraBucket } from "../1196/app-modules.mjs";
import { jaccard, macro, paired } from "../1196/metrics.mjs";
import { perSeedMetrics } from "../1196/report.mjs";
import { ORIGINAL, PRESSING } from "./pair.mjs";

export const VIEWS = { pressing: "pressing_year", original: "original_year" };
export const STRATA = ["reissue", "track_year", "random"];

/** One metric per row: its path, how to print it, and which way is better. */
export const METRICS = [
  { path: "era.same", label: "Same era", fmt: "pct", better: "higher", view: true },
  { path: "era.near", label: "Era ±1", fmt: "pct", better: "higher", view: true },
  { path: "era.mean_abs_year", label: "|Δyear|", fmt: "1", better: "lower", view: true },
  { path: "era.coverage", label: "Era known", fmt: "pct", better: "higher", view: true },
  { path: "genre.mean", label: "Genre overlap", fmt: "2", better: "higher" },
  { path: "vibe.mean", label: "Vibe similarity", fmt: "3", better: "higher" },
  { path: "artists", label: "Distinct artists", fmt: "1", better: "higher" },
];

/** A track with its era and year taken from one of its two years. */
export function asView(track, field) {
  const year = track[field] ?? null;
  return { ...track, year, era: year === null ? null : computeEraBucket(String(year)) };
}

/** The paired results with every seed and pick seen through one year. */
export function viewOf(results, field) {
  return {
    ...results,
    profiles: results.profiles.map((id) => ({ id })),
    seeds: results.seeds.map((s) => ({
      ...s,
      seed: asView(s.seed, field),
      lists: Object.fromEntries(
        Object.entries(s.lists).map(([id, l]) => [
          id,
          { ...l, picks: l.picks.map((p) => asView(p, field)) },
        ]),
      ),
    })),
  };
}

/**
 * #1338's arms, strata and views. #1365 passes its own: arm ids (control
 * first), stratum names, `{ view: field }` and the two columns' labels.
 */
export const DEFAULTS = {
  arms: [PRESSING, ORIGINAL],
  strata: STRATA,
  views: VIEWS,
  labels: ["A (pressing)", "B (original)"],
};

/** Per arm and view, the per-seed metrics; `filter` keeps some seeds. */
export function measure(results, filter = () => true, views = VIEWS) {
  const kept = { ...results, seeds: results.seeds.filter(filter) };
  const out = {};
  for (const [view, field] of Object.entries(views))
    out[view] = perSeedMetrics(viewOf(kept, field));
  return { seeds: kept.seeds.length, perSeed: out, rows: kept.seeds };
}

/** Means for A and B and the paired tally of B against A, for every metric and view. */
export function summarise({ seeds, perSeed, rows }, [armA, armB] = DEFAULTS.arms) {
  const metrics = {};
  const views = Object.keys(perSeed);
  for (const m of METRICS)
    for (const view of m.view ? views : [views[0]]) {
      const a = perSeed[view][armA];
      const b = perSeed[view][armB];
      metrics[m.view ? `${m.path}@${view}` : m.path] = {
        a: macro(a, m.path).mean,
        b: macro(b, m.path).mean,
        ...paired(b, a, m.path, m.better),
      };
    }
  const jac = rows.map((r) => jaccard(r.lists[armA].picks, r.lists[armB].picks));
  return {
    seeds,
    identical: rows.filter((r) => r.identical).length,
    jaccard: jac.length ? jac.reduce((x, y) => x + y, 0) / jac.length : null,
    metrics,
  };
}

export function report(results, { arms, strata: names, views } = DEFAULTS) {
  const overall = summarise(measure(results, undefined, views), arms);
  const strata = Object.fromEntries(
    names.map((k) => [
      k,
      summarise(
        measure(results, (s) => s.stratum?.kind === k, views),
        arms,
      ),
    ]),
  );
  return { overall, strata };
}

const fmt = (kind, v) =>
  v === null || v === undefined
    ? "–"
    : kind === "pct"
      ? `${Math.round(v * 100)}%`
      : Number(v).toFixed(Number(kind));

/** The markdown tables: overall, then one row block per stratum. */
export function renderReport(
  { overall, strata },
  { views = VIEWS, labels = DEFAULTS.labels } = {},
) {
  const [la, lb] = labels;
  const arm = lb.split(" ")[0];
  const header = [
    `| Metric | By | ${la} | ${lb} | ${arm} wins–losses (ties) | Sign test p |`,
    "| --- | --- | --- | --- | --- | --- |",
  ];
  const lines = [
    `Seeds ${overall.seeds}, identical lists ${overall.identical}, mean Jaccard A–${arm} ${fmt("2", overall.jaccard)}.`,
    "",
    ...header,
  ];
  const rows = (summary) =>
    METRICS.flatMap((m) =>
      (m.view ? Object.keys(views) : ["–"]).map((view) => {
        const r = summary.metrics[m.view ? `${m.path}@${view}` : m.path];
        return `| ${m.label} | ${view === "–" ? "–" : `${view} year`} | ${fmt(m.fmt, r.a)} | ${fmt(m.fmt, r.b)} | ${r.wins}–${r.losses} (${r.ties}) | ${fmt("3", r.sign_test_p)} |`;
      }),
    );
  lines.push(...rows(overall));
  for (const [kind, summary] of Object.entries(strata)) {
    lines.push(
      "",
      `**${kind}**: ${summary.seeds} seeds, ${summary.identical} identical, Jaccard ${fmt("2", summary.jaccard)}`,
      "",
      ...header,
      ...rows(summary),
    );
  }
  return lines.join("\n") + "\n";
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i < 0 ? fallback : args[i + 1];
  };
  const results = JSON.parse(
    readFileSync(opt("--paired", "eval-data/1338/review-results-all.json"), "utf8"),
  );
  const summary = report(results);
  writeFileSync(
    opt("--output", "eval-data/1338/summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
    { mode: 0o600 },
  );
  process.stdout.write(renderReport(summary));
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
