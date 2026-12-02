#!/usr/bin/env node
/**
 * The frozen seed set for #1365: does the era signal read better from an
 * album's original year only where that moves the year earlier (arm C,
 * `era_year: "original_earlier"`) than from the pressing year (arm A, today)?
 * Chosen by a fixed rule before any arm-C list is seen, reusing #1338's
 * helpers (`evaluations/1338/seeds.mjs`). The rule is pure: the same
 * catalogue gives the same seeds, byte for byte.
 *
 * A track has three years: the pressing (`tracks.year`, arm A), #1354's
 * effective year (`trackYearSql`, #1338's arm B) and the earlier of the
 * album's original year and the track's own (`trackEarlierYearSql`, arm C).
 * Each era is `computeEraBucket` of one of them.
 *
 * Track seeds, from one library's live tracks with both serving embeddings,
 * at most one per release, none from #1196's frozen or holdout sets and none
 * from #1338's set or its releases:
 *  - `reissue`: arm C moves the seed's era, on a reissue album (original
 *    year before the pressing, or the pressing unknown). Round-robin over C's
 *    eras. The case #1338's review favoured, 11–1.
 *  - `album_year`: arm C moves the era on an album that isn't a reissue: the
 *    track carries a later year than its album, and C takes the album's.
 *  - `b_only`: arm B would move the era but C doesn't, because the track
 *    already carries an earlier year than its album (Kid A Mnesia). #1338's
 *    `track_year` cost; here the seed's era stays, so the lists differ only
 *    through the candidates.
 *  - `random`: no arm moves the era, at random. The holdout.
 *
 * Shuffled once; the review takes seeds in that order until `review_items`
 * of them have lists that differ (`pair.mjs`).
 *
 *   node evaluations/1365/seeds.mjs --output evaluations/1365/seeds.json \
 *     [--catalogue-out eval-data/1365/catalogue.json]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rng } from "../1170/score-judgments.mjs";
import { computeEraBucket, trackEarlierYearSql, trackYearSql } from "../1196/app-modules.mjs";
import { psqlJson, worktreeEnv } from "../1196/stack.mjs";
import {
  byId,
  keyOf,
  onePerRelease,
  roundRobin,
  serialize,
  sha256,
  shuffled,
  verifySeeds as verify1338,
} from "../1338/seeds.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const RULE_NAME = "1365-era-earlier";

/** Set when the frozen set is committed; `loadSeeds` refuses any other bytes. */
export const SEEDS_SHA256 = "b9c803691934915ad0c8e2ec19afe16633e0e0096a3030ba64d9ccb6f88b55df";

export const RULE = {
  friend_id: 6,
  random_seed: 1365,
  reissue: 14,
  album_year: 3,
  b_only: 4,
  random: 7,
  review_items: 20,
  exclude: [
    "evaluations/1196/seeds.json",
    "evaluations/1196/seeds-holdout.json",
    "evaluations/1338/seeds.json",
  ],
  // Whole releases skipped too: #1338 asked the same question of them.
  exclude_releases_of: ["evaluations/1338/seeds.json"],
};

export const STRATA = ["reissue", "album_year", "b_only", "random"];

const eraOfYear = (year) =>
  year === null || year === undefined ? null : computeEraBucket(String(year));

/** A catalogue track's three eras: A's (pressing), B's (original) and C's (earlier). */
export function erasOf(track) {
  return {
    pressing: eraOfYear(track.year),
    original: eraOfYear(track.effective_year),
    earlier: eraOfYear(track.earlier_year),
  };
}

/** Which stratum a track belongs to. */
export function stratumOf(track) {
  const { pressing, original, earlier } = erasOf(track);
  if (earlier !== pressing) return track.reissue ? "reissue" : "album_year";
  return original !== pressing ? "b_only" : "random";
}

/**
 * `catalogue`: `{ tracks: [{ track_id, friend_id, release_id, year,
 * effective_year, earlier_year, reissue }] }`. `exclude`: track keys never to
 * pick; `excludeReleases`: release ids never to pick from.
 */
export function selectSeeds(catalogue, rule = RULE, exclude = [], excludeReleases = []) {
  const random = rng(rule.random_seed);
  const skip = new Set(exclude);
  const skipRelease = new Set(excludeReleases);
  const pool = catalogue.tracks
    .filter(
      (t) =>
        t.friend_id === rule.friend_id && !skip.has(keyOf(t)) && !skipRelease.has(t.release_id),
    )
    .sort(byId);
  const used = new Set();
  const take = (name, n, pick = (ts) => ts.slice(0, n)) => {
    const ts = onePerRelease(
      pool.filter((t) => stratumOf(t) === name && !used.has(t.release_id)),
      random,
    );
    const out = pick(ts);
    for (const t of out) used.add(t.release_id);
    return out.map((t) => [name, t]);
  };
  const picked = [
    ...take("reissue", rule.reissue, (ts) =>
      roundRobin(ts, rule.reissue, (t) => erasOf(t).earlier),
    ),
    ...take("album_year", rule.album_year),
    ...take("b_only", rule.b_only),
    ...take("random", rule.random),
  ];
  return {
    kind: "1196-seeds",
    schema_version: 1,
    rule: { name: RULE_NAME, ...rule },
    catalogue_sha256: sha256(canonical(catalogue)),
    tracks: shuffled(picked, random).map(([kind, t]) => {
      const eras = erasOf(t);
      return {
        track_id: t.track_id,
        friend_id: t.friend_id,
        stratum: {
          kind,
          era: eras.pressing,
          original_era: eras.original,
          earlier_era: eras.earlier,
        },
      };
    }),
    playlists: [],
  };
}

