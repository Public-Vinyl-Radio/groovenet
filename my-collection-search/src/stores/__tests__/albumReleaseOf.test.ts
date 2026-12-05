import { describe, expect, it } from "vitest";
import { albumReleaseOf } from "../enrichmentStore";

describe("albumReleaseOf", () => {
  const item = (trackId: string, releaseId?: string | null, friendId = 1) => ({
    trackId,
    friendId,
    releaseId,
  });

  it("names the release when the queue is one album", () => {
    expect(albumReleaseOf([item("a", "100"), item("b", "100")])).toBe("100");
  });

  it("is null for one track, mixed albums, mixed libraries or unknown releases", () => {
    expect(albumReleaseOf([item("a", "100")])).toBeNull();
    expect(albumReleaseOf([item("a", "100"), item("b", "200")])).toBeNull();
    expect(albumReleaseOf([item("a", "100"), item("b", "100", 2)])).toBeNull();
    expect(albumReleaseOf([item("a"), item("b")])).toBeNull();
  });
});
