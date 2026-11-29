import { describe, it, expect } from "vitest";
import santana from "./fixtures/artist_30724.json";
import persuader from "./fixtures/artist_1.json";
import empty from "./fixtures/artist_empty.json";
import partial from "./fixtures/artist_partial.json";
import { parseArtistProfile, isArtistPlaceholder } from "../artistProfile";

describe("Discogs artist profiles", () => {
  it("parses recorded artist and group payloads", () => {
    for (const raw of [santana, persuader]) {
      const result = parseArtistProfile(raw);
      expect(result.bio).toBeTruthy();
      expect(result.bio).not.toMatch(/\[(?:a|l)\d+\]/);
      expect(result.image).toBe(raw.images.find((i) => i.type === "primary")?.uri);
    }
    expect(santana.members.length).toBeGreaterThan(0);
  });
  it("uses the first valid secondary when the primary is partial", () => {
    expect(parseArtistProfile(partial)).toMatchObject({
      image: "https://i.discogs.com/secondary.jpg",
      bio: "Group with Member on label 456. Site",
    });
    expect(
      parseArtistProfile({
        ...partial,
        images: [null, { type: "primary", uri: "http://localhost/private" }] as never,
      }).image,
    ).toBeNull();
  });
  it("handles missing, empty and partial profile/image fields independently", () => {
    expect(parseArtistProfile(empty)).toEqual({ bio: null, segments: [], image: null });
    expect(parseArtistProfile({})).toEqual({ bio: null, segments: [], image: null });
    expect(parseArtistProfile({ profile: " ", images: null as never }).bio).toBeNull();
    expect(parseArtistProfile({ profile: "Only bio", images: [] }).bio).toBe("Only bio");
    expect(
      parseArtistProfile({ images: [{ type: "primary", uri: "https://i.discogs.com/a.jpg" }] }),
    ).toMatchObject({ bio: null, image: "https://i.discogs.com/a.jpg" });
    expect(
      parseArtistProfile({ profile: "In [a123]", groups: [{ id: 123, name: "Group" }] }).bio,
    ).toBe("In Group");
  });
  it.each(["Various", " various ", "UNKNOWN ARTIST"])(
    "excludes %s by rule, even without the flag",
    (name) => expect(isArtistPlaceholder({ name })).toBe(true),
  );
  it("does not confuse an ordinary missing id with a placeholder", () => {
    expect(isArtistPlaceholder({ name: "New artist" })).toBe(false);
    expect(isArtistPlaceholder({ name: "Other", is_placeholder: true })).toBe(true);
  });
});
