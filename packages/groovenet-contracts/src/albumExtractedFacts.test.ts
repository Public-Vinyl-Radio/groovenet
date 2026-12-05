import { describe, expect, it } from "vitest";
import {
  albumExtractedFactsJsonSchemas,
  albumFactsBackfillEstimateQuerySchema,
  albumFactsBackfillRequestSchema,
  extractedFactSchema,
  extractedFactUpdateSchema,
  localModelSettingsUpdateSchema,
} from "./albumExtractedFacts.js";

describe("album extracted facts contracts (#1334)", () => {
  it("takes an edit, a reset or a hide, and nothing else", () => {
    expect(extractedFactUpdateSchema.parse({ value: " Bay Area " })).toEqual({ value: "Bay Area" });
    expect(extractedFactUpdateSchema.parse({ value: null })).toEqual({ value: null });
    expect(extractedFactUpdateSchema.parse({ hidden: true })).toEqual({ hidden: true });
    expect(extractedFactUpdateSchema.safeParse({}).success).toBe(false);
    expect(extractedFactUpdateSchema.safeParse({ value: "" }).success).toBe(false);
    expect(extractedFactUpdateSchema.safeParse({ hidden: true, source: "x" }).success).toBe(false);
    expect(localModelSettingsUpdateSchema.safeParse({ enabled: "yes" }).success).toBe(false);
  });

  it("needs a library to extract one album, and bounds the rest", () => {
    expect(
      albumFactsBackfillRequestSchema.parse({ friend_id: 6, release_id: " 1 ", force: true }),
    ).toEqual({
      friend_id: 6,
      release_id: "1",
      force: true,
    });
    expect(albumFactsBackfillRequestSchema.safeParse({ release_id: "1" }).success).toBe(false);
    expect(albumFactsBackfillRequestSchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(
      albumFactsBackfillEstimateQuerySchema.parse({ friend_id: "6", limit: "3", force: "false" }),
    ).toEqual({ friend_id: 6, limit: 3, force: false });
    expect(albumFactsBackfillEstimateQuerySchema.safeParse({ release_id: "1" }).success).toBe(
      false,
    );
  });

  it("accepts each source and status, and publishes its JSON schemas", () => {
    for (const source of ["discogs_notes", "wikipedia_album", "wikipedia_artist"])
      for (const status of ["extracted", "edited", "hidden"])
        expect(
          extractedFactSchema.safeParse({
            id: 1,
            field: "region",
            value: "Lagos",
            extracted_value: "Lagos",
            source,
            source_name: null,
            source_url: null,
            passage: "Recorded in Lagos",
            status,
          }).success,
        ).toBe(true);
    expect(Object.keys(albumExtractedFactsJsonSchemas)).toContain("AlbumExtractedFacts");
  });
});
