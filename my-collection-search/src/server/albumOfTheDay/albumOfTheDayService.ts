import {
  notificationCategoryEnabled,
  type AlbumOfTheDayResponse,
  type AlbumOfTheDayStatsResponse,
  ALBUM_OF_THE_DAY_NO_LIBRARY_NOTICE,
} from "@groovenet/contracts";
import { getDisplayTimeZone } from "@/server/config/timeZone";
import { enqueueNotification } from "@/server/notifications/notificationService";
import { notificationRepository } from "@/server/repositories/notificationRepository";
import {
  albumOfTheDayRepository,
  type PickProfile,
  type StoredDayWithPicks,
  type StoredPick,
} from "@/server/repositories/albumOfTheDayRepository";
import { isDraining } from "@/server/services/drainState";
import { buildCandidates, normalizeArtist, pickHeadline } from "./candidates";
import { readAlbumOfTheDayConfig, type AlbumOfTheDayConfig } from "./config";
import { addDays, dayNumber, localNow } from "./dates";
import { ENGINES, ENGINE_IDS, engineLabel, type AlbumEngine } from "./engines";
import { evaluateDay } from "./outcomes";
import { MIN_PICKS, computeEngineStats, computeVinylDays } from "./stats";
import { computePicks } from "./picker";

/**
 * Album of the day (#1627, epic #1630). A timer, in every app process and so
 * in both blue/green colours (#1477), does three idempotent things per
 * profile that resolves to a library (its own, else the owner's, #1695) and the `album_of_the_day` category on:
 *
 * 1. From the push time, stores today's picks once (`insertDay`).
 * 2. Queues one banner for them: the day's push is claimed with a
 *    conditional update, and the outbox key is per date.
 * 3. Evaluates hits and the vinyl day for days whose window has opened,
 *    until one evaluation lands after the window closed.
 *
 * A profile with the category off gets no picks at all, so every stored day
 * was pushed and its hit rate means something.
 */

export const CATEGORY = "album_of_the_day";
export const TICK_MS = 5 * 60_000;
export const FIRST_TICK_DELAY_MS = 30_000;
export const DEFAULT_READ_DAYS = 7;

type Repo = Pick<
  typeof albumOfTheDayRepository,
  | "listPickProfiles"
  | "listPoolAlbums"
  | "listLastPlayed"
  | "listSpinEventsSince"
  | "listRecentPickArtists"
  | "findDay"
  | "insertDay"
  | "claimPush"
  | "releasePush"
  | "setNotificationId"
  | "listDueDays"
  | "listSpinsBetween"
  | "saveOutcome"
>;

export type AlbumOfTheDayDeps = {
  repo?: Repo;
  enqueue?: typeof enqueueNotification;
  getPreferences?: (userId: string) => Promise<Record<string, boolean>>;
  config?: AlbumOfTheDayConfig;
  engines?: Record<string, AlbumEngine>;
  now?: () => Date;
};

const resolve = (deps: AlbumOfTheDayDeps) => ({
  repo: deps.repo ?? albumOfTheDayRepository,
  enqueue: deps.enqueue ?? enqueueNotification,
  getPreferences:
    deps.getPreferences ?? ((id: string) => notificationRepository.getPreferences(id)),
  config: deps.config ?? readAlbumOfTheDayConfig(process.env, ENGINE_IDS),
  engines: deps.engines ?? ENGINES,
  now: deps.now ?? (() => new Date()),
});

type Resolved = ReturnType<typeof resolve>;

