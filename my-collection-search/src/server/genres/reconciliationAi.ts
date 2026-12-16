import OpenAI from "openai";
import { trackAiCall } from "@/server/telemetry/outbound";
import { normalizeGenreName } from "@/lib/genres/normalization";
import type { LocalTagValue } from "@/lib/genres/localTags";
import type {
  ProposalDraft,
  TaxonomyEntry,
} from "@/server/repositories/genreReconciliationRepository";

/**
 * The AI step of local_tags reconciliation (#372): values no taxonomy name or
 * alias matches go to the model in batches, with the taxonomy as an enum, and
 * come back as proposals for a person to review. Nothing here writes.
 */

export const RECONCILIATION_MODEL = process.env.OPENAI_GENRE_RECONCILIATION_MODEL || "gpt-6-luna";
export const RECONCILIATION_FALLBACK_MODEL =
  process.env.OPENAI_GENRE_RECONCILIATION_FALLBACK_MODEL || "gpt-6.1-terra";
export const RECONCILIATION_BATCH_SIZE = 40;

// USD per million tokens. Defaults are the previous gpt-5-mini list prices, not gpt-6-luna's: set both to the
// model's real prices; set both when
// switching model, or the logged cost is wrong (the calls themselves are not).
const INPUT_USD_PER_MTOK = Number(process.env.GENRE_RECONCILIATION_INPUT_USD_PER_MTOK || 0.25);
const OUTPUT_USD_PER_MTOK = Number(process.env.GENRE_RECONCILIATION_OUTPUT_USD_PER_MTOK || 2);

export type AiUsage = { input_tokens: number; output_tokens: number; cost_usd: number };

export type AiMapping = {
  value: string;
  action: "map" | "new_genre" | "descriptor" | "drop";
  genres: string[];
  proposed_genre: string | null;
  proposed_parent: string | null;
  confidence: number;
};

let _openai: OpenAI | undefined;
function getOpenAI(): OpenAI {
  _openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _openai;
}

export function costOf(inputTokens: number, outputTokens: number): number {
  return (inputTokens * INPUT_USD_PER_MTOK + outputTokens * OUTPUT_USD_PER_MTOK) / 1_000_000;
}

/** Structured-output schema; genre names are an enum, shared through `$defs`. */
export function buildMappingSchema(genreNames: string[]) {
  return {
    type: "json_schema" as const,
    name: "genre_reconciliation",
    strict: true,
    schema: {
      type: "object",
      $defs: { genre: { type: "string", enum: genreNames } },
      properties: {
        results: {
          type: "array",
          items: {
            type: "object",
            properties: {
              value: { type: "string" },
              action: { type: "string", enum: ["map", "new_genre", "descriptor", "drop"] },
              genres: { type: "array", items: { $ref: "#/$defs/genre" } },
              proposed_genre: { type: ["string", "null"] },
              proposed_parent: { anyOf: [{ $ref: "#/$defs/genre" }, { type: "null" }] },
              confidence: { type: "number" },
            },
            required: [
              "value",
              "action",
              "genres",
              "proposed_genre",
              "proposed_parent",
              "confidence",
            ],
            additionalProperties: false,
          },
        },
      },
      required: ["results"],
      additionalProperties: false,
    },
  };
}

