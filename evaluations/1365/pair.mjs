#!/usr/bin/env node
/**
 * Pairs #1365's two `run.mjs` runs over its frozen seeds for the #1196
 * side-by-side (`side-by-side.mjs --compare selector-pressing:selector-earlier`),
 * through #1338's `pairArms`:
 *
 *  - Arm A (`selector-pressing`): the era signal reads the pressing year,
 *    today's behaviour. A run without `--era-year`.
 *  - Arm C (`selector-earlier`): it reads the earlier of the album's original
 *    year and the track's own. `--era-year original_earlier`.
 *
 * Every seed and pick gets `pressing_year` (A's), `original_year` (#1338's
 * B, the year the app shows) and `earlier_year` (C's). The sheet's `year` is
 * the one the app shows, in both lists, so the display gives neither away.
 *
 *   node evaluations/1365/pair.mjs --a eval-data/1365/a --c eval-data/1365/c \
 *     --output eval-data/1365/review-results.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { trackEarlierYearSql } from "../1196/app-modules.mjs";
import { psqlJson, worktreeEnv } from "../1196/stack.mjs";
import { pairArms, PRESSING, yearsSql } from "../1338/pair.mjs";
import { loadSeeds, RULE, SEEDS_SHA256 } from "./seeds.mjs";

export { PRESSING };
export const EARLIER = "selector-earlier";
export const ERA_YEAR = "original_earlier";

/** #1338's pairing with #1365's seeds, arm and years. */
export function pairEarlier(
  a,
  c,
  seeds,
  years,
  earlierYears,
  { reviewItems = RULE.review_items } = {},
) {
  return pairArms(a, c, seeds, years, {
    reviewItems,
    seedsSha256: SEEDS_SHA256,
    eraYear: ERA_YEAR,
    labels: [PRESSING, EARLIER],
    extraYears: { earlier_year: earlierYears },
  });
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
  const read = (dir) => JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
  const root = join(import.meta.dirname, "..", "..");
  const seeds = loadSeeds();
  const { project } = worktreeEnv(root);
  const years = psqlJson(project, yearsSql(seeds.rule.friend_id)) ?? {};
  const earlier = psqlJson(project, yearsSql(seeds.rule.friend_id, trackEarlierYearSql("t"))) ?? {};
  const paired = pairEarlier(read(opt("--a")), read(opt("--c")), seeds, years, earlier);
  const output = opt("--output");
  writeFileSync(output, JSON.stringify(paired.review) + "\n", { flag: "wx", mode: 0o600 });
  writeFileSync(output.replace(/\.json$/, "-all.json"), JSON.stringify(paired.all) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      ...paired.counts,
      compare: `${PRESSING}:${EARLIER}`,
      sample: paired.counts.in_review,
    }),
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
