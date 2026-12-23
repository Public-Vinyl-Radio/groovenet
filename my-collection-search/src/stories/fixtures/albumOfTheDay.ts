import type {
  AlbumOfTheDayDay,
  AlbumOfTheDayPick,
  AlbumOfTheDayResponse,
} from "@groovenet/contracts";

// Album of the day fixtures (#1644), shared by the picks tests.

export const pick = (slot: number, over: Partial<AlbumOfTheDayPick> = {}): AlbumOfTheDayPick => ({
  slot,
  engine: "random",
  engine_label: "Random",
  album_id: slot,
  release_id: `r${slot}`,
  friend_id: 6,
  title: `Title ${slot}`,
  artist: `Artist ${slot}`,
  sides: [],
  side_level: true,
  reason: `Reason ${slot}`,
  fallback: null,
  hit_at: null,
  library_identifier: null,
  cover_url: `/api/covers/${slot}.jpg`,
  opened_at: null,
  ...over,
});

export const day = (date: string, picks: AlbumOfTheDayPick[]): AlbumOfTheDayDay => ({
  date,
  window_start: `${date}T11:00:00.000Z`,
  window_end: `${date}T11:00:00.000Z`,
  notified_at: `${date}T15:00:00.000Z`,
  evaluated_at: null,
  vinyl_spins: null,
  fingerprinted_spins: null,
  vinyl_day: null,
  hits: picks.filter((p) => p.hit_at).length,
  picks,
});

export const response = (
  days: AlbumOfTheDayDay[],
  over: Partial<AlbumOfTheDayResponse> = {},
): AlbumOfTheDayResponse => ({
  time_zone: "America/Los_Angeles",
  push_time: "07:00",
  today: "2026-12-23",
  enabled: true,
  show_engine: false,
  days,
  ...over,
});
