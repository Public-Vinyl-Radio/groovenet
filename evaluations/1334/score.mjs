#!/usr/bin/env node
/**
 * Score the owner's spot-check sheet for local-model album facts (#1334): how
 * many extracted facts were right, wrong or unsupported, overall, by field and
 * by source. A row needs exactly one of the three columns marked (any non-blank
 * value); rows left blank are counted as unscored, and a row with two marks is
 * an error, so a slip is never scored silently.
 *
 *   node evaluations/1334/score.mjs sheet.csv [--json]
 */
import { readFileSync } from "node:fs";

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.trim() !== ""));
}

const VERDICTS = ["right", "wrong", "unsupported"];
const empty = () => ({ right: 0, wrong: 0, unsupported: 0, unscored: 0 });

export function score(text) {
  const [header, ...rows] = parseCsv(text);
  if (!header) throw new Error("Sheet is empty");
  const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  for (const name of ["release_id", "field", "source", ...VERDICTS])
    if (!(name in col)) throw new Error(`Sheet has no "${name}" column`);
  const total = empty();
  const byField = {};
  const bySource = {};
  const albums = new Set();
  rows.forEach((r, i) => {
    const marked = VERDICTS.filter((v) => (r[col[v]] ?? "").trim() !== "");
    if (marked.length > 1)
      throw new Error(`Row ${i + 2} is marked ${marked.join(" and ")}; mark one`);
    const verdict = marked[0] ?? "unscored";
    const source = r[col.source].split(":")[0];
    for (const bucket of [
      total,
      (byField[r[col.field]] ??= empty()),
      (bySource[source] ??= empty()),
    ])
      bucket[verdict]++;
    albums.add(r[col.release_id]);
  });
  const scored = total.right + total.wrong + total.unsupported;
  return {
    albums: albums.size,
    facts: rows.length,
    ...total,
    right_rate: scored ? total.right / scored : null,
    by_field: byField,
    by_source: bySource,
  };
}

const pct = (x) => (x === null ? "n/a" : `${(x * 100).toFixed(0)}%`);
export function report(s) {
  const line = (name, b) =>
    `${name.padEnd(18)} right ${b.right}, wrong ${b.wrong}, unsupported ${b.unsupported}` +
    (b.unscored ? `, unscored ${b.unscored}` : "");
  return [
    `${s.albums} albums, ${s.facts} facts: ${pct(s.right_rate)} right of those scored`,
    line("all", s),
    "",
    "By field:",
    ...Object.entries(s.by_field).map(([k, b]) => line(k, b)),
    "",
    "By source:",
    ...Object.entries(s.by_source).map(([k, b]) => line(k, b)),
  ].join("\n");
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [file, ...rest] = process.argv.slice(2);
  try {
    if (!file) throw new Error("Usage: node evaluations/1334/score.mjs sheet.csv [--json]");
    const s = score(readFileSync(file, "utf8"));
    console.log(rest.includes("--json") ? JSON.stringify(s, null, 2) : report(s));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
