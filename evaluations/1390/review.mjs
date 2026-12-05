#!/usr/bin/env node
/**
 * #1390: the blind sheet from results.json. Writes review.md (for the owner)
 * and review-key.json (which side was which; don't open it before judging).
 *
 *   node evaluations/1390/review.mjs [--per-album 2] [--seed 1390]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { buildReview, renderReviewMarkdown } from "./lib.mjs";

const here = (name) => new URL(name, import.meta.url).pathname;
const { values } = parseArgs({
  options: {
    results: { type: "string", default: here("results.json") },
    "per-album": { type: "string", default: "2" },
    seed: { type: "string", default: "1390" },
  },
});
const results = JSON.parse(readFileSync(values.results, "utf8"));
const { items, key } = buildReview(results, {
  perAlbum: Number(values["per-album"]),
  seed: Number(values.seed),
});
writeFileSync(here("review.md"), renderReviewMarkdown(items));
writeFileSync(here("review-key.json"), `${JSON.stringify(key, null, 2)}\n`);
process.stdout.write(`${items.length} tracks to judge in review.md\n`);
