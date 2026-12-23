import {
  LocalModelUnavailableError,
  OllamaClient,
  ollamaUnavailableReason,
} from "@/server/services/ollamaClient";
import {
  albumOfTheDayRepository,
  type AlbumTextRow,
} from "@/server/repositories/albumOfTheDayRepository";
import { formatSides, type Candidate } from "./candidates";
import { agoLabel, whenLabel } from "./dates";
import type { AlbumEngine, EngineContext, PickFallback, ScoredCandidate } from "./engines";

/**
 * The Ollama shortlist engine (#1628, epic #1630). The model doesn't explore:
 * fixed rules build about 20 candidates, the model chooses one and writes the
 * reason line, and code checks the answer against the shortlist. A timeout, an
 * unreachable model or an answer that fails the checks gives the rule-based
 * top of the shortlist instead, recorded with the pick as its `fallback`, so a
 * broken model never means a missed push.
 *
 * It sends stored text (Discogs notes, Wikipedia summaries, extracted facts)
 * only through `OllamaClient`, which calls the configured `OLLAMA_URL` after
 * checking that it resolves to a loopback or private address (#1334).
 *
 * The pick is computed once and stored, so the model being nondeterministic
 * doesn't matter: recomputing returns the stored rows.
 */

export const ENGINE_ID = "ollama";
/** Candidates the model sees. */
export const SHORTLIST_SIZE = 20;
/** Longer reasons are cut: a banner shows a line or two. The prompt asks for far less. */
export const MAX_REASON_CHARS = 140;
/** Stored text per album, so twenty albums fit the model's context. */
export const MAX_TEXT_CHARS = 360;
const MAX_FACTS = 4;
const RECENT_DAYS = 7;
export const DEFAULT_TIMEOUT_MS = 120_000;
export const OPERATION = "album_of_the_day.pick";

export type AlbumText = {
  genres: string[];
  styles: string[];
  year: string | null;
  originalYear: number | null;
  /** The album's Wikipedia summary, else the Discogs release notes. */
  text: string | null;
  facts: string[];
};

export type OllamaEngineDeps = {
  createClient?: () => Pick<OllamaClient, "chat" | "model">;
  loadText?: (albumIds: number[]) => Promise<Map<number, AlbumText>>;
  /** Why the model can't be used (OLLAMA_URL unset, or not a private address), else null. */
  unavailableReason?: () => Promise<string | null>;
  timeoutMs?: () => number;
};

export function ollamaTimeoutMs(env: Record<string, string | undefined> = process.env): number {
  const value = Number(env.ALBUM_OF_THE_DAY_OLLAMA_TIMEOUT_MS?.trim());
  return Number.isInteger(value) && value >= 5_000 && value <= 600_000 ? value : DEFAULT_TIMEOUT_MS;
}

/** Northern-hemisphere meteorological seasons. */
export function seasonOf(date: string): string {
  const month = Number(date.slice(5, 7));
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  if (month <= 8) return "summer";
  return "autumn";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The free sides offered: the unspun ones while others rest; empty means the whole record. */
const offeredSides = (c: Candidate) =>
  c.sideLevel && c.freeSides.length < c.sides.length ? c.freeSides : [];

/**
 * The top `size` of the filtered pool by the deterministic engines' scores.
 * Each engine scores only its own albums (Rediscovery the spun ones, Never
 * spun the rest), so no album is scored twice. Scores are divided by the
 * engine's best, so each engine's top album counts as 1 and the two are
 * comparable; ties go to the lower album id. The shortlist therefore draws
 * from both kinds of record in proportion to how good each engine finds them.
 */
export async function buildShortlist(
  candidates: Candidate[],
  ctx: EngineContext,
  scorers: AlbumEngine[],
  size = SHORTLIST_SIZE,
): Promise<ScoredCandidate[]> {
  const best = new Map<number, ScoredCandidate>();
  for (const scorer of scorers) {
    const scored = await scorer.score(candidates, ctx);
    const top = scored.reduce((max, s) => Math.max(max, s.score), 0);
    for (const s of scored) {
      const normal = top > 0 ? s.score / top : 0;
      const seen = best.get(s.albumId);
      if (!seen || normal > seen.score) best.set(s.albumId, { ...s, score: normal });
    }
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || a.albumId - b.albumId)
    .slice(0, size);
}

const clip = (text: string, max: number) => {
  const tidy = text.replace(/\s+/g, " ").trim();
  return tidy.length > max ? `${tidy.slice(0, max - 1).trimEnd()}…` : tidy;
};

/** A reason fit for a banner: one line, cut at a word, or null when empty or not text. */
export function tidyReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length <= MAX_REASON_CHARS) return text;
  const cut = text.slice(0, MAX_REASON_CHARS - 1);
  const space = cut.lastIndexOf(" ");
  const base = space > MAX_REASON_CHARS * 0.6 ? cut.slice(0, space) : cut;
  return `${base.replace(/[\s,;:.\-–]+$/, "")}…`;
}