/** Today's stored picks for a profile, computing and storing them once if missing. */
export async function ensureDay(
  profile: PickProfile,
  date: string,
  weekday: number,
  r: Resolved,
): Promise<{ created: boolean; day: StoredDayWithPicks }> {
  const existing = await r.repo.findDay(profile.userId, date);
  if (existing) return { created: false, day: existing };
  const now = r.now();
  const { config } = r;
  const [albums, lastPlayed, events, artists] = await Promise.all([
    r.repo.listPoolAlbums(profile.friendId, profile.userId, {
      formats: config.formats,
      minTracks: config.minTracks,
    }),
    r.repo.listLastPlayed(profile.friendId),
    r.repo.listSpinEventsSince(
      profile.friendId,
      new Date(now.getTime() - config.cooldownDays * 86_400_000),
    ),
    r.repo.listRecentPickArtists(profile.userId, addDays(date, -config.artistDays), date),
  ]);
  const pool = buildCandidates(albums, lastPlayed, events, {
    now,
    cooldownDays: config.cooldownDays,
  });
  const picks = await computePicks({
    config,
    pool,
    date,
    weekday,
    now,
    userId: profile.userId,
    recentArtists: new Set(artists.map(normalizeArtist)),
    engines: r.engines,
  });
  return r.repo.insertDay({
    userId: profile.userId,
    friendId: profile.friendId,
    date,
    listenUntilMinutes: config.listenUntilMinutes,
    timeZone: config.timeZone,
    picks,
  });
}

/** The screen the banner opens: that day's picks (#1644). */
export const picksLink = (date: string) => `groovenet://albums/of-the-day?date=${date}`;

/**
 * The banner: "Album of the day: sides C–D of Hex", then the headline's
 * physical identifier (left out when it has none), artist and reason, and
 * "+2 more picks" for the rest; the screen shows them (#1644). The engine
 * label shows only when configured. The tap opens that day's picks screen.
 */
export function formatBanner(day: { date: string; picks: StoredPick[] }, showEngine: boolean) {
  const [head, ...rest] = day.picks;
  const tag = showEngine ? `[${engineLabel(head.engine)}] ` : "";
  const first = [head.library_identifier, `${tag}${head.artist}`, head.reason].filter(Boolean);
  const lines = [first.join(" · ")];
  if (rest.length) lines.push(`+${rest.length} more ${rest.length === 1 ? "pick" : "picks"}`);
  return {
    title: `Album of the day: ${pickHeadline(head.title, head.sides)}`,
    body: lines.join("\n"),
    deepLink: picksLink(day.date),
  };
}

/** Queues the day's banner once. Returns whether this call queued it. */
export async function pushDay(day: StoredDayWithPicks, r: Resolved): Promise<boolean> {
  if (day.notified_at || !day.picks.length) return false;
  if (!(await r.repo.claimPush(day.user_id, day.pick_date))) return false;
  try {
    const banner = formatBanner({ date: day.pick_date, picks: day.picks }, r.config.showEngine);
    const result = await r.enqueue({
      userId: day.user_id,
      category: CATEGORY,
      ...banner,
      dedupeKey: `${CATEGORY}:${day.pick_date}`,
    });
    await r.repo.setNotificationId(day.user_id, day.pick_date, result.id);
    return result.created;
  } catch (error) {
    await r.repo.releasePush(day.user_id, day.pick_date);
    throw error;
  }
}

/** Evaluates every due day for a profile; returns how many were written. */
export async function evaluateDue(profile: PickProfile, r: Resolved): Promise<number> {
  const now = r.now();
  const days = await r.repo.listDueDays(profile.userId, now);
  for (const day of days) {
    const spins = await r.repo.listSpinsBetween(day.friend_id, day.window_start, day.window_end);
    const outcome = evaluateDay(
      {
        windowStart: day.window_start,
        windowEnd: day.window_end,
        notifiedAt: day.notified_at,
        createdAt: day.created_at,
      },
      day.picks.map((p) => ({ slot: p.slot, releaseId: p.release_id, friendId: p.friend_id })),
      spins,
    );
    await r.repo.saveOutcome(profile.userId, day.pick_date, outcome, now);
  }
  return days.length;
}

export type RunSummary = { computed: number; pushed: number; evaluated: number };

