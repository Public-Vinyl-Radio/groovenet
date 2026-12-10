#!/usr/bin/env node
/**
 * Blind review of Explore's weights (#1438), on #1196's and #1170's tooling.
 *
 * Two weightings rank the same stored picks for a few genres. Their top N
 * are pooled, shuffled and shown without saying which list a record came
 * from; the owner rates each keep / meh / no; scoring then reveals which
 * weighting put more keeps on top. Ranking uses the app's own
 * `weightedScore` and `applyVarietyCaps` (`src/lib/explore/scoring.ts`), so
 * the review measures what the tab does.
 *
 *   # 1. Read the owner's stored picks (GET only: never builds, never logs).
 *   node scripts/eval/explore-blind-review/review.mjs export \
 *     --api https://groovenet.home.arpa/api --genre afrobeat --genre highlife --genre jazz-funk \
 *     --output eval-data/1438/pools.json
 *   # 2. Build the blind sheet and its key.
 *   node scripts/eval/explore-blind-review/review.mjs prepare --pools eval-data/1438/pools.json \
 *     --output eval-data/1438/review.json --key eval-data/1438/review-key.json \
 *     [--b affinity=0.55,significance=0.15,fit=0.2,novelty=0.1] [--top 8]
 *   # 3. Rate (k = keep, m = meh, n = no, s = skip, q = quit); answers save as you go.
 *   node scripts/eval/explore-blind-review/review.mjs rate --sheet eval-data/1438/review.json
 *   # 4. Reveal.
 *   node scripts/eval/explore-blind-review/review.mjs score --sheet eval-data/1438/review.json \
 *     --key eval-data/1438/review-key.json
 *
 * `fixture-pools.json` here is a recorded-shape example for trying it out.
 */
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { rng } from "../../../evaluations/1170/score-judgments.mjs";
import { signTest } from "../../../evaluations/1170/side-by-side.mjs";
import { sampleSeeds } from "../../../evaluations/1196/side-by-side.mjs";
import "../../../evaluations/1196/app-modules.mjs";

const scoring = await import("@/lib/explore/scoring");
export const { DEFAULT_EXPLORE_WEIGHTS, applyVarietyCaps, weightedScore } = scoring;

export const KIND = "1438-explore-review";
export const RATINGS = { k: "keep", m: "meh", n: "no" };
export const RATING_VALUE = { keep: 1, meh: 0.5, no: 0 };
/** The alternative: taste first, Discogs wants second. */
export const DEFAULT_B = { affinity: 0.55, significance: 0.15, fit: 0.2, novelty: 0.1 };

/** `affinity=0.5,fit=0.3` over the defaults; every weight from 0 to 1. */
export function parseWeights(text, base = DEFAULT_EXPLORE_WEIGHTS) {
  const out = { ...base };
  for (const pair of text.split(",").filter(Boolean)) {
    const [name, raw] = pair.split("=").map((s) => s.trim());
    const value = Number(raw);
    if (!(name in out)) throw new Error(`Unknown weight "${name}"`);
    if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`${name} must be 0–1`);
    out[name] = value;
  }
  return out;
}

