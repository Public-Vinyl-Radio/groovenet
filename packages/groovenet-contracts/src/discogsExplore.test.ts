import { describe, expect, it } from "vitest";
import {
  discogsDiscographyResponseSchema,
  discogsExploreJsonSchemas,
  discogsExploreQuerySchema,
  discogsExploreRefParamsSchema,
  discogsLabelResponseSchema,
  discogsMasterParamsSchema,
  discogsMasterQuerySchema,
  discogsMasterResponseSchema,
  discogsSearchQuerySchema,
  discogsSearchResponseSchema,
} from "./discogsExplore.js";

const library = { status: "wanted", release_id: "12", friend_id: 1 } as const;
const community = { have: 10, want: null };
const source = {
  fetched_at: "2026-12-08T00:00:00.000Z",
  cached: true,
  pages_fetched: 1,
  total_items: 3,
  truncated: false,
};

describe("Discogs exploration contracts (#1418)", () => {
  it("parses the shared query flags", () => {
    expect(
      discogsExploreQuerySchema.parse({
        include_owned: "false",
        formats: "all",
        refresh: "1",
        max_pages: "3",
      }),
    ).toEqual({ include_owned: false, formats: "all", refresh: true, max_pages: 3 });
    expect(discogsExploreQuerySchema.parse({})).toEqual({});
    expect(discogsExploreQuerySchema.safeParse({ include_owned: "yes" }).success).toBe(false);
    expect(discogsExploreQuerySchema.safeParse({ max_pages: "21" }).success).toBe(false);
    expect(discogsExploreQuerySchema.safeParse({ formats: "singles" }).success).toBe(false);
  });

  it("needs a style or genre to search, and an ordered year range", () => {
    expect(discogsSearchQuerySchema.parse({ style: " Afrobeat ", year_from: "1970" })).toEqual({
      style: "Afrobeat",
      year_from: 1970,
    });
    expect(
      discogsSearchQuerySchema.safeParse({ country: "Nigeria" }).error?.issues[0].message,
    ).toBe("style or genre is required");
    expect(
      discogsSearchQuerySchema.safeParse({ genre: "Jazz", year_from: "1980", year_to: "1970" })
        .success,
    ).toBe(false);
    expect(discogsSearchQuerySchema.safeParse({ genre: "Jazz", sort: "price" }).success).toBe(
      false,
    );
  });

  it("takes an artist or label ref, a numeric master id and the master flags", () => {
    expect(discogsExploreRefParamsSchema.parse({ id: " fela-kuti " })).toEqual({ id: "fela-kuti" });
    expect(discogsMasterParamsSchema.safeParse({ id: "12a" }).success).toBe(false);
    expect(discogsMasterQuerySchema.parse({ include_versions: "true", refresh: "0" })).toEqual({
      include_versions: true,
      refresh: false,
    });
  });

  it("accepts each response shape", () => {
    const hidden = { formats: 1, owned: 0 };
    expect(
      discogsDiscographyResponseSchema.parse({
        artist: { id: 1, name: "A", urls: [], library: { owned: 1, wanted: 0, passed: 0 } },
        formats: "albums",
        items: [
          {
            kind: "master",
            id: 5,
            master_id: 5,
            release_id: 6,
            title: "T",
            artist: "A",
            year: 1970,
            format: null,
            label: null,
            thumb: null,
            community,
            library,
            dismissed: true,
          },
        ],
        hidden,
        source,
      }).items[0].dismissed,
    ).toBe(true);
    expect(
      discogsLabelResponseSchema.parse({
        label: { id: 1, name: null },
        formats: "all",
        items: [
          {
            kind: "release",
            id: 9,
            master_id: null,
            title: "T",
            artist: "A",
            year: null,
            format: '12"',
            catno: "X1",
            thumb: null,
            community,
            releases: [{ release_id: 9, title: "T", year: null, format: '12"', catno: "X1" }],
            library: { status: null, release_id: null, friend_id: null },
          },
        ],
        hidden,
        source,
      }).items,
    ).toHaveLength(1);
    expect(
      discogsSearchResponseSchema.parse({
        query: {
          style: "Dub",
          genre: null,
          year_from: null,
          year_to: null,
          country: null,
          sort: "want",
        },
        formats: "albums",
        items: [],
        hidden: { ...hidden, years: 2 },
        source,
      }).hidden.years,
    ).toBe(2);
    expect(
      discogsMasterResponseSchema.parse({
        master_id: 1,
        title: "T",
        artist: "A",
        artists: [{ id: 2, name: "A", library: null }],
        year: null,
        styles: [],
        genres: [],
        tracklist: [{ position: "1", title: "x", duration: null, type: "track" }],
        main_release_id: null,
        thumb: null,
        num_for_sale: null,
        lowest_price: null,
        community: { ...community, seen_at: null },
        library,
        versions: null,
        source: { fetched_at: "x", cached: false },
      }).master_id,
    ).toBe(1);
  });

  it("publishes a JSON schema per response", () => {
    expect(Object.keys(discogsExploreJsonSchemas)).toEqual([
      "DiscogsDiscographyResponse",
      "DiscogsLabelResponse",
      "DiscogsSearchResponse",
      "DiscogsMasterResponse",
    ]);
  });
});
