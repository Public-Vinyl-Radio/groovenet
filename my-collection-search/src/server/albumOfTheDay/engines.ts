import { formatSides, normalizeArtist, type Candidate } from "./candidates";
import { agoLabel, whenLabel } from "./dates";
import { ollamaEngine } from "./ollamaEngine";

/**
 * Album-of-the-day engines (#1627). An engine takes the filtered pool (with
 * each album's spin history) and today's context and returns scored
 * candidates, highest first, each with the sides it offers and a reason line.
 * Adding an engine is a module here and an entry in `ENGINES`; the stored rows
 * only name its id, so the schema doesn't change (the #1190 idea).
 */

export type EngineContext = {
  date: string;
  weekday: number;
  now: Date;
  timeZone: string;
  /** Seeded per day, profile and engine: a recompute picks the same. */
  rng: () => number;
  /** The whole pool before filters, for priors such as an artist's ratings. */
  library: Candidate[];
};

/** Why an engine that normally chooses by other means took a rule-based pick instead (#1628). */
export type PickFallback = "unavailable" | "invalid" | "error";

export type ScoredCandidate = {
  albumId: number;
  sides: string[];
  reason: string;
  score: number;
  /** Set on the pick of an engine that fell back; stored with the pick so stats can count it. */
  fallback?: PickFallback;
};

export type AlbumEngine = {
  id: string;
  label: string;
  /**
   * Whether the engine may take a slot today. An engine that needs a service
   * (the local model) says so here and is left out of the rotation otherwise.
   */
  available?(): boolean | Promise<boolean>;
  /** Highest score first. May be async: the Ollama engine calls a model. */
  score(
    candidates: Candidate[],
    ctx: EngineContext,
  ): ScoredCandidate[] | Promise<ScoredCandidate[]>;
};

/** The rule-based engines score synchronously. */
export type SyncEngine = Omit<AlbumEngine, "score"> & {
  score(candidates: Candidate[], ctx: EngineContext): ScoredCandidate[];
};

/** How much a seeded nudge can reorder close scores, so the top isn't the same every day. */
const JITTER = 0.15;
/** Staleness saturates at two years. */
const STALE_DAYS = 730;
const NEUTRAL = 0.5;
/** Enough that a part-played record of average quality ties a top-rated one unplayed for two years. */
const PARTIAL_BOOST = 0.75;

const byScore = (a: ScoredCandidate, b: ScoredCandidate) =>
  b.score - a.score || a.albumId - b.albumId;
const stars = (rating: number) => `${Math.round(rating * 10) / 10}★`;
const quality = (rating: number | null) => (rating == null ? NEUTRAL : (rating - 1) / 4);

/** The sides offered: the free ones while others cool down; empty for the whole record. */
const offered = (c: Candidate) =>
  c.sideLevel && c.freeSides.length < c.sides.length ? c.freeSides : [];

/**
 * Rediscovery: well rated, longest since its last spin. An album with sides
 * spun recently and others still free comes back first: "You played A–B on
 * Tuesday; C–D are waiting".
 */
export const rediscoveryEngine: SyncEngine = {
  id: "rediscovery",
  label: "Rediscovery",
  score(candidates, ctx) {
    return candidates
      .filter((c) => c.lastSpunAt != null)
      .map((c) => {
        const partial = c.sideLevel && c.recentSides.length > 0 && c.freeSides.length > 0;
        const days = (ctx.now.getTime() - c.lastSpunAt!.getTime()) / 86_400_000;
        const stale = Math.min(Math.max(days, 0), STALE_DAYS) / STALE_DAYS;
        const score =
          0.5 * quality(c.rating) +
          0.5 * stale +
          (partial ? PARTIAL_BOOST : 0) +
          JITTER * ctx.rng();
        let reason: string;
        if (partial) {
          const latest = c.recentSides.reduce((a, b) => (b.at > a.at ? b : a));
          const played = formatSides(c.recentSides.map((s) => s.key));
          const waiting = formatSides(c.freeSides);
          reason = `You played ${played} ${whenLabel(latest.at, ctx.now, ctx.timeZone)}; ${waiting} ${c.freeSides.length === 1 ? "is" : "are"} waiting`;
        } else {
          reason = `Last on the turntable ${agoLabel(c.lastSpunAt!, ctx.now)}`;
          if (c.rating != null) reason += `, rated ${stars(c.rating)}`;
        }
        return { albumId: c.albumId, sides: offered(c), reason, score };
      })
      .sort(byScore);
  },
};

