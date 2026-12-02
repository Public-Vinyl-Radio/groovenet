import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonical,
  catalogueSql,
  erasOf,
  excludedKeys,
  excludedReleases,
  loadSeeds,
  RULE,
  RULE_NAME,
  SEEDS_SHA256,
  selectSeeds,
  strataCounts,
  stratumOf,
  verifySeeds,
} from "./seeds.mjs";
import { serialize } from "../1338/seeds.mjs";

const track = (id, release, year, effective, earlier, reissue = false) => ({
  track_id: id,
  friend_id: 6,
  release_id: release,
  year: year === null ? null : String(year),
  effective_year: effective,
  earlier_year: earlier,
  reissue,
});

test("a track's three eras: pressing, original and earlier", () => {
  assert.deepEqual(erasOf(track("a", "r", 2024, 1959, 1959, true)), {
    pressing: "2020s",
    original: "1950s",
    earlier: "1950s",
  });
  assert.deepEqual(erasOf(track("b", "r", null, null, null)), {
    pressing: null,
    original: null,
    earlier: null,
  });
});

test("strata: by which arm moves the seed's own era", () => {
  assert.equal(stratumOf(track("a", "r", 2024, 1959, 1959, true)), "reissue");
  assert.equal(stratumOf(track("b", "r", 0, 1944, 1944, true)), "reissue");
  // A 2003 track on a 1969 original: C takes the album's year.
  assert.equal(stratumOf(track("c", "r", 2003, 1969, 1969)), "album_year");
  // Kid A Mnesia: B moves 2000 to 2021, C keeps 2000.
  assert.equal(stratumOf(track("d", "r", 2000, 2021, 2000)), "b_only");
  // A reissue whose track already carries an earlier year than the master.
  assert.equal(stratumOf(track("e", "r", 1999, 2000, 1999, true)), "b_only");
  assert.equal(stratumOf(track("f", "r", 1974, 1974, 1974)), "random");
});

const catalogue = {
  tracks: [
    ...Array.from({ length: 6 }, (_, i) =>
      track(`re${i}`, `R${i}`, 2024, 1950 + i * 10, 1950 + i * 10, true),
    ),
    track("re0b", "R0", 2024, 1950, 1950, true),
    ...Array.from({ length: 3 }, (_, i) => track(`al${i}`, `A${i}`, 2003, 1969, 1969)),
    ...Array.from({ length: 3 }, (_, i) => track(`kid${i}`, `K${i}`, 2000, 2021, 2000)),
    ...Array.from({ length: 8 }, (_, i) => track(`x${i}`, `X${i}`, 1980, 1980, 1980)),
    track("x-old", "OLD", 1980, 1980, 1980),
    { ...track("other", "O", 2024, 1959, 1959, true), friend_id: 7 },
  ],
};
const rule = { ...RULE, reissue: 4, album_year: 2, b_only: 2, random: 3 };

test("seeds: the rule's counts, one per release, exclusions, deterministic", () => {
  const seeds = selectSeeds(catalogue, rule, ["6:x0"], ["OLD"]);
  const kinds = seeds.tracks.map((t) => t.stratum.kind);
  const n = (k) => kinds.filter((x) => x === k).length;
  assert.deepEqual([n("reissue"), n("album_year"), n("b_only"), n("random")], [4, 2, 2, 3]);
  const ids = seeds.tracks.map((t) => t.track_id);
  assert.ok(!ids.includes("x0"));
  assert.ok(!ids.includes("x-old"));
  assert.ok(!ids.includes("other"));
  assert.ok(!(ids.includes("re0") && ids.includes("re0b")));
  assert.equal(serialize(selectSeeds(catalogue, rule, ["6:x0"], ["OLD"])), serialize(seeds));
  const reversed = { tracks: [...catalogue.tracks].reverse() };
  assert.equal(serialize(selectSeeds(reversed, rule, ["6:x0"], ["OLD"])), serialize(seeds));
  assert.equal(seeds.rule.name, RULE_NAME);
  assert.deepEqual(seeds.playlists, []);
  const kid = seeds.tracks.find((t) => t.stratum.kind === "b_only");
  assert.deepEqual(kid.stratum, {
    kind: "b_only",
    era: "2000s",
    original_era: "2020s",
    earlier_era: "2000s",
  });
  // Reissues spread over C's eras, one per decade before any repeats.
  const reissueEras = seeds.tracks
    .filter((t) => t.stratum.kind === "reissue")
    .map((t) => t.stratum.earlier_era);
  assert.equal(new Set(reissueEras).size, 4);
});

