import { z } from "zod";

// Album of the day (#1627, epic #1630): three vinyl picks a day per household
// profile, each from a different engine, and what happened after. This is the
// read path: `GET /api/albums/of-the-day`, `groovenet albums of-the-day`.

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: "date must be YYYY-MM-DD",
});

export const ALBUM_OF_THE_DAY_MAX_DAYS = 60;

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
  days: z.array(albumOfTheDayDaySchema),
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

export type AlbumOfTheDayQuery = z.infer<typeof albumOfTheDayQuerySchema>;
export type AlbumOfTheDayPick = z.infer<typeof albumOfTheDayPickSchema>;
export type AlbumOfTheDayDay = z.infer<typeof albumOfTheDayDaySchema>;
export type AlbumOfTheDayResponse = z.infer<typeof albumOfTheDayResponseSchema>;
export type AlbumOfTheDayStatsQuery = z.infer<typeof albumOfTheDayStatsQuerySchema>;
export type AlbumOfTheDayEngineStats = z.infer<typeof albumOfTheDayEngineStatsSchema>;
export type AlbumOfTheDayStatsResponse = z.infer<typeof albumOfTheDayStatsResponseSchema>;

export const albumOfTheDayJsonSchemas = {
  AlbumOfTheDayResponse: z.toJSONSchema(albumOfTheDayResponseSchema),
  AlbumOfTheDayStatsResponse: z.toJSONSchema(albumOfTheDayStatsResponseSchema),
};
