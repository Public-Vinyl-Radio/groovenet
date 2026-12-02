import { test } from "node:test";
import assert from "node:assert/strict";
import { EARLIER, ERA_YEAR, pairEarlier, PRESSING } from "./pair.mjs";
import { OPTIONS, renderEarlier, renderTally, reportEarlier, tallyByStratum } from "./report.mjs";
import { SEEDS_SHA256 } from "./seeds.mjs";

const pick = (id, year) => ({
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
});

// "re" is a 2024 reissue of 1959; "kid" a 2000 track on a 2021 album.
const years = { "6:s1": 1959, "6:s2": 2021, "6:re": 1959, "6:kid": 2021, "6:x": 1975 };
const earlier = { "6:s1": 1959, "6:s2": 2000, "6:re": 1959, "6:kid": 2000, "6:x": 1975 };
const seeds = {
  tracks: [
    { track_id: "s1", friend_id: 6, stratum: { kind: "reissue" } },
    { track_id: "s2", friend_id: 6, stratum: { kind: "b_only" } },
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
      seed: pick("s2", "2000"),
      lists: { selector: { picks: lists[1] } },
    },
  ],
  ...extra,
});
const a = run([[pick("kid", "2000"), pick("x", "1975")], [pick("x", "1975")]]);
const c = run([[pick("re", "2024"), pick("x", "1975")], [pick("x", "1975")]], {
  era_year: ERA_YEAR,
});

test("pairing: A against C, with all three years on every track", () => {
  const paired = pairEarlier(a, c, seeds, years, earlier);
  assert.deepEqual(paired.review.profiles, [PRESSING, EARLIER]);
  assert.equal(paired.counts.identical, 1);
  const s2 = paired.all.seeds[1];
  assert.deepEqual(
    [s2.seed.pressing_year, s2.seed.original_year, s2.seed.earlier_year, s2.seed.year],
    ["2000", 2021, 2000, 2021],
  );
  const re = paired.all.seeds[0].lists[EARLIER].picks[0];
  assert.equal(re.earlier_year, 1959);
  // A track missing from the years map has no earlier year.
  const gone = pairEarlier(
    run([[pick("gone", "1990")], [pick("x", "1975")]]),
    run([[pick("gone", "1990")], [pick("x", "1975")]], { era_year: ERA_YEAR }),
    seeds,
    years,
    earlier,
  );
  assert.equal(gone.all.seeds[0].lists[PRESSING].picks[0].earlier_year, null);
});

test("pairing refuses #1338's arm B or other seeds", () => {
  assert.throws(
    () => pairEarlier(a, { ...c, era_year: "original" }, seeds, years, earlier),
    /--era-year original_earlier/,
  );
  assert.throws(() => pairEarlier({ ...a, seeds_sha256: "x" }, c, seeds, years, earlier), /frozen/);
});

test("report: three views, C against A, per #1365 stratum", () => {
  const paired = pairEarlier(a, c, seeds, years, earlier);
  const summary = reportEarlier(paired.all);
  assert.deepEqual(Object.keys(summary.strata), OPTIONS.strata);
  assert.equal(summary.overall.seeds, 2);
  assert.equal(summary.strata.b_only.identical, 1);
  assert.ok("era.same@earlier" in summary.overall.metrics);
  // Reissue seed s1 (1959): C's "re" is 1950s by the earlier year, A's "kid" is 2000s.
  assert.equal(summary.strata.reissue.metrics["era.same@earlier"].wins, 1);
  const text = renderEarlier(summary);
  assert.match(text, /\| Metric \| By \| A \(pressing\) \| C \(earlier\) \| C wins–losses/);
  assert.match(text, /\| Same era \| earlier year \|/);
  assert.match(text, /\*\*b_only\*\*: 1 seeds, 1 identical/);
});

const key = {
  kind: "1196-side-by-side-key",
  compare: [PRESSING, EARLIER],
  items: {
    s001: { seed: "6:r1", a: EARLIER },
    s002: { seed: "6:r2", a: PRESSING },
    s003: { seed: "6:x1", a: PRESSING },
  },
  auto_ties: ["6:k1", "6:x2"],
};
const sheet = {
  kind: "1196-side-by-side",
  schema_version: 1,
  items: [
    { id: "s001", mix: "a", set: "a" }, // C
    { id: "s002", mix: "b", set: "same" }, // C, then same
    { id: "s003", mix: "a", set: null }, // A, set unreviewed
  ],
};
const strata = {
  "6:r1": "reissue",
  "6:r2": "reissue",
  "6:x1": "random",
  "6:k1": "b_only",
  "6:x2": "random",
};

test("the review per stratum: its own items and automatic ties", () => {
  const t = tallyByStratum(sheet, key, strata);
  assert.deepEqual(
    [t.reissue.mix[EARLIER], t.reissue.mix[PRESSING], t.reissue.mix.auto_tie, t.reissue.items],
    [2, 0, 0, 2],
  );
  assert.deepEqual([t.reissue.set[EARLIER], t.reissue.set.same], [1, 1]);
  assert.deepEqual([t.random.mix[PRESSING], t.random.mix.auto_tie], [1, 1]);
  assert.equal(t.random.set.unreviewed, 1);
  assert.deepEqual([t.b_only.items, t.b_only.mix.auto_tie], [0, 1]);
  assert.equal(t.album_year.items, 0);
  const table = renderTally(t, "mix");
  assert.match(table, /\| `reissue` \| 2 \| 2 \| 0 \| 0 \| 0 \| 0\.500 \|/);
  assert.match(table, /\| `b_only` \| 0 \| 0 \| 0 \| 0 \| 1 \| 1\.000 \|/);
});
