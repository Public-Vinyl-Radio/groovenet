import {
  ALBUM_OF_THE_DAY_NO_LIBRARY_NOTICE,
  type AlbumOfTheDayDay,
  type AlbumOfTheDayResponse,
} from "@groovenet/contracts";

// What the Today's picks screen and the Home card say, decided from the API
// response alone (#1644). The same rules as the iOS screen (PicksScreen).

export const HISTORY_DAYS = 7;
export const SETTINGS_NOTIFICATIONS_HREF = "/settings/notifications";
export const PICKS_HREF = "/albums/of-the-day";

export type PickCardData = {
  slot: number;
  title: string;
  artist: string;
  releaseId: string;
  friendId: number;
  /** The physical identifier; null when the album has none. */
  identifier: string | null;
  /** "Sides C–D", "Side B" or "Whole record". */
  sideChip: string;
  reason: string;
  /** Only when the install shows engines. */
  engineLabel: string | null;
  /** A fingerprinted spin reached the turntable; set by play tracking, never by a button. */
  played: boolean;
  coverUrl: string | null;
};

export type PicksDayData = {
  date: string;
  cards: PickCardData[];
  playedCount: number;
  playedSummary: string;
};

export type PicksNotice =
  | { kind: "category_off" }
  | { kind: "no_library" }
  | { kind: "arrives"; pushTime: string }
  | { kind: "no_candidates" }
  | { kind: "nothing_for_date"; date: string };

export type PicksScreenData = {
  /** The day shown as cards: the date asked about, or the latest earlier day before the push time. */
  focus: PicksDayData | null;
  notice: PicksNotice | null;
  /** The last 7 days with picks, newest first, the shown day left out. */
  history: PicksDayData[];
  showsToday: boolean;
};

/** "C–D", "A, C", "A–B, D": a run of consecutive single letters joins with an en dash. */
export function formatSides(sides: string[]): string {
  const runs: string[][] = [];
  for (const side of sides) {
    const run = runs[runs.length - 1];
    const prev = run?.[run.length - 1];
    if (
      run &&
      side.length === 1 &&
      prev?.length === 1 &&
      side.charCodeAt(0) === prev.charCodeAt(0) + 1
    ) {
      run.push(side);
    } else runs.push([side]);
  }
  return runs.map((r) => (r.length > 1 ? `${r[0]}–${r[r.length - 1]}` : r[0])).join(", ");
}

export function sideChip(sides: string[]): string {
  if (!sides.length) return "Whole record";
  return `${sides.length === 1 ? "Side" : "Sides"} ${formatSides(sides)}`;
}

/** "07:00" → "7:00". */
export function clock(time: string): string {
  return time.startsWith("0") ? time.slice(1) : time;
}

export function noticeText(notice: PicksNotice): string {
  switch (notice.kind) {
    case "category_off":
      return "Album of the day is off for this profile.";
    case "no_library":
      return ALBUM_OF_THE_DAY_NO_LIBRARY_NOTICE;
    case "arrives":
      return `Today’s picks arrive at ${clock(notice.pushTime)}.`;
    case "no_candidates":
      return "No records to pick from today. Everything is resting or has no tracks.";
    case "nothing_for_date":
      return `No picks for ${notice.date}.`;
  }
}

/** "Tue, Dec 22" from "2026-12-22". */
export function dayTitle(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

const toDay = (day: AlbumOfTheDayDay, showEngine: boolean): PicksDayData => {
  const cards = [...day.picks]
    .sort((a, b) => a.slot - b.slot)
    .map((pick) => ({
      slot: pick.slot,
      title: pick.title,
      artist: pick.artist,
      releaseId: pick.release_id,
      friendId: pick.friend_id,
      identifier: pick.library_identifier?.trim() || null,
      sideChip: sideChip(pick.sides),
      reason: pick.reason,
      engineLabel: showEngine ? pick.engine_label : null,
      played: pick.hit_at != null,
      coverUrl: pick.cover_url,
    }));
  const playedCount = cards.filter((c) => c.played).length;
  return {
    date: day.date,
    cards,
    playedCount,
    playedSummary: playedCount ? `${playedCount} of ${cards.length} played` : "None played",
  };
};

export function buildPicksScreen(
  response: AlbumOfTheDayResponse,
  requestedDate?: string | null,
): PicksScreenData {
  const date = requestedDate ?? response.today;
  const withPicks = response.days.filter((d) => d.picks.length > 0);
  let focus: PicksDayData | null = null;
  let notice: PicksNotice | null = null;
  const exact = response.days.find((d) => d.date === date);
  if (exact) {
    if (exact.picks.length === 0) notice = { kind: "no_candidates" };
    else focus = toDay(exact, response.show_engine);
  } else if (!response.enabled) {
    notice = { kind: "category_off" };
  } else if (response.has_library === false) {
    notice = { kind: "no_library" };
  } else if (date === response.today) {
    notice = { kind: "arrives", pushTime: response.push_time };
    const earlier = withPicks.find((d) => d.date < date);
    focus = earlier ? toDay(earlier, response.show_engine) : null;
  } else {
    notice = { kind: "nothing_for_date", date };
  }
  const history = withPicks
    .filter((d) => d.date !== focus?.date)
    .slice(0, HISTORY_DAYS)
    .map((d) => toDay(d, response.show_engine));
  return { focus, notice, history, showsToday: focus?.date === response.today };
}