/** One timer pass. Safe to run in two processes at once. */
export async function runAlbumOfTheDay(deps: AlbumOfTheDayDeps = {}): Promise<RunSummary> {
  const r = resolve(deps);
  const summary: RunSummary = { computed: 0, pushed: 0, evaluated: 0 };
  const local = localNow(r.now(), r.config.timeZone);
  for (const profile of await r.repo.listPickProfiles()) {
    const prefs = await r.getPreferences(profile.userId);
    if (notificationCategoryEnabled(CATEGORY, prefs) && local.minutes >= r.config.pushMinutes) {
      const { created, day } = await ensureDay(profile, local.date, local.weekday, r);
      if (created) summary.computed++;
      if (await pushDay(day, r)) summary.pushed++;
    }
    summary.evaluated += await evaluateDue(profile, r);
  }
  return summary;
}

const STARTED_KEY = "__groovenetAlbumOfTheDay";
type Global = typeof globalThis & { [STARTED_KEY]?: boolean };

export function startAlbumOfTheDay(): void {
  const g = globalThis as Global;
  if (g[STARTED_KEY]) return;
  g[STARTED_KEY] = true;
  let running = false;
  const tick = async () => {
    if (running || isDraining()) return;
    running = true;
    try {
      const result = await runAlbumOfTheDay();
      if (result.computed || result.pushed) {
        console.info(
          `[album-of-the-day] ${result.computed} day(s) picked, ${result.pushed} banner(s) queued`,
        );
      }
    } catch (error) {
      console.error(
        "[album-of-the-day] run failed:",
        error instanceof Error ? error.message : error,
      );
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), FIRST_TICK_DELAY_MS).unref?.();
  setInterval(() => void tick(), TICK_MS).unref?.();
}

const formatClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const iso = (value: Date | null) => (value ? new Date(value).toISOString() : null);

/** Recent days and their picks for the read path (`GET /api/albums/of-the-day`). */
export async function readAlbumOfTheDay(
  userId: string,
  query: { date?: string; days?: number },
  deps: Pick<AlbumOfTheDayDeps, "now" | "config" | "getPreferences"> & {
    repo?: Pick<typeof albumOfTheDayRepository, "listDays" | "resolveLibraryFriendId">;
    timeZone?: string;
  } = {},
): Promise<AlbumOfTheDayResponse> {
  const repo = deps.repo ?? albumOfTheDayRepository;
  const timeZone = deps.timeZone ?? getDisplayTimeZone();
  const config = deps.config ?? readAlbumOfTheDayConfig(process.env, ENGINE_IDS);
  const prefs = await (deps.getPreferences ?? ((id) => notificationRepository.getPreferences(id)))(
    userId,
  );
  const today = localNow((deps.now ?? (() => new Date()))(), timeZone).date;
  const to = query.date ?? today;
  const from = addDays(to, -((query.days ?? DEFAULT_READ_DAYS) - 1));
  const [days, libraryId] = await Promise.all([
    repo.listDays(userId, from, to),
    repo.resolveLibraryFriendId(userId),
  ]);
  return {
    time_zone: timeZone,
    push_time: formatClock(config.pushMinutes),
    today,
    enabled: notificationCategoryEnabled(CATEGORY, prefs),
    show_engine: config.showEngine,
    has_library: libraryId != null,
    days: days.map((day) => {
      return {
        date: day.pick_date,
        window_start: iso(day.window_start)!,
        window_end: iso(day.window_end)!,
        notified_at: iso(day.notified_at),
        evaluated_at: iso(day.evaluated_at),
        vinyl_spins: day.vinyl_spins,
        fingerprinted_spins: day.fingerprinted_spins,
        vinyl_day: day.vinyl_spins == null ? null : day.vinyl_spins > 0,
        hits: day.picks.filter((p) => p.hit_at).length,
        picks: day.picks.map((p) => ({
          slot: p.slot,
          engine: p.engine,
          engine_label: engineLabel(p.engine),
          album_id: p.album_id,
          release_id: p.release_id,
          friend_id: p.friend_id,
          title: p.title,
          artist: p.artist,
          sides: p.sides,
          side_level: p.side_level,
          reason: p.reason,
          fallback: p.fallback,
          hit_at: iso(p.hit_at),
          library_identifier: p.library_identifier,
          cover_url: p.cover_url,
          opened_at: iso(p.opened_at),
        })),
      };
    }),
  };
}

