import { describe, expect, it } from "vitest";
import {
  albumContextBackfillRequestSchema,
  albumContextSchema,
  albumExternalIdSchema,
  albumWikipediaUpdateSchema,
  artistContextBackfillRequestSchema,
  artistImageChoiceUpdateSchema,
  artistWikipediaUpdateSchema,
  openDataJsonSchemas,
  openDataSettingsUpdateSchema,
} from "./openData.js";
import { artistAboutSchema } from "./artistAbout.js";

describe("open-data contracts (#1333)", () => {
  it("accepts image choices, including none and the default order", () => {
    for (const choice of ["discogs", "commons", "manual", "none", null])
      expect(artistImageChoiceUpdateSchema.parse({ choice })).toEqual({ choice });
    expect(artistImageChoiceUpdateSchema.safeParse({ choice: "bandcamp" }).success).toBe(false);
    expect(artistWikipediaUpdateSchema.safeParse({ hidden: true, x: 1 }).success).toBe(false);
    expect(openDataSettingsUpdateSchema.safeParse({ enabled: "yes" }).success).toBe(false);
    expect(artistContextBackfillRequestSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(artistContextBackfillRequestSchema.parse({ artist: " santana " })).toEqual({
      artist: "santana",
    });
  });
  it("keeps artist responses from before open data valid", () => {
    const legacy = {
      bio: null,
      bio_segments: [],
      bio_source: null,
      image_url: "/x.jpg",
      image_source: "commons",
      discogs_url: null,
      fetched_at: null,
    };
    expect(artistAboutSchema.parse(legacy).image_source).toBe("commons");
    expect(Object.keys(openDataJsonSchemas)).toContain("OpenDataSettings");
  });
});

describe("album open-data contracts (#1371)", () => {
  it("needs a library to refresh one album, and bounds the rest", () => {
    expect(albumContextBackfillRequestSchema.parse({})).toEqual({});
    expect(albumContextBackfillRequestSchema.parse({ friend_id: 6, release_id: " 1 " })).toEqual({
      friend_id: 6,
      release_id: "1",
    });
    expect(albumContextBackfillRequestSchema.safeParse({ release_id: "1" }).success).toBe(false);
    expect(albumContextBackfillRequestSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(albumContextBackfillRequestSchema.safeParse({ album: "1" }).success).toBe(false);
    expect(albumWikipediaUpdateSchema.safeParse({ hidden: true, x: 1 }).success).toBe(false);
  });
  it("accepts the match methods and an album never matched", () => {
    for (const match_method of ["discogs_master", "title", "wikidata"])
      expect(
        albumExternalIdSchema.safeParse({
          source: "wikidata",
          external_id: "Q1",
          url: null,
          match_method,
          confidence: 1,
          confident: true,
        }).success,
      ).toBe(true);
    expect(
      albumContextSchema.parse({
        release_id: "1",
        friend_id: 6,
        key: null,
        status: null,
        fetched_at: null,
        wikipedia: null,
        external_ids: [],
        bandcamp: [],
      }).key,
    ).toBeNull();
    expect(Object.keys(openDataJsonSchemas)).toContain("AlbumContext");
  });
});
