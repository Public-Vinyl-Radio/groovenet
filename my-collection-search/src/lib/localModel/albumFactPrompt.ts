import { createHash } from "node:crypto";
import type { ExtractedFactField, ExtractedFactSource } from "@groovenet/contracts";

/**
 * The fixed prompt, output schema and options for album fact extraction
 * (#1334), and the hashes recorded with each result. Pure. The model call is in
 * `ollamaClient.ts`; the checks on what it returns are in `albumFactChecks.ts`.
 *
 * The model is asked to copy, not to know: every fact names one of the sources
 * it was given and quotes the passage that says it. Code then drops anything
 * whose passage is not in that source, and anything that restates what Discogs
 * already says. The prompt asks for the same, but the code is what enforces it.
 */

/** Bump when the prompt, schema, options or truncation change: the result cache keys on it. */
export const PROMPT_VERSION = 1;
/** Bump when the checks in `albumFactChecks.ts` change, so stored results are checked again. */
export const CHECKS_VERSION = 1;

/** Longer source texts are cut before prompting. Release notes run to 6 KB. */
export const MAX_SOURCE_CHARS = 4000;
export const MAX_FACTS = 12;

/** Deterministic decoding, as #1170: greedy at temperature 0, fixed seed, no thinking. */
export const MODEL_OPTIONS = { temperature: 0, seed: 0, num_ctx: 8192 } as const;

export const FACT_FIELDS: ExtractedFactField[] = [
  "scene",
  "region",
  "vocals",
  "instrumentation",
  "notable",
];

export type FactSourceText = {
  /** What the model cites: `notes`, `album_wikipedia`, `artist_wikipedia_1`, … */
  id: string;
  source: ExtractedFactSource;
  /** The artist, for an artist summary. */
  name: string | null;
  url: string | null;
  text: string;
};

/** What Discogs already says about this release. Never restated as a fact. */
export type KnownMetadata = {
  genres: string[];
  styles: string[];
  year: string | null;
  original_year: number | null;
  label: string | null;
  country: string | null;
  format: string | null;
  credits: { name: string; role: string }[];
  /** Studios, pressing plants, publishers: the release's Discogs companies. */
  companies: string[];
};

export type AlbumFactInputs = {
  title: string;
  artist: string;
  sources: FactSourceText[];
  known: KnownMetadata;
};

export const SYSTEM_PROMPT = `You extract facts about one music album from the source texts you are given, for a record collector's library.

Copy facts from the texts. Never add anything from your own knowledge, even when you recognise the album or the artist. If no text states a fact, leave it out: an empty list is the right answer when the texts say nothing useful.

Fields:
- scene: the musical scene or movement the album or its artists belong to, as a short name, e.g. "Bristol trip hop", "Tropicália", "Canterbury scene". At most one.
- region: the city, region or country where the music was made or where the artists are from, e.g. "Lagos", "Rio de Janeiro", "Jamaica". At most one.
- vocals: the language the album is sung in, e.g. "Spanish", "English and Yoruba", or "instrumental" when a text says the album has no vocals. At most one.
- instrumentation: instruments a text says are played on the album, one per item, e.g. "kalimba", "Hammond organ". Leave out instruments already in the credits.
- notable: up to five short facts worth knowing about the album, in your own words, e.g. "The band's only LP", "Recorded live in one take", "Banned by the BBC".

For every fact give:
- source: the id of the text it comes from, exactly as written in the [brackets].
- passage: the words from that text that state it, copied exactly, one sentence or less.

Rules:
- Do not restate what is already known: the genres, styles, year, label, country, format, companies and credits listed under "Already known".
- Studios, pressing plants and record companies are not instruments, and where a record was pressed or published is not its region.
- Facts about the album or the artists who made it only. Ignore other albums the texts mention.
- No advice about DJing, mixing, energy, tempo or where to play a record.
- Write values in English.`;

const sourceIds = (inputs: AlbumFactInputs) => inputs.sources.map((s) => s.id);

/** JSON schema passed to Ollama's `format`, so decoding is constrained to this shape. */
export function outputSchema(ids: string[]) {
  return {
    type: "object",
    properties: {
      facts: {
        type: "array",
        maxItems: MAX_FACTS,
        items: {
          type: "object",
          properties: {
            field: { type: "string", enum: FACT_FIELDS },
            value: { type: "string" },
            source: { type: "string", enum: ids },
            passage: { type: "string" },
          },
          required: ["field", "value", "source", "passage"],
        },
      },
    },
    required: ["facts"],
  };
}

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * What a result is made with besides the model and the inputs: the prompt, the
 * schema's shape, the options, the truncation and the checks' version.
 */
export const PROMPT_HASH = sha256(
  `${PROMPT_VERSION}.${CHECKS_VERSION}\n${SYSTEM_PROMPT}\n${JSON.stringify(outputSchema(["<source>"]))}\n${JSON.stringify(MODEL_OPTIONS)}\n${MAX_SOURCE_CHARS}`,
);

/** Whitespace tidied and cut at `MAX_SOURCE_CHARS`. The model sees, and passages are checked against, this. */
export function promptText(text: string): string {
  const tidy = text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return tidy.length > MAX_SOURCE_CHARS ? tidy.slice(0, MAX_SOURCE_CHARS) : tidy;
}

const list = (values: (string | number | null | undefined)[]) =>
  values.filter((v) => v !== null && v !== undefined && String(v).trim() !== "").join(", ");

function knownLines(known: KnownMetadata): string[] {
  const roles = new Map<string, string[]>();
  for (const c of known.credits) roles.set(c.role, [...(roles.get(c.role) ?? []), c.name]);
  const lines = [
    ["Genres", list(known.genres)],
    ["Styles", list(known.styles)],
    ["Year", list([known.original_year, known.year && known.year !== "0" ? known.year : null])],
    ["Label", known.label ?? ""],
    ["Country", known.country ?? ""],
    ["Format", known.format ?? ""],
    ["Companies", list(known.companies)],
    ["Credits", [...roles].map(([role, names]) => `${role}: ${list(names)}`).join("; ")],
  ];
  return lines.filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`);
}

/** The user message: the album, what is known, then each source under its id. */
export function userMessage(inputs: AlbumFactInputs): string {
  const known = knownLines(inputs.known);
  const parts = [
    `Album: ${inputs.title}`,
    `Artist: ${inputs.artist}`,
    "",
    "Already known (do not restate):",
    ...(known.length ? known : ["- nothing"]),
  ];
  for (const s of inputs.sources) {
    const label =
      s.source === "discogs_notes"
        ? "Discogs release notes"
        : s.source === "wikipedia_album"
          ? "Wikipedia, about the album"
          : `Wikipedia, about the artist ${s.name ?? ""}`.trim();
    parts.push("", `[${s.id}] ${label}:`, '"""', promptText(s.text), '"""');
  }
  return parts.join("\n");
}

export function chatRequest(model: string, inputs: AlbumFactInputs) {
  return {
    model,
    stream: false,
    think: false,
    format: outputSchema(sourceIds(inputs)),
    options: { ...MODEL_OPTIONS },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userMessage(inputs) },
    ],
  };
}

/** Everything about the album that changes the prompt. Same hash, same request. */
export function inputHash(inputs: AlbumFactInputs): string {
  return sha256(userMessage(inputs));
}

/** True when there is no text to extract from: no model call, no facts. */
export function hasNoText(inputs: AlbumFactInputs): boolean {
  return inputs.sources.every((s) => promptText(s.text) === "");
}