/** A pool's picks in the order one weighting shows them: score, wants, subject; then the caps. */
export function rankPool(picks, weights, pageSize = 24) {
  const scored = picks
    .map((p) => ({ ...p, score: weightedScore(p.parts, weights) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (b.community?.want ?? -1) - (a.community?.want ?? -1) ||
        a.subject.localeCompare(b.subject),
    );
  return applyVarietyCaps(scored, pageSize);
}

/** What the tab shows on a row, and nothing that names a weighting or a score. */
export function describe(p) {
  return {
    artist: p.artist,
    title: p.title,
    year: p.year ?? null,
    label: p.label ?? null,
    styles: (p.styles ?? []).slice(0, 3),
    reason: p.reason,
    discogs_url: p.discogs_url,
  };
}

export function buildReview(
  pools,
  { a = DEFAULT_EXPLORE_WEIGHTS, b = DEFAULT_B, top = 8, randomSeed = 1438 } = {},
) {
  const random = rng(randomSeed);
  const topics = sampleSeeds(
    pools.topics.map((t) => t.topic),
    pools.topics.length,
    randomSeed,
  );
  const items = [];
  const key = { kind: `${KIND}-key`, weights: { a, b }, top, items: {} };
  for (const topic of topics) {
    const { picks } = pools.topics.find((t) => t.topic === topic);
    const lists = {
      a: rankPool(picks, a).slice(0, top),
      b: rankPool(picks, b).slice(0, top),
    };
    const bySubject = new Map();
    for (const side of ["a", "b"]) {
      lists[side].forEach((p, rank) => {
        const entry = bySubject.get(p.subject) ?? { pick: p, ranks: {} };
        entry.ranks[side] = rank + 1;
        bySubject.set(p.subject, entry);
      });
    }
    const pooled = [...bySubject.values()].sort((x, y) =>
      x.pick.subject.localeCompare(y.pick.subject),
    );
    for (let i = pooled.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pooled[i], pooled[j]] = [pooled[j], pooled[i]];
    }
    for (const { pick, ranks } of pooled) {
      const id = `${items.length + 1}`;
      items.push({ id, topic, ...describe(pick), rating: null, note: "" });
      key.items[id] = { subject: pick.subject, ranks };
    }
  }
  return { sheet: { kind: KIND, items }, key };
}

/** Keeps on top for each weighting, and the records only one of them showed. */
export function scoreReview(sheet, key) {
  if (sheet?.kind !== KIND || key?.kind !== `${KIND}-key`) {
    throw new Error("Not a #1438 review sheet and key");
  }
  const side = () => ({ shown: 0, rated: 0, value: 0, keep: 0, only: 0, only_keep: 0 });
  const total = { a: side(), b: side() };
  const topics = {};
  let unrated = 0;
  for (const item of sheet.items) {
    const { ranks } = key.items[item.id];
    const value = item.rating ? RATING_VALUE[item.rating] : null;
    if (value === null) unrated++;
    const perTopic = (topics[item.topic] ??= { a: side(), b: side() });
    for (const s of ["a", "b"]) {
      if (!ranks[s]) continue;
      for (const row of [total[s], perTopic[s]]) {
        row.shown++;
        const only = !ranks[s === "a" ? "b" : "a"];
        if (only) row.only++;
        if (value === null) continue;
        row.rated++;
        row.value += value;
        if (item.rating === "keep") {
          row.keep++;
          if (only) row.only_keep++;
        }
      }
    }
  }
  const mean = (row) => (row.rated ? Math.round((row.value / row.rated) * 1000) / 1000 : null);
  return {
    weights: key.weights,
    unrated,
    a: { ...total.a, mean: mean(total.a) },
    b: { ...total.b, mean: mean(total.b) },
    topics: Object.fromEntries(
      Object.entries(topics).map(([t, r]) => [
        t,
        { a: { ...r.a, mean: mean(r.a) }, b: { ...r.b, mean: mean(r.b) } },
      ]),
    ),
    // Only the records the lists disagree on can tell them apart.
    sign_test: signTest(total.a.only_keep, total.b.only_keep),
  };
}

export function formatScore(r) {
  const w = (x) =>
    Object.entries(x)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ");
  const line = (name, s) =>
    `${name}: mean ${s.mean ?? "—"} over ${s.rated}/${s.shown} rated, ${s.keep} keep; ` +
    `${s.only_keep} of ${s.only} only-in-this-list kept`;
  return [
    `A (${w(r.weights.a)})`,
    `B (${w(r.weights.b)})`,
    "",
    line("A", r.a),
    line("B", r.b),
    `Sign test on the records only one list showed: p = ${r.sign_test.toFixed(3)}`,
    ...(r.unrated ? [`${r.unrated} record(s) not rated yet.`] : []),
    "",
    ...Object.entries(r.topics).map(
      ([t, s]) =>
        `${t}: A ${s.a.mean ?? "—"} (${s.a.keep} keep) · B ${s.b.mean ?? "—"} (${s.b.keep} keep)`,
    ),
  ].join("\n");
}

/** Every pick a stored build has, page by page, through the read-only GET. */
export async function exportPools(api, genres, fetchImpl = fetch, headers = {}) {
  const topics = [];
  for (const genre of genres) {
    const picks = [];
    let offset = 0;
    let topic = genre;
    for (;;) {
      const url = `${api.replace(/\/$/, "")}/explore?genre=${encodeURIComponent(genre)}&limit=100&offset=${offset}`;
      const res = await fetchImpl(url, { headers });
      if (!res.ok) throw new Error(`${genre}: HTTP ${res.status}`);
      const page = await res.json();
      if (page.state !== "ready") throw new Error(`${genre}: ${page.state} (build it first)`);
      topic = page.topic;
      picks.push(...page.picks);
      if (!page.has_more) break;
      offset += page.picks.length;
    }
    topics.push({ topic, picks });
  }
  return { kind: `${KIND}-pools`, topics };
}

export function save(file, value) {
  writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2) + "\n");
  renameSync(`${file}.tmp`, file);
}

