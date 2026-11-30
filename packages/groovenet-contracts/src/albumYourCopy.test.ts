import { describe, expect, it } from "vitest";
import {
  albumYourCopyJsonSchemas,
  albumYourCopyQuerySchema,
  albumYourCopySchema,
} from "./albumYourCopy.js";

const sample = {
  release_id: "1",
  friend_id: 6,
  spin_count: 2,
  events: [
    { kind: "acquired", at: "2026-01-01T00:00:00.000Z", purchase_price: "19.00", condition: null },
    { kind: "first_spin", at: "2026-02-01T00:00:00.000Z" },
    { kind: "latest_spin", at: "2026-03-01T00:00:00.000Z", count: 2 },
    {
      kind: "care",
      at: "2026-04-01T00:00:00.000Z",
      copy_id: 1,
      copy_label: null,
      action_type: "cleaned",
      count: 1,
      first_at: "2026-04-01T00:00:00.000Z",
      sleeve_type: null,
    },
  ],
  copies: [],
  playlists: [
    {
      id: 3,
      name: "Dub",
      owner_name: null,
      visibility: "household",
      track_count: 1,
      play_count: 0,
    },
  ],
};

describe("albumYourCopySchema", () => {
  it("accepts every event kind", () => {
    expect(albumYourCopySchema.parse(sample)).toEqual(sample);
  });

  it("rejects an unknown event kind and a zero-count latest spin", () => {
    expect(
      albumYourCopySchema.safeParse({ ...sample, events: [{ kind: "sold", at: "x" }] }).success,
    ).toBe(false);
    expect(
      albumYourCopySchema.safeParse({
        ...sample,
        events: [{ kind: "latest_spin", at: "x", count: 0 }],
      }).success,
    ).toBe(false);
  });

  it("needs a positive friend_id, and publishes a JSON schema", () => {
    expect(albumYourCopyQuerySchema.parse({ friend_id: "6" })).toEqual({ friend_id: 6 });
    expect(albumYourCopyQuerySchema.safeParse({ friend_id: "0" }).success).toBe(false);
    expect(albumYourCopyJsonSchemas.AlbumYourCopy.type).toBe("object");
  });
});
