import { describe, expect, it } from "vitest";
import {
  albumOfTheDayJsonSchemas,
  albumOfTheDayQuerySchema,
  albumOfTheDayResponseSchema,
} from "./albumOfTheDay.js";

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
          hit_at: null,
        },
      ],
    };
    expect(albumOfTheDayResponseSchema.parse({ time_zone: "UTC", days: [day] }).days).toHaveLength(
      1,
    );
    expect(albumOfTheDayJsonSchemas.AlbumOfTheDayResponse).toHaveProperty("properties");
  });
});
