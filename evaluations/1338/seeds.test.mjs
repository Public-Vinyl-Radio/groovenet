import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  canonical,
  catalogueSql,
  erasOf,
  loadSeeds,
  RULE,
  selectSeeds,
  SEEDS_SHA256,
  serialize,
  stratumOf,
  verifySeeds,
} from "./seeds.mjs";

const track = (id, release, year, effective, reissue = false) => ({
  track_id: id,
  friend_id: 6,
  release_id: release,
  year: year === null ? null : String(year),
  pressing_year: year === null || year === 0 ? null : year,
  effective_year: effective,
  reissue,
});

test("a track's two eras: the pressing, and the original else the pressing", () => {
  assert.deepEqual(erasOf(track("a", "r", 2024, 1959, true)), {
    pressing: "2020s",
    original: "1950s",
  });
  assert.deepEqual(erasOf(track("b", "r", 0, 1944, true)), {
    pressing: null,
    original: "pre-1950s",
  });
  assert.deepEqual(erasOf(track("c", "r", null, null)), { pressing: null, original: null });
});

test("strata: reissue when the era moves earlier, track_year for any other move", () => {
  assert.equal(stratumOf(track("a", "r", 2024, 1959, true)), "reissue");
  assert.equal(stratumOf(track("b", "r", 0, 1944, true)), "reissue");
  // A reissue album whose track already carries an earlier year moves later.
  assert.equal(stratumOf(track("c", "r", 1966, 1985, true)), "track_year");
  // Kid A Mnesia: a 2021 album of 2000 tracks.
  assert.equal(stratumOf(track("d", "r", 2000, 2021)), "track_year");
  assert.equal(stratumOf(track("e", "r", 1974, 1974)), "random");
  assert.equal(stratumOf(track("f", "r", 2021, 2024)), "random");
});

const catalogue = {
  tracks: [
    ...Array.from({ length: 6 }, (_, i) => track(`re${i}`, `R${i}`, 2024, 1950 + i * 10, true)),
    track("re0b", "R0", 2024, 1950, true),
    ...Array.from({ length: 3 }, (_, i) => track(`ty${i}`, `T${i}`, 2000, 2021)),
    ...Array.from({ length: 8 }, (_, i) => track(`x${i}`, `X${i}`, 1980, 1980)),
    { ...track("other", "O", 2024, 1959, true), friend_id: 7 },
  ],
};
const rule = { ...RULE, reissue: 4, track_year: 2, random: 3 };

test("seeds: the rule's counts, one per release, never excluded, deterministic", () => {
  const seeds = selectSeeds(catalogue, rule, ["6:x0"]);
  const kinds = seeds.tracks.map((t) => t.stratum.kind);
  assert.equal(kinds.filter((k) => k === "reissue").length, 4);
  assert.equal(kinds.filter((k) => k === "track_year").length, 2);
  assert.equal(kinds.filter((k) => k === "random").length, 3);
  const ids = seeds.tracks.map((t) => t.track_id);
  assert.ok(!ids.includes("x0"));
  assert.ok(!ids.includes("other"));
  assert.ok(!(ids.includes("re0") && ids.includes("re0b")));
  assert.equal(serialize(selectSeeds(catalogue, rule, ["6:x0"])), serialize(seeds));
  // Row order doesn't matter.
  const reversed = { tracks: [...catalogue.tracks].reverse() };
  assert.equal(serialize(selectSeeds(reversed, rule, ["6:x0"])), serialize(seeds));
  assert.equal(seeds.kind, "1196-seeds");
  assert.equal(seeds.rule.name, "1338-era-year");
  assert.deepEqual(seeds.playlists, []);
});

test("reissue seeds spread over the original eras before repeating one", () => {
  const seeds = selectSeeds(catalogue, rule);
  const eras = seeds.tracks
    .filter((t) => t.stratum.kind === "reissue")
    .map((t) => t.stratum.original_era);
  assert.equal(new Set(eras).size, 4);
});

test("a short stratum gives what it has", () => {
  const seeds = selectSeeds(catalogue, { ...rule, reissue: 50, track_year: 50, random: 50 });
  const count = (k) => seeds.tracks.filter((t) => t.stratum.kind === k).length;
  assert.equal(count("reissue"), 6);
  assert.equal(count("track_year"), 3);
  assert.equal(count("random"), 8);
});

test("the canonical catalogue ignores row order and fills missing fields", () => {
  const minimal = { tracks: [{ track_id: "z", friend_id: 6 }] };
  assert.deepEqual(JSON.parse(canonical(minimal)).tracks[0], {
    track_id: "z",
    friend_id: 6,
    release_id: null,
    year: null,
    pressing_year: null,
    effective_year: null,
    reissue: false,
  });
});

test("the frozen set is refused when missing, changed or not #1338's", () => {
  assert.throws(() => verifySeeds("{}", null), /No frozen/);
  assert.throws(() => verifySeeds("{}", "0".repeat(64)), /expected/);
  const other = '{"kind":"1196-seeds"}';
  assert.throws(
    () => verifySeeds(other, createHash("sha256").update(other).digest("hex")),
    /Not a #1338/,
  );
});

test("the committed seed set loads against its hash", () => {
  if (SEEDS_SHA256 === null) return;
  const seeds = loadSeeds();
  assert.equal(seeds.tracks.length, RULE.reissue + RULE.track_year + RULE.random);
  assert.ok(readFileSync(new URL("./seeds.json", import.meta.url), "utf8").endsWith("\n"));
});

test("the catalogue query reads #1354's year and refuses a non-integer library", () => {
  const sql = catalogueSql(6);
  assert.match(sql, /COALESCE\(\(SELECT oy\.original_year FROM albums oy/);
  assert.match(sql, /album_pressing_year\(t\.year\)/);
  assert.match(sql, /count\(DISTINCT e\.embedding_type\) = 2/);
  assert.throws(() => catalogueSql("6; drop"), /integer/);
});
