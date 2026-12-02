#!/usr/bin/env node
/**
 * The frozen seed set for #1338's gated step: does the era signal read better
 * from an album's original year than from the pressing year? Chosen by a
 * fixed rule before any list is seen. The rule (`selectSeeds`) is pure: the
 * same catalogue gives the same seeds, byte for byte.
 *
 * A track's two years are the one the era signal reads today (`tracks.year`,
 * the pressing) and the one arm B reads, #1354's `trackYearSql`: the album's
 * original year, else the pressing year. Its two eras are `computeEraBucket`
 * of each, as the ranker computes them.
 *
 * Track seeds, from one library's live tracks with both serving embeddings,
 * at most one per release, none from #1196's frozen or holdout sets:
 *  - `reissue`: on an album whose original year is earlier than its pressing
 *    (or the pressing is unknown), with the era moving earlier: the track's
 *    year is unknown or later than the original. Round-robin over the
 *    original eras, so the decades spread. The case #1338 is about.
 *  - `track_year`: any other track whose era moves. Its own year differs from
 *    its album's (a compilation such as Kid A Mnesia, whose tracks carry 2000
 *    and the album 2021), and arm B replaces it with the album's, since that
 *    is #1354's rule, often moving it later.
 *  - `random`: the era doesn't move, at random. The holdout: the arms differ
 *    only through the candidates.
 *
 * The tracks are then shuffled once, and that order is the review's: the
 * sheet takes seeds in this order until it has `review_items` whose lists
 * differ (`pair.mjs`).
 *
 * The output is a `1196-seeds` file (`run.mjs` reads it) holding ids and
 * eras only, so it can be committed. Its SHA-256 is `SEEDS_SHA256`.
 *
 *   node evaluations/1338/seeds.mjs --output evaluations/1338/seeds.json \
 *     [--catalogue-out eval-data/1338/catalogue.json]
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rng } from "../1170/score-judgments.mjs";
import { computeEraBucket, trackYearSql } from "../1196/app-modules.mjs";
import { psqlJson, worktreeEnv } from "../1196/stack.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Set when the frozen set is committed; `loadSeeds` refuses any other bytes. */
export const SEEDS_SHA256 = "4fb1c3bc80db034feae4cd0cf9c25a03afc874672fc7e7bf300aad2ccb5a4c53";

export const RULE = {
  friend_id: 6,
  random_seed: 1338,
  reissue: 14,
  track_year: 4,
  random: 6,
  review_items: 20,
  exclude: ["evaluations/1196/seeds.json", "evaluations/1196/seeds-holdout.json"],
};

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");
export const keyOf = (t) => `${t.friend_id}:${t.track_id}`;
export const byId = (a, b) =>
  a.friend_id - b.friend_id || (a.track_id < b.track_id ? -1 : a.track_id > b.track_id ? 1 : 0);