export const SYSTEM_PROMPT = `You choose one record for a vinyl collector to play today, from a shortlist.

Pick the album that suits the day: the weekday, the season, and what they played in the last week (avoid repeating a mood they have just had, unless the day argues for it). Use only what the shortlist says about each album. Never add facts from your own knowledge, even when you recognise the record.

Answer with JSON: {"album_id": <id from the shortlist>, "sides": [...], "reason": "..."}.
- album_id: exactly one id from the shortlist.
- sides: only the sides listed as waiting for that album, e.g. ["C","D"]. Leave it empty for an album that lists none.
- reason: one short sentence, under 100 characters, written to the collector ("A slow Sunday record you last played in 2024."). It may use only facts from the shortlist. No quotation marks around the album title.`;

type Recent = { label: string; at: Date };

/** Vinyl played in the last week, newest first, from the whole pool (cooled-down albums included). */
export function recentPlays(library: Candidate[], now: Date): string[] {
  const cutoff = now.getTime() - RECENT_DAYS * 86_400_000;
  const plays: Recent[] = [];
  for (const c of library) {
    if (!c.lastSpunAt || c.lastSpunAt.getTime() < cutoff) continue;
    const sides = c.recentSides.filter((s) => s.at.getTime() >= cutoff);
    const played = sides.length ? ` (${formatSides(sides.map((s) => s.key))})` : "";
    plays.push({ label: `${c.artist} – ${c.title}${played}`, at: c.lastSpunAt });
  }
  return plays.sort((a, b) => b.at.getTime() - a.at.getTime()).map((p) => p.label);
}

function albumBlock(
  c: Candidate,
  s: ScoredCandidate,
  text: AlbumText | undefined,
  ctx: EngineContext,
) {
  const lines = [`[${c.albumId}] ${c.artist} – ${c.title}`];
  const years = [text?.originalYear, text?.year && text.year !== "0" ? text.year : null].filter(
    (y, i, all) => y != null && all.indexOf(y) === i,
  );
  const tags = [...(text?.genres ?? []), ...(text?.styles ?? [])];
  const facts = [
    years.length ? `year ${years.join(" / ")}` : "",
    tags.length ? `genres ${tags.join(", ")}` : "",
    c.rating != null ? `rated ${Math.round(c.rating * 10) / 10}/5` : "",
    c.lastSpunAt ? `last played ${agoLabel(c.lastSpunAt, ctx.now)}` : "never played",
  ].filter(Boolean);
  lines.push(`  ${facts.join(" · ")}`);
  if (s.sides.length) lines.push(`  sides waiting: ${s.sides.join(", ")}`);
  if (text?.facts.length) lines.push(`  facts: ${text.facts.slice(0, MAX_FACTS).join("; ")}`);
  if (text?.text) lines.push(`  about: ${clip(text.text, MAX_TEXT_CHARS)}`);
  return lines.join("\n");
}

/** The user message: the day, the last week's plays, then the shortlist. */
export function userMessage(
  shortlist: ScoredCandidate[],
  byId: Map<number, Candidate>,
  texts: Map<number, AlbumText>,
  ctx: EngineContext,
): string {
  const recent = recentPlays(ctx.library, ctx.now);
  return [
    `Today: ${WEEKDAYS[ctx.weekday]} ${ctx.date}, ${seasonOf(ctx.date)} (northern hemisphere).`,
    "",
    `Played on vinyl in the last ${RECENT_DAYS} days:`,
    ...(recent.length ? recent.map((r) => `- ${r}`) : ["- nothing"]),
    "",
    "Shortlist:",
    ...shortlist.map((s) => albumBlock(byId.get(s.albumId)!, s, texts.get(s.albumId), ctx)),
  ].join("\n");
}

export function outputSchema(ids: number[]) {
  return {
    type: "object",
    properties: {
      album_id: { type: "integer", enum: ids },
      sides: { type: "array", items: { type: "string" } },
      reason: { type: "string" },
    },
    required: ["album_id", "sides", "reason"],
  };
}

export class InvalidAnswerError extends Error {}

/**
 * Checks the model's JSON against the shortlist and returns the pick. The
 * shortlist was built from the candidates left after the day's exclusions
 * (no album or artist picked already), so an id on it is free; the sides must
 * be among that album's free sides. Throws `InvalidAnswerError` otherwise.
 */