/** Ask for each unrated record in turn; `ask` returns the key pressed. */
export async function rate(sheet, ask, persist) {
  for (const item of sheet.items) {
    if (item.rating) continue;
    const answer = (
      await ask(
        [
          "",
          `[${item.topic}] ${item.artist} — ${item.title}${item.year ? ` (${item.year})` : ""}`,
          `  ${[item.label, item.styles.join(", ")].filter(Boolean).join(" · ")}`,
          `  ${item.reason}`,
          `  ${item.discogs_url}`,
          "k keep · m meh · n no · s skip · q quit > ",
        ].join("\n"),
      )
    )
      .trim()
      .toLowerCase();
    if (answer === "q") return false;
    if (RATINGS[answer]) {
      item.rating = RATINGS[answer];
      persist(sheet);
    }
  }
  return true;
}

function args(argv) {
  const out = { genre: [] };
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i].replace(/^--/, "");
    if (name === "genre") out.genre.push(argv[++i]);
    else out[name] = argv[++i];
  }
  return out;
}

const read = (file) => JSON.parse(readFileSync(file, "utf8"));

async function main([command, ...rest]) {
  const o = args(rest);
  if (command === "export") {
    const headers = process.env.GROOVENET_TOKEN
      ? { Authorization: `Bearer ${process.env.GROOVENET_TOKEN}` }
      : {};
    save(o.output, await exportPools(o.api, o.genre, fetch, headers));
  } else if (command === "prepare") {
    const { sheet, key } = buildReview(read(o.pools), {
      b: o.b ? parseWeights(o.b) : DEFAULT_B,
      top: o.top ? Number(o.top) : 8,
    });
    save(o.output, sheet);
    save(o.key, key);
    console.log(`${sheet.items.length} records to rate in ${o.output}. Don't open ${o.key}.`);
  } else if (command === "rate") {
    const sheet = read(o.sheet);
    const rl = createInterface({ input: process.stdin });
    const lines = rl[Symbol.asyncIterator]();
    // A line at a time, so piped answers work too; the end of input quits.
    const ask = async (q) => {
      process.stdout.write(q);
      const { value, done } = await lines.next();
      return done ? "q" : value;
    };
    try {
      await rate(sheet, ask, (s) => save(o.sheet, s));
    } finally {
      rl.close();
    }
  } else if (command === "score") {
    console.log(formatScore(scoreReview(read(o.sheet), read(o.key))));
  } else {
    console.error("Usage: review.mjs export|prepare|rate|score (see the header)");
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
