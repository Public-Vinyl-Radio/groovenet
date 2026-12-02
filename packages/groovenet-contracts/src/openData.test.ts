import { describe, expect, it } from "vitest";
import {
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
