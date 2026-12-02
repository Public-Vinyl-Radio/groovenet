import { test } from "node:test";
import assert from "node:assert/strict";
import { ORIGINAL, pairArms, PRESSING, sameTracks, withYears, yearsSql } from "./pair.mjs";
import { asView, renderReport, report, viewOf } from "./report.mjs";
import { SEEDS_SHA256 } from "./seeds.mjs";

const pick = (id, year, extra = {}) => ({
  track_id: id,
  friend_id: 6,
  title: id,
  artist: `artist ${id}`,
  album: `album ${id}`,
  year,
  styles: [],
  bpm: 120,
  key: null,
  energy: null,
  key_relation: null,
  genre_overlap: 0.5,
  ...extra,
});

// Years by track: "re" is a 2024 reissue of 1959, "kid" a 2000 track on a 2021 album.
const years = {
  "6:s1": 1959,
  "6:s2": 1974,
  "6:s3": 1980,
  "6:re": 1959,
  "6:kid": 2021,
  "6:x": 1975,
};

const seeds = {
  tracks: [
    { track_id: "s1", friend_id: 6, stratum: { kind: "reissue" } },
    { track_id: "s2", friend_id: 6, stratum: { kind: "random" } },
    { track_id: "s3", friend_id: 6, stratum: { kind: "track_year" } },
  ],
};

const run = (lists, extra = {}) => ({
  kind: "1196-results",
  schema_version: 1,
  seeds_sha256: SEEDS_SHA256,
  profiles: [{ id: "selector" }],
  sims: {},
  seeds: [
    {
      key: "6:s1",
      kind: "track",
      seed: pick("s1", "2024"),
      lists: { selector: { picks: lists[0] } },
    },
    {
      key: "6:s2",
      kind: "track",
      seed: pick("s2", "1974"),
      lists: { selector: { picks: lists[1] } },
    },
    {
      key: "6:s3",
      kind: "track",
      seed: pick("s3", "1980"),
      lists: { selector: { picks: lists[2] } },
    },
  ],
  ...extra,
});

const a = run([[pick("kid", "2000"), pick("x", "1975")], [pick("x", "1975")], [pick("x", "1975")]]);
const b = run(
  [[pick("re", "2024"), pick("x", "1975")], [pick("x", "1975")], [pick("kid", "2000")]],
  {
    era_year: "original",
    sims: { "6:s1|6:re": { vibe: 0.9, identity: 0.5 } },
  },
);

test("the years query reads #1354's year for one library", () => {
  assert.match(yearsSql(6), /COALESCE\(\(SELECT oy\.original_year/);
  assert.match(yearsSql(6), /WHERE t\.friend_id = 6$/);
  assert.throws(() => yearsSql("6 OR 1=1"), /integer/);
});

test("a track keeps its pressing year and shows the effective one", () => {
  assert.deepEqual(withYears(pick("re", "2024"), years), {
    ...pick("re", "2024"),
    pressing_year: "2024",
    original_year: 1959,
    year: 1959,
  });
  const unknown = withYears(pick("gone", undefined), years);
  assert.equal(unknown.original_year, null);
  assert.equal(unknown.pressing_year, null);
  assert.equal(unknown.year, null);
});

test("identical lists are the same tracks in any order", () => {
  assert.ok(sameTracks([pick("a", "1"), pick("b", "1")], [pick("b", "1"), pick("a", "1")]));
  assert.ok(!sameTracks([pick("a", "1")], [pick("a", "1"), pick("b", "1")]));
  assert.ok(!sameTracks([pick("a", "1")], [pick("b", "1")]));
});

test("pairing: both arms per seed, in frozen order, review stops at enough differing", () => {
  const paired = pairArms(a, b, seeds, years, { reviewItems: 1 });
  assert.deepEqual(paired.counts, {
    seeds: 3,
    identical: 1,
    in_review: 1,
    to_review: 1,
    review_ties: 0,
  });
  assert.deepEqual(paired.review.profiles, [PRESSING, ORIGINAL]);
  assert.deepEqual(
    paired.review.seeds.map((s) => s.key),
    ["6:s1"],
  );
  const first = paired.all.seeds[0];
  assert.equal(first.seed.year, 1959);
  assert.equal(first.seed.pressing_year, "2024");
  assert.deepEqual(
    first.lists[ORIGINAL].picks.map((p) => p.track_id),
    ["re", "x"],
  );
  assert.equal(first.stratum.kind, "reissue");
  assert.equal(paired.all.seeds[1].identical, true);
  assert.deepEqual(paired.all.sims, b.sims);
  // With room for more, the tie is kept in order and counted.
  const all = pairArms(a, b, seeds, years);
  assert.equal(all.counts.in_review, 3);
  assert.equal(all.counts.review_ties, 1);
});

test("pairing refuses the wrong seeds, swapped arms or a missing list", () => {
  assert.throws(() => pairArms({ ...a, seeds_sha256: "x" }, b, seeds, years), /frozen/);
  assert.throws(() => pairArms(b, b, seeds, years), /Arm A/);
  assert.throws(() => pairArms(a, a, seeds, years), /Arm B/);
  const short = { tracks: [...seeds.tracks, { track_id: "s9", friend_id: 6 }] };
  assert.throws(() => pairArms(a, b, short, years), /6:s9/);
});

test("a view buckets every seed and pick by one of its years", () => {
  const t = withYears(pick("re", "2024"), years);
  assert.deepEqual(
    [asView(t, "pressing_year").era, asView(t, "original_year").era],
    ["2020s", "1950s"],
  );
  assert.equal(asView({ pressing_year: null }, "pressing_year").era, null);
  const paired = pairArms(a, b, seeds, years).all;
  const view = viewOf(paired, "original_year");
  assert.deepEqual(view.profiles, [{ id: PRESSING }, { id: ORIGINAL }]);
  assert.equal(view.seeds[0].seed.era, "1950s");
  assert.equal(view.seeds[0].lists[ORIGINAL].picks[0].era, "1950s");
});

test("the report: each arm measured by both years, overall and per stratum", () => {
  const summary = report(pairArms(a, b, seeds, years).all);
  const { overall, strata } = summary;
  assert.equal(overall.seeds, 3);
  assert.equal(overall.identical, 1);
  // Seed s1 (1959 original, 2024 pressing): B's reissue is the same era by its original year.
  const same = overall.metrics["era.same@original"];
  assert.ok(same.b > same.a);
  assert.equal(same.wins, 1);
  assert.ok(overall.metrics["era.same@pressing"]);
  assert.ok("genre.mean" in overall.metrics);
  assert.equal(strata.reissue.seeds, 1);
  assert.equal(strata.random.identical, 1);
  assert.equal(strata.track_year.seeds, 1);
  const md = renderReport(summary);
  assert.match(md, /^Seeds 3, identical lists 1/);
  assert.match(md, /\| Same era \| original year \|/);
  assert.match(md, /\*\*reissue\*\*: 1 seeds/);
  assert.match(md, /\| Genre overlap \| – \|/);
});

test("an empty stratum reports without failing", () => {
  const summary = report({ ...pairArms(a, b, seeds, years).all, seeds: [] });
  assert.equal(summary.overall.jaccard, null);
  assert.match(renderReport(summary), /Jaccard A–B –/);
});
