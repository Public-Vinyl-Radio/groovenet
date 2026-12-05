import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, report, score } from "./score.mjs";

const header =
  "release_id,album,artist,fact_id,field,value,source,passage,right,wrong,unsupported,note";
const sheet = [
  header,
  '1065960,Abraxas,Santana,1,region,San Francisco,discogs_notes,"Recorded at: Wally Heider, San Francisco.",x,,,',
  '1065960,Abraxas,Santana,2,notable,"The band\'s first No. 1",wikipedia_album,"became the band\'s first album to top the ""Billboard 200""",x,,,',
  '59125,Endtroducing,DJ Shadow,3,notable,Made from samples,discogs_notes,"multi\nline passage",,,x,odd',
  "59125,Endtroducing,DJ Shadow,4,scene,Bay Area,wikipedia_artist: DJ Shadow,from the Bay Area,,x,,",
  "59125,Endtroducing,DJ Shadow,5,region,Davis,discogs_notes,in Davis,,,,",
  "",
].join("\r\n");

test("parses quoted fields, doubled quotes and newlines", () => {
  const rows = parseCsv(sheet);
  assert.equal(rows.length, 6);
  assert.equal(rows[2][7], 'became the band\'s first album to top the "Billboard 200"');
  assert.equal(rows[3][7], "multi\nline passage");
  assert.deepEqual(parseCsv("a,b"), [["a", "b"]]);
});

test("counts right, wrong, unsupported and unscored, by field and source", () => {
  const s = score(sheet);
  assert.equal(s.albums, 2);
  assert.equal(s.facts, 5);
  assert.deepEqual([s.right, s.wrong, s.unsupported, s.unscored], [2, 1, 1, 1]);
  assert.equal(s.right_rate, 0.5);
  assert.deepEqual(s.by_field.region, { right: 1, wrong: 0, unsupported: 0, unscored: 1 });
  assert.deepEqual(s.by_source.wikipedia_artist, {
    right: 0,
    wrong: 1,
    unsupported: 0,
    unscored: 0,
  });
  assert.match(report(s), /^2 albums, 5 facts: 50% right of those scored/);
  assert.match(report(s), /unscored 1/);
});

test("refuses a row with two marks or a sheet without the columns", () => {
  assert.throws(
    () => score(`${header}\n1,a,b,1,region,x,notes,p,x,x,,`),
    /Row 2 is marked right and wrong/,
  );
  assert.throws(() => score("release_id,field\n1,region"), /no "source" column/);
  assert.throws(() => score(""), /Sheet is empty/);
  assert.equal(score(`${header}\n`).right_rate, null);
  assert.match(report(score(`${header}\n`)), /n\/a right/);
});
