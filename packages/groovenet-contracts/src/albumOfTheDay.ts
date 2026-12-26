import { z } from "zod";

// Album of the day (#1627, epic #1630): three vinyl picks a day per household
// profile, each from a different engine, and what happened after. This is the
// read path: `GET /api/albums/of-the-day`, `groovenet albums of-the-day`.

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: "date must be YYYY-MM-DD",
});

export const ALBUM_OF_THE_DAY_MAX_DAYS = 60;

/** What every client says when a profile resolves to no library (#1695). */
export const ALBUM_OF_THE_DAY_NO_LIBRARY_NOTICE =
  "Album of the day needs a library: connect Discogs for this profile, or ask the owner to connect theirs.";

export const albumOfTheDayQuerySchema = z.object({
  date: dateSchema.optional().meta({
    description: "The last local date to return. Omitted: today, in the install's time zone",
  }),
  days: z.coerce.number().int().min(1).max(ALBUM_OF_THE_DAY_MAX_DAYS).optional().meta({
    description: "How many days back from `date`, newest first. Omitted: 7",
  }),
});

export const albumOfTheDayPickSchema = z.object({
  slot: z.number().int().meta({ description: "1 is the headline; the headline engine rotates" }),
  engine: z.string(),
  engine_label: z.string(),
  album_id: z.number().int(),
  release_id: z.string(),
  friend_id: z.number().int(),
  title: z.string(),
  artist: z.string(),
  sides: z.array(z.string()).meta({
    description: "The free sides offered while others cool down (C, D). Empty: the whole record",
  }),
  side_level: z.boolean().meta({
    description:
      "Tracked by side; false when its positions aren't side letters (album-level cooldown)",
  }),
  reason: z.string(),
  fallback: z.string().nullable().meta({
    description:
      "Why the Ollama engine fell back to a rule-based pick (unavailable, invalid, error); null otherwise",
  }),
  hit_at: z.string().nullable().meta({
    description:
      "The first fingerprinted vinyl spin of this album between the push and the end of the listening day",
  }),
  library_identifier: z.string().nullable().meta({
    description: "The album's physical identifier (#1644), read live; null when none is set",
  }),
  cover_url: z.string().nullable().meta({
    description:
      "The album's displayed cover (#1644): a local path or an absolute URL; null if none",
  }),
  opened_at: z.string().nullable().meta({
    description:
      "When the pick's card was first opened on iOS or the web (#1644). Not the hit: that stays spin-based",
  }),
});

export const albumOfTheDayDaySchema = z.object({
  date: z.string(),
  window_start: z.string(),
  window_end: z.string(),
  notified_at: z.string().nullable(),
  evaluated_at: z.string().nullable(),
  vinyl_spins: z.number().int().nullable().meta({
    description: "Vinyl spins in the listening day, picked or not; null until evaluated",
  }),
  fingerprinted_spins: z.number().int().nullable(),
  vinyl_day: z.boolean().nullable(),
  hits: z.number().int(),
  picks: z.array(albumOfTheDayPickSchema),
});

export const albumOfTheDayResponseSchema = z.object({
  time_zone: z.string(),
  push_time: z.string().meta({
    description: "When today's picks arrive, HH:MM in `time_zone` (ALBUM_OF_THE_DAY_TIME)",
  }),
  today: z.string().meta({ description: "The current local date, YYYY-MM-DD, in `time_zone`" }),
  enabled: z.boolean().meta({
    description:
      "Whether the profile's `album_of_the_day` banner category is on. Off: no picks are made",
  }),
  show_engine: z.boolean().meta({
    description: "Whether to show each pick's engine label (ALBUM_OF_THE_DAY_SHOW_ENGINE)",
  }),
  has_library: z.boolean().optional().meta({
    description:
      "Whether the profile resolves to a library to pick from: its own Discogs library, else the owner's (#1695). False: no picks are made until one is connected. Absent from older servers, which means true",
  }),
  days: z.array(albumOfTheDayDaySchema),
});

// Opening a pick's card (#1644): `POST /api/albums/of-the-day/open`.

