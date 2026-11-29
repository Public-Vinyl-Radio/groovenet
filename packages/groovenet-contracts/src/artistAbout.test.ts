import { describe, expect, it } from "vitest";
import {
  artistAboutSchema,
  artistAboutBackfillRequestSchema,
  artistAboutBackfillRunSchema,
  artistBioUpdateSchema,
  artistAboutJsonSchemas,
} from "./artistAbout.js";
describe("artist profiles", () => {
  it("validates independently attributed empty or manual fields", () => {
    expect(
      artistAboutSchema.parse({
        bio: null,
        bio_segments: [],
        bio_source: "manual",
        image_url: null,
        image_source: null,
        discogs_url: null,
        fetched_at: null,
      }).bio_source,
    ).toBe("manual");
    expect(artistBioUpdateSchema.parse({ bio: "  " })).toEqual({ bio: "" });
    expect(artistBioUpdateSchema.safeParse({ bio: "x".repeat(20001) }).success).toBe(false);
    expect(artistBioUpdateSchema.safeParse({ bio: "ok", extra: true }).success).toBe(false);
  });
  it("validates scoped bounded requests and run counters", () => {
    expect(artistAboutBackfillRequestSchema.parse({})).toEqual({});
    expect(artistAboutBackfillRequestSchema.parse({ friend_id: 6, limit: 10 })).toEqual({
      friend_id: 6,
      limit: 10,
    });
    for (const bad of [{ limit: 0 }, { limit: 10001 }, { friend_id: -1 }, { force: true }])
      expect(artistAboutBackfillRequestSchema.safeParse(bad).success).toBe(false);
    expect(
      artistAboutBackfillRunSchema.safeParse({
        run_id: "r",
        total: 0,
        fetched: 0,
        failed: 0,
        with_bio: 0,
        with_image: 0,
        errors: [],
        complete: true,
      }).success,
    ).toBe(true);
    expect(Object.keys(artistAboutJsonSchemas)).toHaveLength(4);
  });
});
