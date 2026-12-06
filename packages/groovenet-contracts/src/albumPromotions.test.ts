import { describe, expect, it } from "vitest";
import {
  albumPromotionDetailSchema,
  albumPromotionJsonSchemas,
  albumPromotionListQuerySchema,
  albumPromotionPromoteRequestSchema,
  albumPromotionPromoteResponseSchema,
} from "./albumPromotions.js";

const album = (release_id: string, ownership: "owned" | "wanted" | "passed" | null) => ({
  release_id,
  title: "Record",
  artist: "Artist",
  year: "1990",
  label: "Label",
  country: "UK",
  format: "LP",
  cover_url: null,
  ownership,
});

const promotion = {
  id: 1,
  friend_id: 2,
  master_id: 300,
  status: "pending",
  created_at: "2026-12-05T10:00:00.000Z",
  decided_at: null,
  wanted: album("10", "wanted"),
  owned: album("20", "owned"),
};

const track = (track_id: string, has_audio = false) => ({
  track_id,
  position: "A1",
  title: "Opening",
  has_audio,
});

describe("album promotion contracts", () => {
  it("defaults the list to pending and coerces ids", () => {
    expect(albumPromotionListQuerySchema.parse({ friend_id: "2" })).toEqual({
      friend_id: 2,
      status: "pending",
    });
    expect(albumPromotionListQuerySchema.safeParse({ status: "gone" }).success).toBe(false);
  });

  it("defaults a promote to the computed mapping", () => {
    expect(albumPromotionPromoteRequestSchema.parse(undefined)).toEqual({
      pairs: [],
      dry_run: false,
    });
    expect(
      albumPromotionPromoteRequestSchema.parse({ pairs: [{ from: "10-A1", to: null }] }),
    ).toEqual({ pairs: [{ from: "10-A1", to: null }], dry_run: false });
    expect(
      albumPromotionPromoteRequestSchema.safeParse({ pairs: [{ from: "", to: "x" }] }).success,
    ).toBe(false);
  });

  it("parses a detail and a promote response", () => {
    const mapping = {
      pairs: [
        { from: track("10-A1", true), to: track("20-A1"), method: "position", audio: "moves" },
      ],
      unmatched_wanted: [],
      unmatched_owned: [track("20-B9")],
    };
    expect(
      albumPromotionDetailSchema.parse({
        promotion,
        mapping,
        wanted_tracks: [track("10-A1", true)],
        owned_tracks: [track("20-A1"), track("20-B9")],
      }).mapping?.pairs[0].audio,
    ).toBe("moves");
    const response = albumPromotionPromoteResponseSchema.parse({
      promotion: { ...promotion, status: "promoted", wanted: album("10", null) },
      mapping: null,
      result: { wanted_album: "removed", pairs: 1, moved: { "tracks.audio": 1 } },
      already_promoted: true,
    });
    expect(response.result?.wanted_album).toBe("removed");
  });

  it("exports JSON schemas for OpenAPI", () => {
    expect(Object.keys(albumPromotionJsonSchemas)).toEqual([
      "AlbumPromotion",
      "AlbumPromotionList",
      "AlbumPromotionDetail",
      "AlbumPromotionPromoteRequest",
      "AlbumPromotionPromoteResponse",
      "AlbumPromotionKeepResponse",
    ]);
  });
});