export const albumOfTheDayOpenBodySchema = z.object({
  date: dateSchema,
  slot: z.number().int().min(1).max(10),
});

export const albumOfTheDayOpenResponseSchema = z.object({
  opened_at: z
    .string()
    .meta({ description: "When the card was first opened; later opens keep it" }),
});

// Per-engine stats (#1628): `GET /api/albums/of-the-day/stats`.

export const ALBUM_OF_THE_DAY_MAX_STATS_DAYS = 730;

export const albumOfTheDayStatsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(ALBUM_OF_THE_DAY_MAX_STATS_DAYS).optional().meta({
    description: "How many local days back, today included. Omitted: 90. Not with `since`",
  }),
  since: dateSchema.optional().meta({
    description: "The first local date to count (YYYY-MM-DD). Not with `days`",
  }),
});

const rateSchema = z.object({
  scored: z.number().int().meta({
    description:
      "Picks from days whose listening window has closed, minus Ollama fallbacks: the sample size",
  }),
  hits: z.number().int(),
  rate: z.number().nullable().meta({ description: "hits / scored, 0 to 1; null with no sample" }),
});

export const albumOfTheDayEngineStatsSchema = rateSchema.extend({
  engine: z.string(),
  engine_label: z.string(),
  picks: z.number().int().meta({ description: "Picks shown in the window, scored or not" }),
  fallbacks: z.number().int().meta({
    description: "Picks where the engine fell back to a rule-based choice (Ollama only)",
  }),
  enough_data: z.boolean(),
  baseline_rate: z.number().nullable().meta({ description: "The random engine's hit rate" }),
  by_slot: z.array(rateSchema.extend({ slot: z.number().int() })),
});

const vinylPeriodSchema = z.object({
  from: z.string(),
  to: z.string(),
  days: z.number().int(),
  vinyl_days: z.number().int(),
  rate: z.number().nullable(),
});

export const albumOfTheDayStatsResponseSchema = z.object({
  time_zone: z.string(),
  from: z.string().meta({ description: "First local date counted" }),
  to: z.string().meta({ description: "Last local date counted (today)" }),
  min_picks: z
    .number()
    .int()
    .meta({ description: "Scored picks an engine needs before it is compared" }),
  engines: z.array(albumOfTheDayEngineStatsSchema),
  verdict: z.object({
    status: z.enum(["no_picks", "not_enough_data", "ready"]),
    leader: z.string().nullable(),
    message: z.string(),
  }),
  vinyl_days: z.object({
    first_pick_date: z.string().nullable(),
    before: vinylPeriodSchema.nullable(),
    after: vinylPeriodSchema.nullable(),
    enough_data: z.boolean(),
    message: z.string(),
  }),
});

export type AlbumOfTheDayOpenBody = z.infer<typeof albumOfTheDayOpenBodySchema>;
export type AlbumOfTheDayOpenResponse = z.infer<typeof albumOfTheDayOpenResponseSchema>;
export type AlbumOfTheDayQuery = z.infer<typeof albumOfTheDayQuerySchema>;
export type AlbumOfTheDayPick = z.infer<typeof albumOfTheDayPickSchema>;
export type AlbumOfTheDayDay = z.infer<typeof albumOfTheDayDaySchema>;
export type AlbumOfTheDayResponse = z.infer<typeof albumOfTheDayResponseSchema>;
export type AlbumOfTheDayStatsQuery = z.infer<typeof albumOfTheDayStatsQuerySchema>;
export type AlbumOfTheDayEngineStats = z.infer<typeof albumOfTheDayEngineStatsSchema>;
export type AlbumOfTheDayStatsResponse = z.infer<typeof albumOfTheDayStatsResponseSchema>;

export const albumOfTheDayJsonSchemas = {
  AlbumOfTheDayResponse: z.toJSONSchema(albumOfTheDayResponseSchema),
  AlbumOfTheDayOpenResponse: z.toJSONSchema(albumOfTheDayOpenResponseSchema),
  AlbumOfTheDayStatsResponse: z.toJSONSchema(albumOfTheDayStatsResponseSchema),
};
