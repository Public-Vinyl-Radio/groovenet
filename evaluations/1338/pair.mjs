#!/usr/bin/env node
/**
 * Pairs #1338's two `run.mjs` runs over the frozen seeds into one results
 * file for the #1196 side-by-side (`side-by-side.mjs --compare
 * selector-pressing:selector-original`), and adds each track's two years.
 *
 *  - Arm A (`selector-pressing`): the era signal reads the pressing year,
 *    today's behaviour. A run without `--era-year`.
 *  - Arm B (`selector-original`): it reads #1354's effective year, the
 *    album's original year, else the pressing year. `--era-year original`.
 *
 * Every seed and pick gets `pressing_year` (the year arm A's era reads) and
 * `original_year` (arm B's), read from this worktree's database with
 * `trackYearSql`. The `year` a sheet shows is the effective one in both
 * arms, as the app's track rows show it since #1354, so the display gives
 * neither list away.
 *
 * The review takes seeds in the frozen order until `review_items` of them
 * have lists that differ. Seeds with the same tracks in both lists are
 * automatic ties; all of them are counted, shown or not.
 *
 *   node evaluations/1338/pair.mjs --a eval-data/1338/a --b eval-data/1338/b \
 *     --output eval-data/1338/review-results.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { trackYearSql } from "../1196/app-modules.mjs";
import { trackKey } from "../1196/metrics.mjs";
import { psqlJson, worktreeEnv } from "../1196/stack.mjs";
import { loadSeeds, RULE, SEEDS_SHA256 } from "./seeds.mjs";

export const PRESSING = "selector-pressing";
export const ORIGINAL = "selector-original";
const PROFILE = "selector";

/**
 * Every track's effective year in one library, keyed `friend_id:track_id`.
 * `expr` is another year over `tracks t` (#1365's earlier year).
 */
export function yearsSql(friendId, expr = trackYearSql("t")) {
  const id = Number(friendId);
  if (!Number.isInteger(id)) throw new Error("friend_id must be an integer");
  return `SELECT coalesce(json_object_agg(t.friend_id || ':' || t.track_id, ${expr}), '{}')
FROM tracks t WHERE t.friend_id = ${id}`;
}

/**
 * A track with both years; `year` becomes the one the app shows. `extra`
 * maps more fields to their years by key (#1365's `earlier_year`).
 */
export function withYears(track, years, extra = {}) {
  const original = years[trackKey(track)];
  const more = Object.fromEntries(
    Object.entries(extra).map(([field, map]) => [field, map[trackKey(track)] ?? null]),
  );
  return {
    ...track,
    pressing_year: track.year ?? null,
    original_year: original === undefined ? null : original,
    ...more,
    year: original ?? null,
  };
}

/** Same tracks in both lists, in any order. */
export function sameTracks(x, y) {
  const a = new Set(x.map(trackKey));
  return a.size === y.length && y.every((t) => a.has(trackKey(t)));
}

/**
 * The paired results. `a` and `b` are the runs' `results.json`; both must be
 * over the frozen seeds, with `b` (only) asking for `eraYear`. #1365 passes
 * its own seeds hash, era year, labels and extra years.
 */
export function pairArms(
  a,
  b,
  seeds,
  years,
  {
    reviewItems = RULE.review_items,
    seedsSha256 = SEEDS_SHA256,
    eraYear = "original",
    labels: [armA, armB] = [PRESSING, ORIGINAL],
    extraYears = {},
  } = {},
) {
  if (a.seeds_sha256 !== seedsSha256 || b.seeds_sha256 !== seedsSha256)
    throw new Error("Both runs must be over the frozen seeds");
  if (a.era_year !== undefined) throw new Error("Arm A must be a run without --era-year");
  if (b.era_year !== eraYear) throw new Error(`Arm B must be a run with --era-year ${eraYear}`);
  const byKey = (run) => new Map(run.seeds.map((s) => [s.key, s]));
  const ra = byKey(a);
  const rb = byKey(b);
  const rows = seeds.tracks.map((t) => {
    const key = trackKey(t);
    const x = ra.get(key);
    const y = rb.get(key);
    if (!x?.lists[PROFILE] || !y?.lists[PROFILE])
      throw new Error(`Seed ${key} has no ${PROFILE} list in both runs`);
    const list = (l) => ({ ...l, picks: l.picks.map((p) => withYears(p, years, extraYears)) });
    const lists = { [armA]: list(x.lists[PROFILE]), [armB]: list(y.lists[PROFILE]) };
    return {
      ...x,
      stratum: t.stratum,
      seed: withYears(x.seed, years, extraYears),
      lists,
      identical: sameTracks(lists[armA].picks, lists[armB].picks),
    };
  });
  const review = [];
  let differing = 0;
  for (const row of rows) {
    if (differing === reviewItems) break;
    review.push(row);
    if (!row.identical) differing++;
  }
  return {
    // Similarities from both runs: arm B's picks aren't all in arm A's.
    all: { ...a, sims: { ...a.sims, ...b.sims }, profiles: [armA, armB], seeds: rows },
    review: {
      kind: a.kind,
      schema_version: a.schema_version,
      seeds_sha256: a.seeds_sha256,
      profiles: [armA, armB],
      seeds: review,
    },
    counts: {
      seeds: rows.length,
      identical: rows.filter((r) => r.identical).length,
      in_review: review.length,
      to_review: differing,
      review_ties: review.filter((r) => r.identical).length,
    },
  };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = args.indexOf(name);
    return i < 0 ? fallback : args[i + 1];
  };
  const read = (dir) => JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
  const root = join(import.meta.dirname, "..", "..");
  const seeds = loadSeeds();
  const years = psqlJson(worktreeEnv(root).project, yearsSql(seeds.rule.friend_id)) ?? {};
  const paired = pairArms(read(opt("--a")), read(opt("--b")), seeds, years);
  const output = opt("--output");
  writeFileSync(output, JSON.stringify(paired.review) + "\n", { flag: "wx", mode: 0o600 });
  writeFileSync(output.replace(/\.json$/, "-all.json"), JSON.stringify(paired.all) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      ...paired.counts,
      compare: `${PRESSING}:${ORIGINAL}`,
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
