import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  DEFAULT_B,
  DEFAULT_EXPLORE_WEIGHTS,
  buildReview,
  exportPools,
  formatScore,
  parseWeights,
  rankPool,
  rate,
  scoreReview,
} from "./review.mjs";

const pools = JSON.parse(readFileSync(new URL("./fixture-pools.json", import.meta.url), "utf8"));

describe("Explore blind review (#1438)", () => {
  it("parses weights over the defaults and refuses nonsense", () => {
    assert.deepEqual(parseWeights("affinity=0.5, fit=0.3"), {
      ...DEFAULT_EXPLORE_WEIGHTS,
      affinity: 0.5,
      fit: 0.3,
    });
    assert.throws(() => parseWeights("taste=1"), /Unknown weight/);
    assert.throws(() => parseWeights("fit=2"), /0–1/);
  });

  it("ranks with the app's score and variety caps", () => {
    const ranked = rankPool(pools.topics[0].picks, DEFAULT_EXPLORE_WEIGHTS);
    assert.equal(ranked.length, 16);
    const firstPage = ranked.slice(0, 4);
    const byArtist = Object.groupBy(firstPage, (p) => p.artist);
    for (const group of Object.values(byArtist)) assert.ok(group.length <= 2);
  });

  it("pools both top lists blind, and the key says which list showed what", () => {
    const { sheet, key } = buildReview(pools, { top: 5 });
    assert.ok(sheet.items.length >= 15 && sheet.items.length <= 30);
    for (const item of sheet.items) {
      assert.equal(item.rating, null);
      assert.equal("score" in item || "parts" in item || "kind" in item, false);
      assert.ok(Object.keys(key.items[item.id].ranks).length >= 1);
    }
    // Deterministic for the same pools and seed.
    assert.deepEqual(buildReview(pools, { top: 5 }).sheet, sheet);
  });

  it("scores keeps per weighting and reveals the winner", () => {
    const { sheet, key } = buildReview(pools, { top: 5, b: DEFAULT_B });
    // Keep whatever weighting B ranks and nothing else.
    for (const item of sheet.items) item.rating = key.items[item.id].ranks.b ? "keep" : "no";
    sheet.items[0].rating = null;
    const result = scoreReview(sheet, key);
    assert.equal(result.unrated, 1);
    assert.ok(result.b.mean >= result.a.mean);
    assert.equal(result.a.only_keep, 0);
    const text = formatScore(result);
    assert.match(text, /Sign test/);
    assert.match(text, /1 record\(s\) not rated yet/);
    assert.match(text, /Afrobeat: A/);
    assert.throws(() => scoreReview({ kind: "x" }, key), /Not a #1438/);
  });

  it("rates in turn, saving each answer, and stops on q", async () => {
    const { sheet } = buildReview(pools, { top: 2 });
    const answers = ["k", "x", "m", "q"];
    const saved = [];
    const done = await rate(
      sheet,
      async () => answers.shift(),
      (s) => saved.push(s.items.filter((i) => i.rating).length),
    );
    assert.equal(done, false);
    assert.deepEqual(saved, [1, 2]);
    assert.equal(sheet.items[0].rating, "keep");
    assert.equal(sheet.items[1].rating, null);
    assert.equal(sheet.items[2].rating, "meh");
    assert.equal(
      await rate(
        { items: [] },
        async () => "k",
        () => {},
      ),
      true,
    );
  });

  it("exports every page through the read-only GET, refusing an unbuilt genre", async () => {
    const calls = [];
    const page = (offset, more) => ({
      state: "ready",
      topic: "Afrobeat",
      picks: [{ subject: `master:${offset}` }],
      has_more: more,
    });
    const fetchImpl = async (url) => {
      calls.push(url);
      const offset = Number(new URL(url).searchParams.get("offset"));
      return { ok: true, json: async () => page(offset, offset === 0) };
    };
    const out = await exportPools("http://app/api/", ["afrobeat"], fetchImpl);
    assert.deepEqual(out.topics, [
      { topic: "Afrobeat", picks: [{ subject: "master:0" }, { subject: "master:1" }] },
    ]);
    assert.equal(calls[0], "http://app/api/explore?genre=afrobeat&limit=100&offset=0");
    await assert.rejects(
      exportPools("http://app/api", ["x"], async () => ({
        ok: true,
        json: async () => ({ state: "not_built" }),
      })),
      /build it first/,
    );
    await assert.rejects(
      exportPools("http://app/api", ["x"], async () => ({ ok: false, status: 403 })),
      /HTTP 403/,
    );
  });
});
