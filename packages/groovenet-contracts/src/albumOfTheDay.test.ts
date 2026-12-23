import { describe, expect, it } from "vitest";
import {
  albumOfTheDayJsonSchemas,
  albumOfTheDayOpenBodySchema,
  albumOfTheDayOpenResponseSchema,
  albumOfTheDayQuerySchema,
  albumOfTheDayResponseSchema,
  albumOfTheDayStatsQuerySchema,
  albumOfTheDayStatsResponseSchema,
} from "./albumOfTheDay.js";

describe("album of the day open contract (#1644)", () => {
  it("takes a date and a slot", () => {
    expect(albumOfTheDayOpenBodySchema.parse({ date: "2026-12-23", slot: 2 })).toEqual({
      date: "2026-12-23",
      slot: 2,
    });
    for (const bad of [
      { date: "2026-12-23" },
      { date: "x", slot: 1 },
      { date: "2026-12-23", slot: 0 },
    ]) {
      expect(albumOfTheDayOpenBodySchema.safeParse(bad).success).toBe(false);
    }
    expect(albumOfTheDayOpenResponseSchema.parse({ opened_at: "2026-12-23T15:00:00Z" })).toEqual({
      opened_at: "2026-12-23T15:00:00Z",
    });
  });
});

describe("album of the day contracts (#1627)", () => {
  it("takes an optional date and day count", () => {
    expect(albumOfTheDayQuerySchema.parse({})).toEqual({});
    expect(albumOfTheDayQuerySchema.parse({ date: "2026-12-22", days: "3" })).toEqual({
      date: "2026-12-22",
      days: 3,
    });
  });

  it("refuses a bad date or day count", () => {
    for (const bad of [{ date: "22/12/2026" }, { days: "0" }, { days: "61" }, { days: "1.5" }]) {
      expect(albumOfTheDayQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it("parses a day with its picks", () => {
    const day = {
      date: "2026-12-22",
      window_start: "2026-12-22T03:00:00.000Z",
      window_end: "2026-12-23T03:00:00.000Z",
      notified_at: null,
      evaluated_at: null,
      vinyl_spins: null,
      fingerprinted_spins: null,
      vinyl_day: null,
      hits: 0,
      picks: [
        {
          slot: 1,
          engine: "random",
          engine_label: "Random",
          album_id: 1,
          release_id: "123",
          friend_id: 6,
          title: "Hex",
          artist: "Bark Psychosis",
          sides: ["C", "D"],
          side_level: true,
          reason: "A random pull from the shelf",
          fallback: null,
          hit_at: null,
          library_identifier: "#0142",
          cover_url: null,
          opened_at: null,
        },
      ],
    };
    const response = {
      time_zone: "UTC",
      push_time: "07:00",
      today: "2026-12-22",
      enabled: true,
      show_engine: false,
      days: [day],
    };
    expect(albumOfTheDayResponseSchema.parse(response).days).toHaveLength(1);
    expect(albumOfTheDayJsonSchemas.AlbumOfTheDayResponse).toHaveProperty("properties");
  });
});

describe("album of the day stats contract (#1628)", () => {
  it("takes days or a since date", () => {
    expect(albumOfTheDayStatsQuerySchema.parse({})).toEqual({});
    expect(albumOfTheDayStatsQuerySchema.parse({ days: "30" })).toEqual({ days: 30 });
    expect(albumOfTheDayStatsQuerySchema.parse({ since: "2026-12-01" })).toEqual({
      since: "2026-12-01",
    });
    for (const bad of [{ days: "0" }, { days: "731" }, { since: "12/01" }]) {
      expect(albumOfTheDayStatsQuerySchema.safeParse(bad).success).toBe(false);
    }
  });

  it("parses a response and publishes its JSON schema", () => {
    const response = {
      time_zone: "UTC",
      from: "2026-09-24",
      to: "2026-12-22",
      min_picks: 30,
      engines: [
        {
          engine: "ollama",
          engine_label: "Ollama",
          picks: 4,
          fallbacks: 1,
          scored: 3,
          hits: 1,
          rate: 1 / 3,
          enough_data: false,
          baseline_rate: null,
          by_slot: [{ slot: 1, scored: 3, hits: 1, rate: 1 / 3 }],
        },
      ],
      verdict: { status: "not_enough_data", leader: null, message: "Not enough data yet" },
      vinyl_days: {
        first_pick_date: null,
        before: null,
        after: null,
        enough_data: false,
        message: "No picks yet",
      },
    };
    expect(albumOfTheDayStatsResponseSchema.parse(response).engines).toHaveLength(1);
    expect(albumOfTheDayJsonSchemas.AlbumOfTheDayStatsResponse).toHaveProperty("properties");
  });
});