/** The mean rating of the library's other rated albums sharing a key, or null. */
function priorBy(
  library: Candidate[],
  key: (c: Candidate) => string | null,
): Map<string, { sum: number; n: number }> {
  const totals = new Map<string, { sum: number; n: number }>();
  for (const c of library) {
    const k = key(c);
    if (!k || c.rating == null) continue;
    const t = totals.get(k) ?? { sum: 0, n: 0 };
    t.sum += c.rating;
    t.n += 1;
    totals.set(k, t);
  }
  return totals;
}

/**
 * Never spun: owned and never on the turntable. Quality is its rating, else
 * how you rate the artist's other records, else the label's.
 */
export const neverSpunEngine: SyncEngine = {
  id: "never_spun",
  label: "Never spun",
  score(candidates, ctx) {
    const byArtist = priorBy(ctx.library, (c) => normalizeArtist(c.artist));
    const byLabel = priorBy(ctx.library, (c) => c.label?.trim().toLowerCase() || null);
    // An unrated album isn't in the totals, so its own rating never feeds its prior.
    const mean = (totals: Map<string, { sum: number; n: number }>, key: string | null) => {
      const t = key ? totals.get(key) : undefined;
      return t ? t.sum / t.n : null;
    };
    return candidates
      .filter((c) => c.lastSpunAt == null)
      .map((c) => {
        let rating = c.rating;
        let reason: string;
        if (rating != null) {
          reason = `Never played, rated ${stars(rating)}`;
        } else {
          const artist = mean(byArtist, normalizeArtist(c.artist));
          const label =
            artist == null ? mean(byLabel, c.label?.trim().toLowerCase() || null) : null;
          rating = artist ?? label;
          if (artist != null)
            reason = `Never played; you rate ${c.artist}'s other records ${stars(artist)}`;
          else if (label != null)
            reason = `Never played; you rate other releases on ${c.label} ${stars(label)}`;
          else if (c.dateAdded)
            reason = `Never played since you added it in ${c.dateAdded.getUTCFullYear()}`;
          else reason = "Never played";
        }
        return {
          albumId: c.albumId,
          sides: offered(c),
          reason,
          score: quality(rating) + JITTER * ctx.rng(),
        };
      })
      .sort(byScore);
  },
};

/** Random baseline: a plain random pick from the filtered pool. Stays in permanently. */
export const randomEngine: SyncEngine = {
  id: "random",
  label: "Random",
  score(candidates, ctx) {
    return candidates
      .map((c) => ({
        albumId: c.albumId,
        sides: offered(c),
        reason: "A random pull from the shelf",
        score: ctx.rng(),
      }))
      .sort(byScore);
  },
};

/**
 * The deterministic engines whose scores build the Ollama shortlist. The
 * random baseline isn't one: it has no opinion to combine.
 */
export const SHORTLIST_SCORERS: AlbumEngine[] = [rediscoveryEngine, neverSpunEngine];

export const ENGINES: Record<string, AlbumEngine> = Object.fromEntries(
  [rediscoveryEngine, neverSpunEngine, randomEngine, ollamaEngine(SHORTLIST_SCORERS)].map((e) => [
    e.id,
    e,
  ]),
);

export const ENGINE_IDS = Object.keys(ENGINES);

export const engineLabel = (id: string) => ENGINES[id]?.label ?? id;
