import type { ExtractedFactField, ExtractedFactSource } from "@groovenet/contracts";
import {
  FACT_FIELDS,
  promptText,
  type AlbumFactInputs,
  type KnownMetadata,
} from "./albumFactPrompt";

/**
 * The checks on what the model returns (#1334). Pure. A fact survives only when
 * its passage is found in the source it names, its value is supported by that
 * passage, and it does not restate what Discogs already says. Everything else
 * is dropped and counted, never repaired.
 */

export type CheckedFact = {
  field: ExtractedFactField;
  value: string;
  /** Normalised value: how a re-extraction finds the owner's edited or hidden row. */
  value_key: string;
  source: ExtractedFactSource;
  source_name: string | null;
  source_url: string | null;
  passage: string;
};
export type DropReason =
  | "malformed"
  | "unknown_source"
  | "passage_not_found"
  | "passage_too_short"
  | "value_not_in_passage"
  | "manufacturing_line"
  | "not_an_instrument"
  | "restates_known"
  | "advice"
  | "too_many"
  | "duplicate";
export type CheckResult = {
  facts: CheckedFact[];
  dropped: { field: string; value: string; reason: DropReason }[];
};

/** Thrown when the reply is not the JSON shape asked for: the whole result is a failure. */
export class MalformedModelOutputError extends Error {}

/** Case, diacritics, quotes and punctuation folded; words separated by one space. */
export function normalise(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const words = (text: string) => (text ? text.split(" ") : []);

/** Whether `passage` occurs in `source`, word for word, once both are normalised. */
export function passageInSource(passage: string, source: string): boolean {
  const p = normalise(passage);
  if (!p) return false;
  return ` ${normalise(source)} `.includes(` ${p} `);
}

const STOPWORDS = new Set(
  (
    "a an the and or of in on at to for from by with as is was were be been are it its this that " +
    "their his her they he she them who which into over than then also only first one two de la el " +
    "los las le les y e o da do das dos"
  ).split(" "),
);
/** Words a restatement uses around the known values ("released in 1996 on Warp"). */
const FILLER = new Set(
  (
    "album albums record records lp ep release released releases issued reissue reissued " +
    "label labels genre genres style styles year years music musical song songs track tracks " +
    "vinyl pressing pressed country format credits credited produced producer"
  ).split(" "),
);

const stem = (word: string) => word.replace(/(es|s)$/, "");
const significant = (text: string) =>
  words(normalise(text)).filter((w) => w.length >= 3 && !STOPWORDS.has(w));

/** Values that mean the same country (a region that only renames it restates it). */
const COUNTRY_ALIASES: string[][] = [
  ["us", "usa", "u s", "u s a", "united states", "united states of america", "america"],
  ["uk", "u k", "united kingdom", "great britain", "britain"],
];
const aliasesOf = (value: string) =>
  COUNTRY_ALIASES.find((group) => group.includes(value)) ?? [value];

/** Words that name the kind of fact rather than the fact ("Bristol scene", "the city of Lagos"). */
const GENERIC = new Set(
  "scene movement sound music musical region city area country state town based".split(" "),
);

/**
 * Everything known, as normalised phrases and word stems. Scene, region and
 * vocals are compared with the release's own metadata (genres, styles, label,
 * country, format, year); notable facts also with the credited names and roles,
 * since "Beck plays guitar" restates a credit but a region named like a
 * credited person ("Francisco") does not.
 */
export function knownPhrases(known: KnownMetadata) {
  const meta = new Set<string>();
  const credits = new Set<string>();
  const add = (set: Set<string>, v: string | number | null | undefined) => {
    if (v === null || v === undefined) return;
    const n = normalise(String(v));
    if (n && n !== "0") for (const a of aliasesOf(n)) set.add(a);
  };
  [...known.genres, ...known.styles].forEach((v) => add(meta, v));
  [known.year, known.original_year, known.label, known.country, known.format].forEach((v) =>
    add(meta, v),
  );
  known.companies.forEach((v) => add(meta, v));
  for (const c of known.credits) {
    add(credits, c.name);
    add(credits, c.role);
  }
  const roles = known.credits.map((c) => normalise(c.role)).filter(Boolean);
  const stems = (set: Set<string>) => {
    const out = new Set<string>();
    for (const p of set) for (const w of words(p)) out.add(stem(w));
    return out;
  };
  const metaTokens = stems(meta);
  const allTokens = new Set([...metaTokens, ...stems(credits)]);
  return { phrases: new Set([...meta, ...credits]), roles, metaTokens, allTokens };
}

const ADVICE =
  /\b(dj|djs|dj ing|dancefloor|dance floor|peak time|warm up|warmup|energy|mix|mixing|mixes|bpm|tempo|set opener|closer)\b/;

function containsPhrase(haystack: string, needle: string) {
  return ` ${haystack} `.includes(` ${needle} `);
}

/**
 * Whether a value only restates what is known: equal to a known value, an
 * instrument the credits already name, or (once filler and generic words are
 * set aside) made only of known words, like "Heartland Records scene" for a
 * Heartland Records release or "Released in 1976 on Mushroom" as a notable fact.
 */
export function restates(
  field: ExtractedFactField,
  value: string,
  known: ReturnType<typeof knownPhrases>,
): boolean {
  const n = normalise(value);
  if (known.phrases.has(n)) return true;
  if (field === "instrumentation") {
    const one = stem(n);
    // "bass" when the credits list "Bass Guitar", or "guitars" when they list "Guitar".
    if (
      known.roles.some(
        (role) => containsPhrase(role, n) || containsPhrase(role, one) || containsPhrase(n, role),
      )
    )
      return true;
  }
  const tokens = field === "notable" ? known.allTokens : known.metaTokens;
  const rest = words(n).filter((w) => !STOPWORDS.has(w) && !FILLER.has(w) && !GENERIC.has(w));
  return rest.length === 0 || rest.every((w) => tokens.has(stem(w)));
}

/** For the short fields, the passage must contain a word of the value (stem-matched). */
function valueInPassage(value: string, passage: string): boolean {
  const have = new Set(words(normalise(passage)).map(stem));
  const want = significant(value).map(stem);
  return want.length > 0 && want.some((w) => have.has(w));
}

/** Words that make an "instrument" a studio, plant or company ("GZ Media", "Mobile One"). */
const NOT_INSTRUMENT =
  /\b(studio|studios|mastering|mastered|media|records|recording|recordings|pressing|pressed|plant|mobile|ltd|inc|gmbh|label|company)\b/;
/**
 * A copyright, pressing or distribution line says where the product was made,
 * not the music, so it never supports a scene, region, vocals or instrument.
 */
const MANUFACTURING =
  /\b(pressing|pressed|manufactured|distributed|marketed|printed|made in|plant|copyright|all rights reserved)\b/;
const isManufacturingText = (text: string) =>
  /[℗©]/.test(text) || MANUFACTURING.test(normalise(text));
/** The passage, or the whole source line it was quoted from: a quote may leave out the "©". */
function isManufacturingLine(passage: string, source: string): boolean {
  if (isManufacturingText(passage)) return true;
  const p = ` ${normalise(passage)} `;
  const line = source.split(/\n+/).find((l) => ` ${normalise(l)} `.includes(p));
  return line !== undefined && isManufacturingText(line);
}

const LIMITS: Record<ExtractedFactField, number> = {
  scene: 1,
  region: 1,
  vocals: 1,
  instrumentation: 8,
  notable: 5,
};
const MAX_VALUE_CHARS: Record<ExtractedFactField, number> = {
  scene: 60,
  region: 60,
  vocals: 60,
  instrumentation: 40,
  notable: 200,
};
const MIN_PASSAGE_WORDS = 3;
const MAX_PASSAGE_CHARS = 500;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();

/** Parse the model's reply, or throw `MalformedModelOutputError`. */
export function parseModelOutput(raw: unknown): unknown[] {
  let value: unknown = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      throw new MalformedModelOutputError("The model's reply is not JSON");
    }
  }
  const facts = (value as { facts?: unknown } | null)?.facts;
  if (!value || typeof value !== "object" || !Array.isArray(facts))
    throw new MalformedModelOutputError("The model's reply has no facts list");
  return facts;
}

