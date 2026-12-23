import { BASELINE_ENGINE, type AlbumOfTheDayConfig, type EngineWeight } from "./config";
import { normalizeArtist, type Candidate } from "./candidates";
import { dayNumber } from "./dates";
import { ENGINES, type AlbumEngine, type PickFallback } from "./engines";

/**
 * One day's picks (#1627): each slot from a different engine, no album or
 * artist twice in a day, and the artists of recent days' picks left out. Pure
 * and seeded by date and profile, so recomputing gives the same picks.
 */

export type DayPick = {
  slot: number;
  engine: string;
  albumId: number;
  releaseId: string;
  friendId: number;
  title: string;
  artist: string;
  sides: string[];
  sideLevel: boolean;
  reason: string;
  score: number;
  /** Set when the Ollama engine fell back to a rule-based pick (#1628). */
  fallback?: PickFallback | null;
};

/** FNV-1a, for seeds. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: small, fast and good enough to shuffle a shelf. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Which engines fill today's slots, headline first. With more engines than
 * slots, the baseline always plays and the rest are drawn by weight. The
 * chosen engines keep config order, rotated by the day number, so each one
 * headlines in turn and being first doesn't skew its hit rate. The engines
 * left over follow, as stand-ins for one that finds nothing.
 */
export function slotEngines(engines: EngineWeight[], slots: number, date: string, seed: string) {
  let chosen: string[];
  if (engines.length <= slots) {
    chosen = engines.map((e) => e.id);
  } else {
    const rng = seededRng(hashSeed(`${date}|${seed}|engines`));
    chosen = [BASELINE_ENGINE];
    const rest = engines.filter((e) => e.id !== BASELINE_ENGINE);
    while (chosen.length < slots && rest.length) {
      const total = rest.reduce((sum, e) => sum + e.weight, 0);
      let roll = rng() * total;
      let index = rest.findIndex((e) => (roll -= e.weight) < 0);
      if (index < 0) index = rest.length - 1;
      chosen.push(rest.splice(index, 1)[0].id);
    }
  }
  const ordered = engines.map((e) => e.id).filter((id) => chosen.includes(id));
  const shift = ((dayNumber(date) % ordered.length) + ordered.length) % ordered.length;
  const rotated = [...ordered.slice(shift), ...ordered.slice(0, shift)];
  const spare = engines.map((e) => e.id).filter((id) => !chosen.includes(id));
  return { slots: rotated, spare };
}

export type ComputePicksInput = {
  config: Pick<AlbumOfTheDayConfig, "engines" | "picks" | "timeZone">;
  pool: Candidate[];
  date: string;
  weekday: number;
  now: Date;
  userId: string;
  /** Normalised artists of the last days' picks. */
  recentArtists: Set<string>;
  engines?: Record<string, AlbumEngine>;
};

export async function computePicks(input: ComputePicksInput): Promise<DayPick[]> {
  const registry = input.engines ?? ENGINES;
  const known = input.config.engines.filter((e) => registry[e.id]);
  // An engine that needs a service (the local model) joins only while it's there.
  const ready = await Promise.all(known.map((e) => registry[e.id].available?.() ?? true));
  const available = known.filter((_, i) => ready[i]);
  const { slots, spare } = slotEngines(available, input.config.picks, input.date, input.userId);
  const byId = new Map(input.pool.map((c) => [c.albumId, c]));
  const eligible = input.pool.filter(
    (c) => c.eligible && !input.recentArtists.has(normalizeArtist(c.artist)),
  );

  const picks: DayPick[] = [];
  const queue = [...slots];
  const fallbacks = [...spare];
  while (picks.length < input.config.picks && queue.length) {
    const engineId = queue.shift()!;
    const chosenAlbums = new Set(picks.map((p) => p.albumId));
    const chosenArtists = new Set(picks.map((p) => normalizeArtist(p.artist)));
    const candidates = eligible.filter(
      (c) => !chosenAlbums.has(c.albumId) && !chosenArtists.has(normalizeArtist(c.artist)),
    );
    const scored = await registry[engineId].score(candidates, {
      date: input.date,
      weekday: input.weekday,
      now: input.now,
      timeZone: input.config.timeZone,
      rng: seededRng(hashSeed(`${input.date}|${input.userId}|${engineId}`)),
      library: input.pool,
    });
    const top = scored[0];
    if (!top) {
      // This engine found nothing today: an unused engine takes the slot.
      if (fallbacks.length) queue.unshift(fallbacks.shift()!);
      continue;
    }
    const album = byId.get(top.albumId)!;
    picks.push({
      slot: picks.length + 1,
      engine: engineId,
      albumId: album.albumId,
      releaseId: album.releaseId,
      friendId: album.friendId,
      title: album.title,
      artist: album.artist,
      sides: top.sides,
      sideLevel: album.sideLevel,
      reason: top.reason,
      score: top.score,
      fallback: top.fallback ?? null,
    });
  }
  return picks;
}