export function checkAnswer(
  content: string,
  shortlist: ScoredCandidate[],
  byId: Map<number, Candidate>,
): ScoredCandidate {
  let answer: unknown;
  try {
    answer = JSON.parse(content);
  } catch {
    throw new InvalidAnswerError("the answer is not JSON");
  }
  if (!answer || typeof answer !== "object" || Array.isArray(answer))
    throw new InvalidAnswerError("the answer is not an object");
  const { album_id, sides, reason } = answer as Record<string, unknown>;
  const id = typeof album_id === "string" && /^\d+$/.test(album_id) ? Number(album_id) : album_id;
  const entry = shortlist.find((s) => s.albumId === id);
  const candidate = entry ? byId.get(entry.albumId) : undefined;
  if (!entry || !candidate)
    throw new InvalidAnswerError(`album ${String(album_id)} is not on the shortlist`);
  if (sides != null && !Array.isArray(sides)) throw new InvalidAnswerError("sides is not a list");
  const named = [
    ...new Set(
      ((sides as unknown[] | undefined) ?? []).map((s) =>
        typeof s === "string" ? s.trim().toUpperCase() : "",
      ),
    ),
  ];
  const free = candidate.sideLevel ? candidate.freeSides : [];
  if (named.some((s) => !free.includes(s)))
    throw new InvalidAnswerError(`sides ${named.join(",")} are not free on album ${entry.albumId}`);
  const waiting = offeredSides(candidate);
  // A part-played record offers its free sides; naming none means all of them.
  // A whole record stays whole unless the model names a part of it.
  const chosen = waiting.length
    ? named.length
      ? named
      : waiting
    : named.length === candidate.sides.length
      ? []
      : named;
  const text = tidyReason(reason);
  if (!text) throw new InvalidAnswerError("the answer has no reason");
  return { albumId: entry.albumId, sides: chosen, reason: text, score: entry.score };
}

/** Why a failure is recorded as it is: unreachable or timed out, unusable answer, or anything else. */
export function fallbackFor(error: unknown): PickFallback {
  if (error instanceof LocalModelUnavailableError) return "unavailable";
  if (error instanceof InvalidAnswerError) return "invalid";
  return "error";
}

const repoText = async (albumIds: number[]) => {
  const rows = await albumOfTheDayRepository.listAlbumText(albumIds);
  return new Map<number, AlbumText>(rows.map((r: AlbumTextRow) => [r.album_id, toText(r)]));
};

export const toText = (r: AlbumTextRow): AlbumText => ({
  genres: r.genres ?? [],
  styles: r.styles ?? [],
  year: r.year,
  originalYear: r.original_year,
  text: r.wiki_extract?.trim() || r.notes_text?.trim() || null,
  facts: r.facts ?? [],
});

export function ollamaEngine(scorers: AlbumEngine[], deps: OllamaEngineDeps = {}): AlbumEngine {
  const unavailableReason = deps.unavailableReason ?? (() => ollamaUnavailableReason());
  const timeoutMs = deps.timeoutMs ?? (() => ollamaTimeoutMs());
  const createClient = deps.createClient ?? (() => new OllamaClient({ timeoutMs: timeoutMs() }));
  const loadText = deps.loadText ?? repoText;
  return {
    id: ENGINE_ID,
    label: "Ollama",
    // Joins the rotation only when a model is configured (a private OLLAMA_URL).
    available: async () => (await unavailableReason()) === null,
    async score(candidates, ctx) {
      const shortlist = await buildShortlist(candidates, ctx, scorers);
      if (!shortlist.length) return [];
      const byId = new Map(candidates.map((c) => [c.albumId, c]));
      const fallbackPick = (fallback: PickFallback, error: unknown): ScoredCandidate[] => {
        console.warn(
          `[album-of-the-day] ollama engine fell back (${fallback}):`,
          error instanceof Error ? error.message : error,
        );
        return [{ ...shortlist[0], fallback }, ...shortlist.slice(1)];
      };
      try {
        const texts = await loadText(shortlist.map((s) => s.albumId)).catch(() => new Map());
        const client = createClient();
        const reply = await client.chat(
          {
            model: client.model,
            stream: false,
            think: false,
            format: outputSchema(shortlist.map((s) => s.albumId)),
            options: { temperature: 0.6, num_ctx: 8192 },
            messages: [
              { role: "system", content: SYSTEM_PROMPT },
              { role: "user", content: userMessage(shortlist, byId, texts, ctx) },
            ],
          },
          OPERATION,
        );
        const chosen = checkAnswer(reply.content, shortlist, byId);
        return [chosen, ...shortlist.filter((s) => s.albumId !== chosen.albumId)];
      } catch (error) {
        return fallbackPick(fallbackFor(error), error);
      }
    },
  };
}