export function shuffled(items, random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A year as the era signal reads it; null stays null. */
const eraOfYear = (year) =>
  year === null || year === undefined ? null : computeEraBucket(String(year));

/** Both eras of a catalogue track: today's (pressing) and arm B's (original, else pressing). */
export function erasOf(track) {
  return { pressing: eraOfYear(track.year), original: eraOfYear(track.effective_year) };
}

/** Which stratum a track belongs to. */
export function stratumOf(track) {
  const { pressing, original } = erasOf(track);
  if (pressing === original) return "random";
  const earlier =
    track.pressing_year === null ||
    track.pressing_year === undefined ||
    track.effective_year < track.pressing_year;
  return track.reissue && earlier ? "reissue" : "track_year";
}

/** One track per release: the release's tracks shuffled, the first kept. */
export function onePerRelease(tracks, random) {
  const seen = new Set();
  const out = [];
  for (const t of shuffled(tracks, random)) {
    const release = t.release_id ?? keyOf(t);
    if (seen.has(release)) continue;
    seen.add(release);
    out.push(t);
  }
  return out;
}

/** `n` tracks round-robin over `groupOf`'s groups in sorted order, each group in its given order. */
export function roundRobin(tracks, n, groupOf) {
  const groups = new Map();
  for (const t of tracks) {
    const g = groupOf(t) ?? "unknown";
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(t);
  }
  const order = [...groups.keys()].sort();
  const out = [];
  while (out.length < n && order.some((g) => groups.get(g).length)) {
    for (const g of order) {
      if (out.length === n) break;
      const next = groups.get(g).shift();
      if (next) out.push(next);
    }
  }
  return out;
}

/**
 * `catalogue`: `{ tracks: [{ track_id, friend_id, release_id, year,
 * pressing_year, effective_year, reissue }] }`, the library's tracks with
 * both embeddings. `pressing_year` is `year` as a number (`album_pressing_year`).
 * `exclude`: keys (`friend_id:track_id`) never to pick.
 */
export function selectSeeds(catalogue, rule = RULE, exclude = []) {
  const random = rng(rule.random_seed);
  const skip = new Set(exclude);
  const pool = catalogue.tracks
    .filter((t) => t.friend_id === rule.friend_id && !skip.has(keyOf(t)))
    .sort(byId);
  const byStratum = (name) => pool.filter((t) => stratumOf(t) === name);

  const reissue = roundRobin(
    onePerRelease(byStratum("reissue"), random),
    rule.reissue,
    (t) => erasOf(t).original,
  );
  const trackYear = onePerRelease(byStratum("track_year"), random).slice(0, rule.track_year);
  const used = new Set([...reissue, ...trackYear].map((t) => t.release_id));
  const holdout = onePerRelease(
    byStratum("random").filter((t) => !used.has(t.release_id)),
    random,
  ).slice(0, rule.random);

  const picked = [
    ...reissue.map((t) => ["reissue", t]),
    ...trackYear.map((t) => ["track_year", t]),
    ...holdout.map((t) => ["random", t]),
  ];
  return {
    kind: "1196-seeds",
    schema_version: 1,
    rule: { name: "1338-era-year", ...rule },
    catalogue_sha256: sha256(canonical(catalogue)),
    tracks: shuffled(picked, random).map(([kind, t]) => ({
      track_id: t.track_id,
      friend_id: t.friend_id,
      stratum: { kind, era: erasOf(t).pressing, original_era: erasOf(t).original },
    })),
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
    pressing_year: t.pressing_year ?? null,
    effective_year: t.effective_year ?? null,
    reissue: !!t.reissue,
  }));
  return JSON.stringify({ tracks });
}

export const serialize = (seeds) => JSON.stringify(seeds, null, 2) + "\n";

/**
 * Parse the frozen set, refusing one whose bytes don't hash to `expected`.
 * `name` is the rule's name; #1365 reuses this with its own.
 */
export function verifySeeds(raw, expected = SEEDS_SHA256, name = "1338-era-year") {
  const issue = name.split("-")[0];
  if (expected === null)
    throw new Error(`No frozen #${issue} seed set: run seeds.mjs and commit it`);
  const actual = sha256(raw);
  if (actual !== expected)
    throw new Error(`#${issue} seeds SHA-256 is ${actual}, expected ${expected}: the set changed`);
  const seeds = JSON.parse(raw);
  if (seeds?.rule?.name !== name) throw new Error(`Not a #${issue} seeds file`);
  return seeds;
}

export function loadSeeds(path = join(HERE, "seeds.json"), expected = SEEDS_SHA256, name) {
  return verifySeeds(readFileSync(path, "utf8"), expected, name);
}

/** Every track key in the files `rule.exclude` names (#1196's seed sets). */
export function excludedKeys(root, rule = RULE) {
  return rule.exclude.flatMap((file) =>
    JSON.parse(readFileSync(join(root, file), "utf8")).tracks.map(keyOf),
  );
}

/** One library's tracks with both serving embeddings, and their two years. */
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
    'year', t.year, 'pressing_year', album_pressing_year(t.year), 'effective_year', ${trackYearSql("t")},
    'reissue', coalesce(a.original_year < album_pressing_year(a.year)
      OR (album_pressing_year(a.year) IS NULL AND a.original_year IS NOT NULL), false))), '[]'))
FROM tracks t
JOIN has h ON h.track_id = t.track_id AND h.friend_id = t.friend_id
LEFT JOIN albums a ON a.release_id = t.release_id AND a.friend_id = t.friend_id
WHERE t.friend_id = ${id} AND t.deleted_at IS NULL`;
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name) => {
    const i = args.indexOf(name);
    return i < 0 ? undefined : args[i + 1];
  };
  const output = opt("--output");
  if (!output) throw new Error("Usage: node evaluations/1338/seeds.mjs --output seeds.json");
  const root = join(HERE, "..", "..");
  const { project } = worktreeEnv(root);
  const catalogue = psqlJson(project, catalogueSql(RULE.friend_id));
  const seeds = selectSeeds(catalogue, RULE, excludedKeys(root));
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
      reissue: count("reissue"),
      track_year: count("track_year"),
      random: count("random"),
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
