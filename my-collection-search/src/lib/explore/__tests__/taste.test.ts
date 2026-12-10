import { describe, expect, it } from "vitest";
import {
  DEFAULT_TASTE_WEIGHTS,
  albumSignal,
  buildTaste,
  favouriteStyles,
  inTopicStyles,
  isLinkingRole,
  styleFit,
  type TasteAlbum,
} from "../taste";

export function album(overrides: Partial<TasteAlbum> = {}): TasteAlbum {
  return {
    release_id: "1",
    ownership: "owned",
    in_genre: true,
    album_rating: null,
    track_rating: null,
    plays: 0,
    promoted: false,
    master_id: null,
    artists: [{ id: 10, name: "Ebo Taylor" }],
    labels: ["Essiebons"],
    year: 1977,
    country: "Ghana",
    styles: ["Afrobeat", "Highlife"],
    credits: [],
    ...overrides,
  };
}

describe("albumSignal", () => {
  it("adds ownership, ratings, plays and a promotion", () => {
    const { value, parts } = albumSignal(
      album({ album_rating: 5, track_rating: 4, plays: 3, promoted: true }),
    );
    expect(parts).toEqual({
      ownership: 1,
      rating: 1,
      track_rating: 0.25,
      plays: 0.5,
      promoted: 0.5,
    });
    expect(value).toBe(3.25);
  });

  it("counts wanted lower, passed and low ratings against, and caps plays", () => {
    expect(albumSignal(album({ ownership: "wanted" })).value).toBe(0.5);
    expect(albumSignal(album({ ownership: "passed" })).value).toBe(-1);
    expect(albumSignal(album({ album_rating: 1 })).parts.rating).toBe(-1);
    expect(albumSignal(album({ plays: 10_000 })).parts.plays).toBe(DEFAULT_TASTE_WEIGHTS.plays_cap);
    expect(albumSignal(album({ plays: -2 })).parts.plays).toBe(0);
  });
});

describe("isLinkingRole", () => {
  it("keeps players, singers, producers and arrangers; skips mastering and design", () => {
    expect(isLinkingRole("instrument", "Drums")).toBe(true);
    expect(isLinkingRole("vocal", "Vocals")).toBe(true);
    expect(isLinkingRole("production", "Producer")).toBe(true);
    expect(isLinkingRole("production", "Arranged By")).toBe(true);
    expect(isLinkingRole("production", "Executive-Producer")).toBe(false);
    expect(isLinkingRole("production", "Mastered By")).toBe(false);
    expect(isLinkingRole("other", "Design")).toBe(false);
  });
});

