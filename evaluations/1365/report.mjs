#!/usr/bin/env node
/**
 * Metrics for #1365 through #1338's `report.mjs`: Selector's lists with the
 * era signal on the pressing year (A) and on the earlier year (C), from
 * `pair.mjs`'s `-all` file. Each arm is measured by three years: the
 * pressing (what A optimises), the original (#1338's B, the year the app
 * shows) and the earlier (what C optimises). The era metrics are circular:
 * each arm wins era fit on its own year, so they can't pick an arm.
 *
 * With `--sheet` and `--key` it also scores the owner's blind review per
 * stratum (`tallySideBySide` on each stratum's items and automatic ties).
 *
 *   node evaluations/1365/report.mjs [--paired eval-data/1365/review-results-all.json]
 *     [--output eval-data/1365/summary.json]
 *     [--sheet eval-data/1365/review.json --key eval-data/1365/review-key.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { tallySideBySide } from "../1196/side-by-side.mjs";
import { renderReport, report } from "../1338/report.mjs";
import { EARLIER, PRESSING } from "./pair.mjs";
import { STRATA } from "./seeds.mjs";

export const OPTIONS = {
  arms: [PRESSING, EARLIER],
  strata: STRATA,
  views: { pressing: "pressing_year", original: "original_year", earlier: "earlier_year" },
  labels: ["A (pressing)", "C (earlier)"],
};

export const reportEarlier = (results) => report(results, OPTIONS);
export const renderEarlier = (summary) => renderReport(summary, OPTIONS);

/**
 * The review's tally per stratum. `strata` maps a seed key to its stratum
 * (from the paired results). Each stratum keeps its own items and ties.
 */
export function tallyByStratum(sheet, key, strata, names = STRATA) {
  return Object.fromEntries(
    names.map((name) => {
      const inStratum = (seedKey) => strata[seedKey] === name;
      const items = sheet.items.filter((i) => inStratum(key.items[i.id]?.seed));
      const sub = { ...key, auto_ties: key.auto_ties.filter(inStratum) };
      return [name, tallySideBySide({ ...sheet, items }, sub)];
    }),
  );
}

/** The per-stratum tally as a markdown table, one question. */
export function renderTally(byStratum, question = "mix") {
  const [a, c] = OPTIONS.arms;
  const lines = [
    `| Stratum | Items | C (earlier) | A (pressing) | Same | Auto ties | p |`,
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const [name, t] of Object.entries(byStratum)) {
    const r = t[question];
    const p =
      r.sign_test_p === null || r.sign_test_p === undefined ? "–" : r.sign_test_p.toFixed(3);
    lines.push(
      `| \`${name}\` | ${t.items} | ${r[c]} | ${r[a]} | ${r.same} | ${r.auto_tie} | ${p} |`,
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
    readFileSync(opt("--paired", "eval-data/1365/review-results-all.json"), "utf8"),
  );
  const summary = reportEarlier(results);
  const out = { ...summary };
  process.stdout.write(renderEarlier(summary));
  if (opt("--sheet")) {
    const sheet = JSON.parse(readFileSync(opt("--sheet"), "utf8"));
    const key = JSON.parse(readFileSync(opt("--key"), "utf8"));
    const strata = Object.fromEntries(results.seeds.map((s) => [s.key, s.stratum?.kind]));
    out.review = {
      overall: tallySideBySide(sheet, key),
      strata: tallyByStratum(sheet, key, strata),
    };
    for (const q of ["mix", "set"])
      process.stdout.write(`\n**Review, ${q}**\n\n${renderTally(out.review.strata, q)}`);
  }
  writeFileSync(
    opt("--output", "eval-data/1365/summary.json"),
    JSON.stringify(out, null, 2) + "\n",
    {
      mode: 0o600,
    },
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
