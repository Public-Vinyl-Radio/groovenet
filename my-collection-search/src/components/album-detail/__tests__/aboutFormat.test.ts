import { describe, expect, it } from "vitest";
import type { AlbumAbout, AlbumPressing } from "@groovenet/contracts";
import { aboutTeaser, hasAboutContent, pressingSummary, roleLabel } from "../aboutFormat";

const pressing: AlbumPressing = {
  release_year: 1998,
  original_year: 1974,
  is_reissue: true,
  signal: "master_year",
  master_id: 1,
  master_year: 1974,
  reissue_format: [],
};

const about: AlbumAbout = {
  release_id: "1",
  friend_id: 6,
  parsed: true,
  pressing: null,
  credits: [],
  companies: [],
  notes: null,
};

describe("pressingSummary", () => {
  it("words each case", () => {
    expect(pressingSummary(pressing)).toBe("1998 reissue of the 1974 original");
    expect(pressingSummary({ ...pressing, original_year: null, reissue_format: ["Repress"] })).toBe(
      "Repress · 1998",
    );
    expect(pressingSummary({ ...pressing, original_year: null, release_year: null })).toBe(
      "Reissue",
    );
    expect(
      pressingSummary({ ...pressing, is_reissue: false, original_year: 1974, release_year: null }),
    ).toBe("Original release 1974");
    expect(pressingSummary({ ...pressing, is_reissue: false, original_year: null })).toBeNull();
    expect(pressingSummary(null)).toBeNull();
  });
});

describe("hasAboutContent", () => {
  it("is false until parsed and when there is nothing to show", () => {
    expect(hasAboutContent(undefined)).toBe(false);
    expect(hasAboutContent({ ...about, parsed: false })).toBe(false);
    expect(hasAboutContent(about)).toBe(false);
  });
  it("is true for any one part", () => {
    expect(hasAboutContent({ ...about, pressing })).toBe(true);
    expect(hasAboutContent({ ...about, notes: { text: "n", segments: [] } })).toBe(true);
    expect(
      hasAboutContent({
        ...about,
        companies: [{ type: "Pressed By", group: "studio", companies: [] }],
      }),
    ).toBe(true);
  });
});

describe("roleLabel and aboutTeaser", () => {
  it("adds the detail in brackets", () => {
    expect(roleLabel({ role: "Guitar", detail: "Acoustic", tracks: null })).toBe(
      "Guitar (Acoustic)",
    );
    expect(roleLabel({ role: "Bass", detail: null, tracks: null })).toBe("Bass");
  });

  it("summarises the album for the track page", () => {
    const person = (id: number | null, name: string) => ({
      name,
      credited_as: name,
      discogs_artist_id: id,
      artist: null,
      roles: [],
    });
    expect(
      aboutTeaser({
        ...about,
        pressing,
        credits: [
          { class: "instrument", people: [person(1, "A"), person(null, "B")] },
          { class: "vocal", people: [person(1, "A")] },
        ],
        companies: [
          {
            type: "Recorded At",
            group: "studio",
            companies: [{ name: "Studio", discogs_id: null, catno: null }],
          },
        ],
        notes: { text: "n", segments: [] },
      }),
    ).toBe("1998 reissue of the 1974 original · 2 people credited · recorded at Studio · notes");
    expect(aboutTeaser({ ...about, credits: [{ class: "other", people: [person(2, "C")] }] })).toBe(
      "1 person credited",
    );
    expect(aboutTeaser({ ...about, notes: { text: "n", segments: [] } })).toBe("notes");
  });
});