/**
 * Why album of the day can't deliver for a profile, or null (#1695): the
 * category is on but the profile resolves to no library, its own or the
 * owner's. Settings shows it beside the switch.
 */
export async function albumOfTheDayNotice(
  userId: string,
  enabled: boolean,
  deps: { repo?: Pick<typeof albumOfTheDayRepository, "resolveLibraryFriendId"> } = {},
): Promise<string | null> {
  if (!enabled) return null;
  const repo = deps.repo ?? albumOfTheDayRepository;
  return (await repo.resolveLibraryFriendId(userId)) == null
    ? ALBUM_OF_THE_DAY_NO_LIBRARY_NOTICE
    : null;
}

export const DEFAULT_STATS_DAYS = 90;

/**
 * Per-engine hit rates over a window (`days` back from today, or from
 * `since`) and the install-wide vinyl-day rate before and after the first pick
 * (#1628). Read only; both are computed on request from the stored picks and
 * the spin tables.
 */
export async function readAlbumOfTheDayStats(
  userId: string,
  query: { days?: number; since?: string },
  deps: Pick<AlbumOfTheDayDeps, "now"> & {
    repo?: Pick<
      typeof albumOfTheDayRepository,
      "listStatsPicks" | "firstPickDate" | "listVinylDays"
    >;
    timeZone?: string;
    listenUntilMinutes?: number;
  } = {},
): Promise<AlbumOfTheDayStatsResponse> {
  const repo = deps.repo ?? albumOfTheDayRepository;
  const timeZone = deps.timeZone ?? getDisplayTimeZone();
  const listenUntilMinutes =
    deps.listenUntilMinutes ?? readAlbumOfTheDayConfig(process.env, ENGINE_IDS).listenUntilMinutes;
  const today = localNow((deps.now ?? (() => new Date()))(), timeZone).date;
  const from = query.since ?? addDays(today, -((query.days ?? DEFAULT_STATS_DAYS) - 1));
  const picks = await repo.listStatsPicks(userId, from, today);
  const first = await repo.firstPickDate(userId);
  let vinylDays: string[] = [];
  if (first) {
    // Wide bounds; computeVinylDays keeps only the listening days it wants.
    const spanDays = Math.max(0, dayNumber(today) - dayNumber(first.date));
    vinylDays = await repo.listVinylDays(
      first.friendId,
      new Date(Date.parse(`${addDays(first.date, -spanDays - 2)}T00:00:00Z`)),
      new Date(Date.parse(`${addDays(today, 2)}T00:00:00Z`)),
      timeZone,
      listenUntilMinutes,
    );
  }
  return {
    time_zone: timeZone,
    from,
    to: today,
    min_picks: MIN_PICKS,
    ...computeEngineStats(picks),
    vinyl_days: computeVinylDays({ firstPickDate: first?.date ?? null, today, vinylDays }),
  };
}

/**
 * Records that a pick's card was opened (#1644). The first open sticks.
 * Returns null when the profile has no such pick.
 */
export async function openAlbumOfTheDayPick(
  userId: string,
  body: { date: string; slot: number },
  deps: { repo?: Pick<typeof albumOfTheDayRepository, "markOpened"> } = {},
): Promise<{ opened_at: string } | null> {
  const repo = deps.repo ?? albumOfTheDayRepository;
  const openedAt = await repo.markOpened(userId, body.date, body.slot);
  return openedAt ? { opened_at: openedAt.toISOString() } : null;
}