/** The catalogue in a fixed order, so its hash doesn't depend on SQL row order. */
export function canonical(catalogue) {
  const tracks = [...catalogue.tracks].sort(byId).map((t) => ({
    track_id: t.track_id,
    friend_id: t.friend_id,
    release_id: t.release_id ?? null,
    year: t.year ?? null,
    effective_year: t.effective_year ?? null,
    earlier_year: t.earlier_year ?? null,
    reissue: !!t.reissue,
  }));
  return JSON.stringify({ tracks });
}

export const verifySeeds = (raw, expected = SEEDS_SHA256) => verify1338(raw, expected, RULE_NAME);

export function loadSeeds(path = join(HERE, "seeds.json"), expected = SEEDS_SHA256) {
  return verifySeeds(readFileSync(path, "utf8"), expected);
}

const readSeedFile = (root, file) => JSON.parse(readFileSync(join(root, file), "utf8")).tracks;

/** Every track key in the files `rule.exclude` names. */
export function excludedKeys(root, rule = RULE) {
  return rule.exclude.flatMap((file) => readSeedFile(root, file).map(keyOf));
}

/** The releases of the tracks in `rule.exclude_releases_of`, looked up in the catalogue. */
export function excludedReleases(root, catalogue, rule = RULE) {
  const releaseOf = new Map(catalogue.tracks.map((t) => [keyOf(t), t.release_id]));
  return rule.exclude_releases_of
    .flatMap((file) => readSeedFile(root, file).map((t) => releaseOf.get(keyOf(t))))
    .filter((r) => r !== undefined && r !== null);
}

/** One library's tracks with both serving embeddings, and their three years. */
export function catalogueSql(friendId) {
  const id = Number(friendId);
  if (!Number.isInteger(id)) throw new Error("friend_id must be an integer");
  return `
WITH serving AS (
  SELECT embedding_type, serving_model, serving_template_version FROM embedding_model_settings
), has AS (
  SELECT e.track_id, e.friend_id
  FROM track_embeddings e JOIN serving s ON s.embedding_type = e.embedding_type
    AND s.serving_model = e.model AND s.serving_template_version = e.template_version
  WHERE e.friend_id = ${id} AND e.embedding_type IN ('identity', 'audio_vibe')
  GROUP BY 1, 2 HAVING count(DISTINCT e.embedding_type) = 2
)
SELECT json_build_object('tracks', coalesce(json_agg(json_build_object(
    'track_id', t.track_id, 'friend_id', t.friend_id, 'release_id', t.release_id,
    'year', t.year, 'effective_year', ${trackYearSql("t")},
    'earlier_year', ${trackEarlierYearSql("t")},
    'reissue', coalesce(a.original_year < album_pressing_year(a.year)
      OR (album_pressing_year(a.year) IS NULL AND a.original_year IS NOT NULL), false))), '[]'))
FROM tracks t
JOIN has h ON h.track_id = t.track_id AND h.friend_id = t.friend_id
LEFT JOIN albums a ON a.release_id = t.release_id AND a.friend_id = t.friend_id
WHERE t.friend_id = ${id} AND t.deleted_at IS NULL`;
}

/** How many tracks and releases fall in each stratum, before any pick. */
export function strataCounts(catalogue, rule = RULE, exclude = [], excludeReleases = []) {
  const skip = new Set(exclude);
  const skipRelease = new Set(excludeReleases);
  const out = Object.fromEntries(STRATA.map((k) => [k, { tracks: 0, releases: new Set() }]));
  for (const t of catalogue.tracks) {
    if (t.friend_id !== rule.friend_id || skip.has(keyOf(t)) || skipRelease.has(t.release_id))
      continue;
    const s = out[stratumOf(t)];
    s.tracks++;
    s.releases.add(t.release_id);
  }
  return Object.fromEntries(
    Object.entries(out).map(([k, v]) => [k, { tracks: v.tracks, releases: v.releases.size }]),
  );
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
  const output = opt("--output");
  const dryRun = args.includes("--dry-run");
  if (!output && !dryRun)
    throw new Error("Usage: node evaluations/1365/seeds.mjs --output seeds.json | --dry-run");
  const root = join(HERE, "..", "..");
  const { project } = worktreeEnv(root);
  const catalogue = psqlJson(project, catalogueSql(RULE.friend_id));
  const exclude = excludedKeys(root);
  const releases = excludedReleases(root, catalogue);
  if (dryRun) {
    console.log(JSON.stringify(strataCounts(catalogue, RULE, exclude, releases)));
    return;
  }
  const seeds = selectSeeds(catalogue, RULE, exclude, releases);
  if (opt("--catalogue-out")) {
    mkdirSync(dirname(opt("--catalogue-out")), { recursive: true });
    writeFileSync(opt("--catalogue-out"), canonical(catalogue) + "\n", { mode: 0o600 });
  }
  const text = serialize(seeds);
  writeFileSync(output, text, { flag: "wx" });
  const count = (kind) => seeds.tracks.filter((t) => t.stratum.kind === kind).length;
  console.log(
    JSON.stringify({
      tracks: seeds.tracks.length,
      ...Object.fromEntries(STRATA.map((k) => [k, count(k)])),
      catalogue_sha256: seeds.catalogue_sha256,
      seeds_sha256: sha256(text),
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