/** Keep what is cited, supported and new; count the rest. */
export function checkFacts(raw: unknown, inputs: AlbumFactInputs): CheckResult {
  const items = parseModelOutput(raw);
  const known = knownPhrases(inputs.known);
  const sources = new Map(inputs.sources.map((s) => [s.id, s]));
  const out: CheckResult = { facts: [], dropped: [] };
  const seen = new Set<string>();
  for (const item of items) {
    const f = item as Record<string, unknown>;
    const field = f?.field as ExtractedFactField;
    const value = typeof f?.value === "string" ? tidy(f.value) : "";
    const passage = typeof f?.passage === "string" ? tidy(f.passage) : "";
    const drop = (reason: DropReason) =>
      out.dropped.push({ field: String(f?.field ?? ""), value, reason });
    if (
      !FACT_FIELDS.includes(field) ||
      !value ||
      value.length > MAX_VALUE_CHARS[field] ||
      // An instrument has no digits: "Howling 1", "Commodore 64 program" are not instruments.
      (field === "instrumentation" && /\d/.test(value))
    ) {
      drop("malformed");
      continue;
    }
    const source = sources.get(String(f.source));
    if (!source) {
      drop("unknown_source");
      continue;
    }
    if (
      words(normalise(passage)).length < MIN_PASSAGE_WORDS ||
      passage.length > MAX_PASSAGE_CHARS
    ) {
      drop("passage_too_short");
      continue;
    }
    if (!passageInSource(passage, promptText(source.text))) {
      drop("passage_not_found");
      continue;
    }
    if (field !== "notable" && !valueInPassage(value, passage)) {
      drop("value_not_in_passage");
      continue;
    }
    if (field !== "notable" && isManufacturingLine(passage, promptText(source.text))) {
      drop("manufacturing_line");
      continue;
    }
    if (field === "instrumentation" && NOT_INSTRUMENT.test(normalise(value))) {
      drop("not_an_instrument");
      continue;
    }
    if (ADVICE.test(normalise(value))) {
      drop("advice");
      continue;
    }
    if (restates(field, value, known)) {
      drop("restates_known");
      continue;
    }
    const value_key = normalise(value);
    if (seen.has(`${field}:${value_key}`)) {
      drop("duplicate");
      continue;
    }
    if (out.facts.filter((x) => x.field === field).length >= LIMITS[field]) {
      drop("too_many");
      continue;
    }
    seen.add(`${field}:${value_key}`);
    out.facts.push({
      field,
      value,
      value_key,
      source: source.source,
      source_name: source.name,
      source_url: source.url,
      passage,
    });
  }
  return out;
}