describe("buildTaste", () => {
  it("sums album signals per artist, label and credited person within the genre", () => {
    const taste = buildTaste([
      album({
        release_id: "1",
        album_rating: 5,
        credits: [{ id: 50, name: "Tony Allen", role: "Drums" }],
      }),
      album({
        release_id: "2",
        credits: [
          { id: 50, name: "Tony Allen", role: "Drums" },
          { id: 50, name: "Tony Allen", role: "Percussion" },
          { id: 10, name: "Ebo Taylor", role: "Guitar" },
        ],
      }),
      album({
        release_id: "3",
        artists: [{ id: 11, name: "Pat Thomas" }],
        labels: ["Essiebons", "Agoro"],
      }),
      album({
        release_id: "4",
        ownership: "passed",
        artists: [{ id: 12, name: "Skip" }],
        labels: [],
      }),
    ]);
    expect(taste.favourites).toBe(3);
    expect(taste.artists.map((a) => [a.name, a.value, a.records, a.owned, a.rated5])).toEqual([
      ["Ebo Taylor", 3, 2, 2, 1],
      ["Pat Thomas", 1, 1, 1, 0],
    ]);
    // A label known by name only; Agoro once, Essiebons three times.
    expect(taste.labels.map((l) => [l.name, l.id, l.value])).toEqual([
      ["Essiebons", null, 4],
      ["Agoro", null, 1],
    ]);
    // Counted once per album; the album's own artist is never a "person".
    expect(taste.people).toEqual([
      expect.objectContaining({
        id: 50,
        name: "Tony Allen",
        records: 2,
        role: "Drums",
        scope: "genre",
      }),
    ]);
    expect(taste.max_affinity).toBe(4);
    expect(taste.styles).toEqual([
      { style: "Afrobeat", share: 1 },
      { style: "Highlife", share: 1 },
    ]);
    expect(taste.scenes).toEqual([{ country: "Ghana", decade: 1970, value: 4, records: 3 }]);
  });

  it("fills artists and labels from the whole library at half weight when the genre has too few", () => {
    const taste = buildTaste(
      [
        album(),
        album({
          release_id: "9",
          in_genre: false,
          artists: [{ id: 20, name: "Fela Kuti" }],
          labels: ["EMI"],
        }),
        album({ release_id: "8", in_genre: false, artists: [{ id: 10, name: "Ebo Taylor" }] }),
      ],
      { fillTo: { artists: 3, labels: 2 } },
    );
    expect(taste.artists.map((a) => [a.name, a.value, a.scope])).toEqual([
      ["Ebo Taylor", 1, "genre"],
      ["Fela Kuti", 0.5, "library"],
    ]);
    expect(taste.labels.map((l) => [l.name, l.scope])).toEqual([
      ["Essiebons", "genre"],
      ["EMI", "library"],
    ]);
    // Library-wide albums never shape the genre's styles or scenes.
    expect(taste.favourites).toBe(1);
    expect(taste.scenes).toEqual([]);
  });

  it("takes no fill when the genre already has enough", () => {
    const taste = buildTaste(
      [
        album(),
        album({ release_id: "9", in_genre: false, artists: [{ id: 20, name: "Fela Kuti" }] }),
      ],
      { fillTo: { artists: 1, labels: 1 } },
    );
    expect(taste.artists.map((a) => a.name)).toEqual(["Ebo Taylor"]);
  });

  it("has no favourites when nothing in the genre is liked", () => {
    const taste = buildTaste([
      album({ ownership: "passed" }),
      album({ year: null, country: null }),
    ]);
    expect(taste.favourites).toBe(1);
    expect(buildTaste([album({ ownership: "passed" })]).favourites).toBe(0);
    expect(buildTaste([]).max_affinity).toBe(0);
  });
});

describe("buildTaste ties", () => {
  it("picks a person's role and orders scenes deterministically", () => {
    const taste = buildTaste([
      album({ release_id: "1", credits: [{ id: 5, name: "P", role: "Piano" }] }),
      album({ release_id: "2", credits: [{ id: 5, name: "P", role: "Organ" }] }),
      album({ release_id: "3", country: "Nigeria" }),
      album({ release_id: "4", country: "Nigeria" }),
    ]);
    expect(taste.people[0].role).toBe("Organ");
    expect(buildTaste([album({ ownership: "wanted" })]).artists[0]).toMatchObject({
      wanted: 1,
      owned: 0,
    });
    expect(taste.scenes.map((c) => c.country)).toEqual(["Ghana", "Nigeria"]);
  });
});

describe("style fit", () => {
  it("is the share of a pick's styles among the favourites", () => {
    const taste = {
      styles: [
        { style: "Afrobeat", share: 0.8 },
        { style: "Funk", share: 0.2 },
      ],
    };
    expect(favouriteStyles(taste, 1)).toEqual(["Afrobeat"]);
    expect(styleFit(["afrobeat", "Jazz-Funk"], favouriteStyles(taste))).toBe(0.5);
    expect(styleFit(null, ["Afrobeat"])).toBeNull();
    expect(styleFit([], ["Afrobeat"])).toBeNull();
  });

  it("keeps a pick in the topic's styles, and an unknown one", () => {
    expect(inTopicStyles(["Afrobeat"], ["afrobeat"])).toBe(true);
    expect(inTopicStyles(["Disco"], ["Afrobeat"])).toBe(false);
    expect(inTopicStyles(null, ["Afrobeat"])).toBe(true);
    expect(inTopicStyles(["Disco"], [])).toBe(true);
  });
});
