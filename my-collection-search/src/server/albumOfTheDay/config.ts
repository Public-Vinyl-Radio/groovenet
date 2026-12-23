import { getDisplayTimeZone } from "@/server/config/timeZone";

/**
 * Install config for album of the day (#1627). Every value has a default (the
 * owner's), read at call time from `ALBUM_OF_THE_DAY_*`; a malformed value
 * falls back to its default with a warning rather than stopping the timer.
 */

export const BASELINE_ENGINE = "random";

export type EngineWeight = { id: string; weight: number };

export type AlbumOfTheDayConfig = {
  /** Local minutes after midnight when the push goes out. */
  pushMinutes: number;
  /** Local minutes after midnight when a listening day ends (the next morning). */
  listenUntilMinutes: number;
  timeZone: string;
  /** Sides spun in this many days are on cooldown. */
  cooldownDays: number;
  /** Artists picked in this many days are left out. */
  artistDays: number;
  picks: number;
  /** In config order, which the slot rotation follows. Always holds the baseline. */
  engines: EngineWeight[];
  /** `albums.format` values that count, lower-cased. */
  formats: string[];
  /** Fewer tracks than this is a single or a 12", not an LP. 0 keeps them. */
  minTracks: number;
  showEngine: boolean;
};

export const DEFAULTS = {
  time: "07:00",
  listenUntil: "03:00",
  cooldownDays: 30,
  artistDays: 10,
  picks: 3,
  engines: "rediscovery:1,never_spun:1,random:1",
  formats: "Vinyl",
  minTracks: 5,
};

type Env = Record<string, string | undefined>;

const warn = (name: string, value: string, fallback: string | number) =>
  console.warn(`[album-of-the-day] ${name}="${value}" is not valid, using ${fallback}`);

export function parseClock(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function clock(env: Env, name: string, fallback: string): number {
  const raw = env[name]?.trim();
  if (raw) {
    const minutes = parseClock(raw);
    if (minutes != null) return minutes;
    warn(name, raw, fallback);
  }
  return parseClock(fallback)!;
}

function int(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (Number.isInteger(value) && value >= min && value <= max) return value;
  warn(name, raw, fallback);
  return fallback;
}

/** `rediscovery:2,never_spun,random:1`: a missing weight is 1, 0 turns an engine off. */
export function parseEngines(raw: string, known: readonly string[]): EngineWeight[] {
  const engines: EngineWeight[] = [];
  for (const part of raw.split(",")) {
    const [idRaw, weightRaw] = part.split(":");
    const id = idRaw?.trim();
    if (!id) continue;
    if (!known.includes(id)) {
      console.warn(`[album-of-the-day] unknown engine "${id}" left out`);
      continue;
    }
    const weight = weightRaw == null || weightRaw.trim() === "" ? 1 : Number(weightRaw);
    if (!Number.isFinite(weight) || weight < 0) {
      console.warn(`[album-of-the-day] engine "${id}" has a bad weight, left out`);
      continue;
    }
    if (engines.some((e) => e.id === id)) continue;
    if (weight > 0 || id === BASELINE_ENGINE) engines.push({ id, weight: weight || 1 });
  }
  // The random baseline stays in permanently: every other engine is judged against it.
  if (!engines.some((e) => e.id === BASELINE_ENGINE)) {
    engines.push({ id: BASELINE_ENGINE, weight: 1 });
  }
  return engines;
}

export function readAlbumOfTheDayConfig(
  env: Env = process.env,
  known: readonly string[] = [],
): AlbumOfTheDayConfig {
  const formats = (env.ALBUM_OF_THE_DAY_FORMATS?.trim() || DEFAULTS.formats)
    .split(",")
    .map((f) => f.trim().toLowerCase())
    .filter(Boolean);
  return {
    pushMinutes: clock(env, "ALBUM_OF_THE_DAY_TIME", DEFAULTS.time),
    listenUntilMinutes: clock(env, "ALBUM_OF_THE_DAY_LISTEN_UNTIL", DEFAULTS.listenUntil),
    timeZone: getDisplayTimeZone(),
    cooldownDays: int(env, "ALBUM_OF_THE_DAY_COOLDOWN_DAYS", DEFAULTS.cooldownDays, 0, 3650),
    artistDays: int(env, "ALBUM_OF_THE_DAY_ARTIST_DAYS", DEFAULTS.artistDays, 0, 365),
    picks: int(env, "ALBUM_OF_THE_DAY_PICKS", DEFAULTS.picks, 1, 10),
    engines: parseEngines(env.ALBUM_OF_THE_DAY_ENGINES?.trim() || DEFAULTS.engines, known),
    formats: formats.length ? formats : [DEFAULTS.formats.toLowerCase()],
    minTracks: int(env, "ALBUM_OF_THE_DAY_MIN_TRACKS", DEFAULTS.minTracks, 0, 100),
    showEngine: env.ALBUM_OF_THE_DAY_SHOW_ENGINE?.trim().toLowerCase() === "true",
  };
}