test("seeds: a stratum short of tracks gives what it has", () => {
  const seeds = selectSeeds(catalogue, { ...rule, b_only: 9 });
  assert.equal(seeds.tracks.filter((t) => t.stratum.kind === "b_only").length, 3);
});

test("strata counts: tracks and releases per stratum after exclusions", () => {
  assert.deepEqual(strataCounts(catalogue, rule, ["6:x0"], ["OLD"]), {
    reissue: { tracks: 7, releases: 6 },
    album_year: { tracks: 3, releases: 3 },
    b_only: { tracks: 3, releases: 3 },
    random: { tracks: 7, releases: 7 },
  });
});

test("exclusions: track keys from every file, releases from the named ones", () => {
  const root = mkdtempSync(join(tmpdir(), "seeds-1365-"));
  mkdirSync(join(root, "e"));
  const file = (name, tracks) => writeFileSync(join(root, "e", name), JSON.stringify({ tracks }));
  file("a.json", [{ track_id: "x1", friend_id: 6 }]);
  file("b.json", [
    { track_id: "re1", friend_id: 6 },
    { track_id: "gone", friend_id: 6 },
  ]);
  const r = { exclude: ["e/a.json", "e/b.json"], exclude_releases_of: ["e/b.json"] };
  assert.deepEqual(excludedKeys(root, r), ["6:x1", "6:re1", "6:gone"]);
  assert.deepEqual(excludedReleases(root, catalogue, r), ["R1"]);
});

test("the catalogue reads all three years for one library", () => {
  const sql = catalogueSql(6);
  assert.match(sql, /'effective_year', COALESCE\(\(SELECT oy\.original_year/);
  assert.match(sql, /'earlier_year', LEAST\(\(SELECT oy\.original_year/);
  assert.match(sql, /WHERE t\.friend_id = 6 AND t\.deleted_at IS NULL/);
  assert.throws(() => catalogueSql("6; DROP TABLE tracks"), /integer/);
});

test("canonical: sorted, nulls explicit", () => {
  const text = canonical({
    tracks: [track("b", null, null, null, null), track("a", "R", 1, 2, 3)],
  });
  assert.deepEqual(
    JSON.parse(text).tracks.map((t) => t.track_id),
    ["a", "b"],
  );
  assert.equal(JSON.parse(text).tracks[1].release_id, null);
});

test("verify: refuses other bytes, another rule, or no frozen set", () => {
  const raw = serialize(selectSeeds(catalogue, rule));
  const hash = createHash("sha256").update(raw).digest("hex");
  assert.equal(verifySeeds(raw, hash).rule.name, RULE_NAME);
  assert.throws(() => verifySeeds(raw + " ", hash), /#1365 seeds SHA-256/);
  assert.throws(() => verifySeeds(raw, null), /No frozen #1365 seed set/);
  const other = JSON.stringify({ rule: { name: "1338-era-year" } });
  const otherHash = createHash("sha256").update(other).digest("hex");
  assert.throws(() => verifySeeds(other, otherHash), /Not a #1365 seeds file/);
});

test("the committed set is the frozen one", { skip: SEEDS_SHA256 === null }, () => {
  const seeds = loadSeeds();
  assert.equal(seeds.tracks.length, RULE.reissue + RULE.album_year + RULE.b_only + RULE.random);
  const raw = readFileSync(new URL("./seeds.json", import.meta.url), "utf8");
  assert.equal(createHash("sha256").update(raw).digest("hex"), SEEDS_SHA256);
  const excluded = new Set(excludedKeys(new URL("../..", import.meta.url).pathname));
  assert.ok(seeds.tracks.every((t) => !excluded.has(`${t.friend_id}:${t.track_id}`)));
});
