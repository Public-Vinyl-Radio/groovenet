#!/usr/bin/env node
/**
 * #1390: cost, time and the owner's blind preference.
 *
 *   node evaluations/1390/score.mjs   # reads results.json, review-key.json, judgments.json
 */
import { existsSync, readFileSync } from "node:fs";
import { renderSummary, scoreJudgments, summarise } from "./lib.mjs";

const here = (name) => new URL(name, import.meta.url).pathname;
const results = JSON.parse(readFileSync(here("results.json"), "utf8"));
process.stdout.write(renderSummary(summarise(results, results.prices)));
if (existsSync(here("judgments.json")) && existsSync(here("review-key.json"))) {
  const score = scoreJudgments(
    JSON.parse(readFileSync(here("review-key.json"), "utf8")),
    JSON.parse(readFileSync(here("judgments.json"), "utf8")),
  );
  process.stdout.write(
    `\nBlind preference: per album ${score.per_album}, per track ${score.per_track}, same ${score.same}` +
      `${score.unanswered ? `, unanswered ${score.unanswered}` : ""} (sign test p = ${score.p.toFixed(3)})\n`,
  );
}