export function buildSystemPrompt(taxonomy: TaxonomyEntry[], newGenreMinTracks: number): string {
  const lines = taxonomy.map((g) => (g.parent_name ? `${g.parent_name} > ${g.name}` : g.name));
  return `You map a DJ's free-text track genre tags onto a fixed genre taxonomy.

For each tag, choose one action:
- "map": the tag names a genre the taxonomy already covers. Put 1-3 taxonomy names in "genres", most specific first. This is the default; most tags map.
- "new_genre": rare. Only for an established, widely named genre or scene that no taxonomy entry covers, such as "Chicha", "Cumbia Rebajada" or "Corridos Tumbados". Give a clean display name in "proposed_genre" and, as "proposed_parent", the most specific taxonomy entry it belongs under (Cumbia Sonidera goes under Cumbia, not Latin). Only when the tag says may_propose_new_genre=true; otherwise map it to the nearest entry.
- "descriptor": a mood, era, function or description with no genre in it ("Uplifting", "Feminist Anthem", "Wu-Tang Classic").
- "drop": noise, an empty value, an artist or label name, or nothing useful.

Before choosing "new_genre", check the taxonomy for the same genre under another name, and map to it if found:
- the words in another order, or in another language: "Colombian Cumbia" is "Cumbia Colombiana";
- a spelling or punctuation variant: "Electro-Cumbia" and "Digital Cumbia" are the same scene;
- an abbreviation or near-synonym.

Always answer with the MOST SPECIFIC taxonomy entry that fits. Never answer with only a top-level category (Rock, Latin, Pop, Jazz, Electronic, Hip Hop, Funk / Soul, …) when one of its children fits. The tag is usually already close to a child's name:
- "Blues-Rock" is Blues Rock, "Progressive Rock" is Prog Rock, "Jazz Fusion" is Fusion, "Conscious Hip-Hop" is Conscious, "Psychedelic Soul" is Psychedelic + Soul — not Rock, Jazz, Hip Hop or Funk / Soul.

A genre plus a modifier is that genre, not a new one: drop the modifier and map to the specific genre that remains, not to its category.
- "Tropical Salsa" is Salsa (not Latin); "Experimental Cumbia" and "Cumbia Fusion" are Cumbia (not Latin); "Garage Rock Revival" is Garage Rock; "Instrumental Rock" is Rock only because Rock is the genre that remains.
- Add a second genre when the modifier is itself one, e.g. "Experimental Pop" is Pop + Experimental.
- A named scene is not a modifier: "Salsa Romántica", "Cumbia Andina" and "Cumbia Sonidera" are established styles of their own, so they can be new genres under Salsa or Cumbia.
A tag mixing a genre with a mood word ("Uplifting MPB", "Timeless Salsa") maps to the genre.
A tag joining two genres ("Indie Rock / Post-Punk Revival") maps to both.
Album styles are context from the record; one album can mix genres, so the tag outranks them.
"confidence" is 0-1; lower it when you are unsure the genre is established. Use null for proposed_genre and proposed_parent unless the action is "new_genre".
Return exactly one result per input tag, with "value" copied verbatim.
New genres need at least ${newGenreMinTracks} tracks.

Taxonomy (Parent > Child):
${lines.join("\n")}`;
}

export function buildUserPrompt(batch: LocalTagValue[], newGenreMinTracks: number): string {
  return JSON.stringify(
    batch.map((value) => ({
      value: value.value_normalized,
      spellings: value.raw_examples,
      tracks: value.track_count,
      album_styles: value.styles,
      may_propose_new_genre: value.track_count >= newGenreMinTracks,
    })),
  );
}

/** A name as space-padded words, so word containment is a substring test. */
const asWords = (value: string) =>
  ` ${normalizeGenreName(value).replace(/[-/]+/g, " ").replace(/\s+/g, " ").trim()} `;

/**
 * Turns the model's answers into proposals, trusting nothing: names resolve
 * through the taxonomy, a new genre below the track threshold becomes a map to
 * its parent, and a value the batch did not contain is ignored.
 *
 * An answer that settles for a top-level category (Rock, Latin) although a
 * more specific genre is named in the tag itself ("colombian cumbia" →
 * Latin) keeps half its confidence, so review puts it in doubt.
 */
