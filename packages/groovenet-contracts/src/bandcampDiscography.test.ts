import { describe, expect, it } from "vitest";
import {
  bandcampDiscographyJsonSchemas,
  bandcampDiscographyQuerySchema,
  bandcampDiscographyResponseSchema,
} from "./bandcampDiscography.js";

describe("Bandcamp discography contracts (#1430)", () => {
  it("parses the query flags and trims the topic", () => {
    expect(bandcampDiscographyQuerySchema.parse({})).toEqual({});
    expect(bandcampDiscographyQuerySchema.parse({ refresh: "1", topic: " Afrobeat " })).toEqual({
      refresh: true,
      topic: "Afrobeat",
    });
    expect(bandcampDiscographyQuerySchema.parse({ refresh: "false" }).refresh).toBe(false);
    expect(bandcampDiscographyQuerySchema.safeParse({ refresh: "maybe" }).success).toBe(false);
    expect(bandcampDiscographyQuerySchema.safeParse({ topic: " " }).success).toBe(false);
  });

  it("accepts a response with each release's library and Discogs match", () => {
    const response = {
      state: "ok",
      message: null,
      artist: { slug: "orchestre", discogs_id: 42, name: "Orchestre" },
      bandcamp_url: "https://o.bandcamp.com/",
      releases: [
        {
          title: "Soleil Levant",
          url: "https://o.bandcamp.com/album/soleil-levant",
          kind: "album",
          cover_url: null,
          year: 2021,
          artist: null,
          library: { status: "owned", release_id: "1" },
          discogs: { kind: "master", id: 7, master_id: 7, title: "Soleil Levant", year: 2021 },
          bandcamp_only: false,
        },
      ],
      discogs_checked: true,
      checked_at: "2026-12-10T10:00:00.000Z",
      cached: true,
      stale: false,
    };
    expect(bandcampDiscographyResponseSchema.parse(response)).toEqual(response);
    expect(
      bandcampDiscographyResponseSchema.safeParse({ ...response, state: "weird" }).success,
    ).toBe(false);
    expect(bandcampDiscographyJsonSchemas.BandcampDiscographyResponse).toMatchObject({
      type: "object",
    });
  });
});
