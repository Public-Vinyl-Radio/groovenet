import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addUsage,
  buildReview,
  costOf,
  emptyUsage,
  renderReviewMarkdown,
  renderSummary,
  scoreJudgments,
  signTest,
  summarise,
} from "./lib.mjs";

const usage = (calls, searches, input = 1000, output = 100) => ({
  model_calls: calls,
  input_tokens: input,
  output_tokens: output,
  web_search_calls: searches,
});
const suggestion = (notes) => ({ genres: [{ name: "Dub" }], descriptors: ["warm"], notes });
const RESULTS = {
  albums: [
    {
      release_id: "100",
      title: "Album",
      artist: "Artist",
      per_track: { usage: usage(3, 3, 3000, 300), ms: 30000 },
      per_album: { usage: usage(1, 1, 1500, 400), ms: 9000 },
      tracks: [
        {
          track_id: "a",
          title: "A",
          position: "A1",
          per_track: suggestion("ta"),
          per_album: suggestion("aa"),
        },
        {
          track_id: "b",
          title: "B",
          position: "A2",
          per_track: suggestion("tb"),
          per_album: suggestion("ab"),
        },
        { track_id: "c", title: "C", position: "B1", per_track: null, per_album: suggestion("ac") },
      ],
    },
  ],
};

test("adds and prices usage", () => {
  const total = addUsage(addUsage(emptyUsage(), usage(1, 1)), usage(2, 0));
  assert.deepEqual(total, usage(3, 1, 2000, 200));
  const cost = costOf(usage(1, 2, 1_000_000, 500_000), {
    input_per_mtok: 1,
    output_per_mtok: 2,
    per_search_call: 0.5,
  });
  assert.deepEqual(cost, { tokens: 2, searches: 1, total: 3 });
});

test("summarises both arms", () => {
  const summary = summarise(RESULTS);
  assert.equal(summary.tracks, 3);
  assert.equal(summary.per_track.usage.web_search_calls, 3);
  assert.equal(summary.per_album.ms, 9000);
  const table = renderSummary(summary);
  assert.match(table, /Per track \(today\) \| 3 \| 3 \|/);
  assert.match(table, /Per album \(#1390\) \| 1 \| 1 \|/);
});

test("builds a reproducible blind sample of answered tracks", () => {
  const one = buildReview(RESULTS, { perAlbum: 5, seed: 7 });
  const two = buildReview(RESULTS, { perAlbum: 5, seed: 7 });
  assert.deepEqual(one, two);
  assert.deepEqual(one.items.map((item) => item.id).sort(), ["100:a", "100:b"]);
  for (const item of one.items) {
    const sides = one.key[item.id];
    assert.notEqual(sides.A, sides.B);
    const track = RESULTS.albums[0].tracks.find((t) => `100:${t.track_id}` === item.id);
    assert.equal(item.A.notes, track[sides.A].notes);
  }
  const markdown = renderReviewMarkdown(one.items);
  assert.match(markdown, /## 100:a/);
  assert.doesNotMatch(markdown, /per_album|per_track/);
});

test("describes an empty suggestion", () => {
  const { items } = buildReview(
    {
      albums: [
        {
          ...RESULTS.albums[0],
          tracks: [{ track_id: "x", title: "X", per_track: {}, per_album: { notes: "" } }],
        },
      ],
    },
    { perAlbum: 1 },
  );
  assert.equal(items[0].A.notes, "(no notes)");
  assert.deepEqual(items[0].A.genres, []);
  assert.match(renderReviewMarkdown(items), /genres: —/);
});

test("scores judgments through the key", () => {
  const key = {
    x: { A: "per_album", B: "per_track" },
    y: { A: "per_track", B: "per_album" },
    z: { A: "per_track", B: "per_album" },
    w: { A: "per_track", B: "per_album" },
  };
  assert.deepEqual(scoreJudgments(key, { x: "a", y: "B", z: "same" }), {
    per_album: 2,
    per_track: 0,
    same: 1,
    unanswered: 1,
    p: 0.5,
  });
});

test("sign test", () => {
  assert.equal(signTest(0, 0), 1);
  assert.equal(signTest(5, 5), 1);
  assert.ok(Math.abs(signTest(16, 1) - 0.000274658203125) < 1e-12);
});