export function toProposalDrafts(
  batch: LocalTagValue[],
  mappings: AiMapping[],
  taxonomy: TaxonomyEntry[],
  newGenreMinTracks: number,
): ProposalDraft[] {
  const byName = new Map(taxonomy.map((g) => [g.normalized_name, g.id]));
  const resolve = (name: string | null) =>
    name ? byName.get(normalizeGenreName(name)) : undefined;
  const byValue = new Map(batch.map((value) => [value.value_normalized, value]));
  const drafts = new Map<string, ProposalDraft>();
  const roots = new Set(taxonomy.filter((g) => g.parent_name === null).map((g) => g.id));
  const childWords = taxonomy
    .filter((g) => g.parent_name !== null)
    .map((g) => asWords(g.normalized_name));
  const namesAChild = (value: string) => childWords.some((child) => asWords(value).includes(child));

  for (const mapping of mappings) {
    const value = byValue.get(normalizeGenreName(mapping.value));
    if (!value || drafts.has(value.value_normalized)) continue;

    let confidence = Math.min(Math.max(Number(mapping.confidence) || 0, 0), 1);
    let action = mapping.action;
    let targets = [...new Set(mapping.genres.map(resolve).filter((id): id is string => !!id))];
    let proposedName = mapping.proposed_genre?.trim() || null;
    const parentId = resolve(mapping.proposed_parent) ?? null;

    if (action === "new_genre") {
      const existing = resolve(proposedName);
      if (existing) {
        // The "new" genre is already in the taxonomy.
        action = "map";
        targets = [existing];
      } else if (!proposedName || !parentId || value.track_count < newGenreMinTracks) {
        // Too rare for its own genre, or unplaceable: fall back to the parent.
        action = "map";
        targets = parentId ? [parentId] : targets;
        confidence *= 0.5;
      }
    }
    if (action === "map" && targets.length === 0) continue;
    if (action !== "new_genre") proposedName = null;

    const tooBroad =
      action === "map"
        ? targets.every((id) => roots.has(id))
        : action === "new_genre" && parentId !== null && roots.has(parentId);
    if (tooBroad && namesAChild(value.value_normalized)) confidence *= 0.5;

    drafts.set(value.value_normalized, {
      value_normalized: value.value_normalized,
      raw_examples: value.raw_examples,
      track_count: value.track_count,
      action,
      target_genre_ids: action === "map" ? targets : [],
      proposed_genre_name: proposedName,
      proposed_parent_id: action === "new_genre" ? parentId : null,
      confidence,
      method: "ai",
    });
  }
  return [...drafts.values()];
}

/** One batch, one model call. Throws on a refusal or unparseable output. */
export async function mapValuesWithAi(
  batch: LocalTagValue[],
  taxonomy: TaxonomyEntry[],
  newGenreMinTracks: number,
): Promise<{ drafts: ProposalDraft[]; usage: AiUsage }> {
  const request = (model: string) => ({
    model,
    input: [
      { role: "system" as const, content: buildSystemPrompt(taxonomy, newGenreMinTracks) },
      { role: "user" as const, content: buildUserPrompt(batch, newGenreMinTracks) },
    ],
    text: { format: buildMappingSchema(taxonomy.map((g) => g.name)) },
    max_output_tokens: 16_000,
  });
  const create = (model: string) =>
    trackAiCall(
      { provider: "openai", model, op: "genres.reconcile" },
      () => getOpenAI().responses.create(request(model)),
      (r) => ({ tokensIn: r.usage?.input_tokens, tokensOut: r.usage?.output_tokens }),
    );
  let response;
  try {
    response = await create(RECONCILIATION_MODEL);
  } catch (error) {
    // The API rejecting the model (shut down, unknown, bad request) moves to the
    // fallback once; anything else, such as a network error, is the caller's.
    const status = (error as { status?: number }).status;
    if (
      !RECONCILIATION_FALLBACK_MODEL ||
      RECONCILIATION_FALLBACK_MODEL === RECONCILIATION_MODEL ||
      (status !== 400 && status !== 404)
    ) {
      throw error;
    }
    console.warn(
      `[genre-reconciliation] model '${RECONCILIATION_MODEL}' failed (${status}), retrying with '${RECONCILIATION_FALLBACK_MODEL}'`,
    );
    response = await create(RECONCILIATION_FALLBACK_MODEL);
  }

  const input = response.usage?.input_tokens ?? 0;
  const output = response.usage?.output_tokens ?? 0;
  const usage = { input_tokens: input, output_tokens: output, cost_usd: costOf(input, output) };

  if (response.status === "incomplete") {
    throw Object.assign(
      new Error(`Model output incomplete: ${response.incomplete_details?.reason ?? "unknown"}`),
      { usage },
    );
  }
  let parsed: { results: AiMapping[] };
  try {
    parsed = JSON.parse(response.output_text);
  } catch {
    throw Object.assign(new Error("Model returned non-JSON output"), { usage });
  }
  return { drafts: toProposalDrafts(batch, parsed.results, taxonomy, newGenreMinTracks), usage };
}
