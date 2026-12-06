import { describe, expect, it } from "vitest";
import {
  baseTitle,
  InvalidPairOverrideError,
  mapTracks,
  mapTracksWithAudio,
  normalisePosition,
  normaliseTitle,
  type MappingTrack,
} from "../trackMapping";

const t = (track_id: string, position: string | null, title: string): MappingTrack => ({
  track_id,
  position,
  title,
});

const summary = (mapping: ReturnType<typeof mapTracks>) => ({
  pairs: mapping.pairs.map((p) => `${p.from.track_id}>${p.to.track_id}:${p.method}`),
  unmatched_wanted: mapping.unmatched_wanted.map((x) => x.track_id),
  unmatched_owned: mapping.unmatched_owned.map((x) => x.track_id),
});

const wanted = [
  t("1-A1", "A1", "Opening"),
  t("1-A2", "A2", "Second Song"),
  t("1-B1", "B1", "Third & Last"),
];

describe("normalisers", () => {
  it("folds positions", () => {
    expect(normalisePosition("a01")).toBe("A1");
    expect(normalisePosition(" 1. ")).toBe("1");
    expect(normalisePosition("B10")).toBe("B10");
    expect(normalisePosition("")).toBeNull();
    expect(normalisePosition(null)).toBeNull();
    expect(normalisePosition(" . ")).toBeNull();
  });

  it("folds titles", () => {
    expect(normaliseTitle("Café  Déjà-Vu!")).toBe("cafe deja vu");
    expect(normaliseTitle("Rock & Roll")).toBe("rock and roll");
    expect(normaliseTitle("—")).toBe("");
    expect(baseTitle("Track (Original Mix) [2011 Remaster]")).toBe("track");
  });
});

describe("mapTracks", () => {
  it("maps the same tracklist by position", () => {
    const owned = [
      t("2-A1", "A1", "Opening"),
      t("2-A2", "A2", "Second song"),
      t("2-B1", "B1", "Third and Last"),
    ];
    expect(summary(mapTracks(wanted, owned))).toEqual({
      pairs: ["1-A1>2-A1:position", "1-A2>2-A2:position", "1-B1>2-B1:position"],
      unmatched_wanted: [],
      unmatched_owned: [],
    });
  });

  it("leaves extra bonus tracks on the owned side unmatched", () => {
    const owned = [
      t("2-A1", "A1", "Opening"),
      t("2-A2", "A2", "Second Song"),
      t("2-B1", "B1", "Third & Last"),
      t("2-B2", "B2", "Bonus Beat"),
      t("2-C1", "C1", "Opening (Dub)"),
    ];
    expect(summary(mapTracks(wanted, owned))).toEqual({
      pairs: ["1-A1>2-A1:position", "1-A2>2-A2:position", "1-B1>2-B1:position"],
      unmatched_wanted: [],
      unmatched_owned: ["2-B2", "2-C1"],
    });
  });

  it("follows titles when the order differs", () => {
    const owned = [
      t("2-1", "1", "Third & Last"),
      t("2-2", "2", "Opening"),
      t("2-3", "3", "Second Song (Original Mix)"),
    ];
    expect(summary(mapTracks(wanted, owned))).toEqual({
      pairs: ["1-A1>2-2:title", "1-A2>2-3:title", "1-B1>2-1:title"],
      unmatched_wanted: [],
      unmatched_owned: [],
    });
  });

  it("swaps tracks whose positions match but titles say otherwise", () => {
    const owned = [t("2-A1", "A1", "Second Song"), t("2-A2", "A2", "Opening")];
    expect(summary(mapTracks(wanted.slice(0, 2), owned)).pairs).toEqual([
      "1-A1>2-A2:title",
      "1-A2>2-A1:title",
    ]);
  });

  it("calls out unmatched tracks on both sides", () => {
    const owned = [t("2-A1", "A1", "Opening"), t("2-C1", "C1", "Something Else")];
    expect(summary(mapTracks(wanted, owned))).toEqual({
      pairs: ["1-A1>2-A1:position"],
      unmatched_wanted: ["1-A2", "1-B1"],
      unmatched_owned: ["2-C1"],
    });
  });

  it("pairs a leftover by position alone and flags it", () => {
    const owned = [t("2-A1", "A1", "Opening"), t("2-A2", "A2", "2nd Song (Edit)")];
    const mapping = mapTracks(wanted.slice(0, 2), owned);
    expect(summary(mapping).pairs).toEqual(["1-A1>2-A1:position", "1-A2>2-A2:position_only"]);
  });

  it("never pairs an ambiguous title", () => {
    const w = [t("1-1", null, "Untitled"), t("1-2", null, "Untitled")];
    const o = [t("2-1", null, "Untitled"), t("2-2", null, "Untitled"), t("2-3", null, "")];
    expect(summary(mapTracks(w, o))).toEqual({
      pairs: [],
      unmatched_wanted: ["1-1", "1-2"],
      unmatched_owned: ["2-1", "2-2", "2-3"],
    });
  });

  it("applies the owner's fixes first", () => {
    const owned = [t("2-A1", "A1", "Opening"), t("2-A2", "A2", "Second Song")];
    const mapping = mapTracks(wanted, owned, [
      { from: "1-A1", to: "2-A2" },
      { from: "1-A2", to: null },
    ]);
    expect(summary(mapping)).toEqual({
      pairs: ["1-A1>2-A2:manual"],
      unmatched_wanted: ["1-A2", "1-B1"],
      unmatched_owned: ["2-A1"],
    });
  });

  it("rejects fixes that name unknown or repeated tracks", () => {
    const owned = [t("2-A1", "A1", "Opening")];
    expect(() => mapTracks(wanted, owned, [{ from: "x", to: "2-A1" }])).toThrow(
      InvalidPairOverrideError,
    );
    expect(() => mapTracks(wanted, owned, [{ from: "1-A1", to: "x" }])).toThrow(
      /not on the owned album/,
    );
    expect(() =>
      mapTracks(wanted, owned, [
        { from: "1-A1", to: null },
        { from: "1-A1", to: null },
      ]),
    ).toThrow(/1-A1 is mapped twice/);
    expect(() =>
      mapTracks(wanted, owned, [
        { from: "1-A1", to: "2-A1" },
        { from: "1-A2", to: "2-A1" },
      ]),
    ).toThrow(/2-A1 is mapped twice/);
  });
});

describe("mapTracksWithAudio", () => {
  it("says whether each pair's audio moves, stays or there is none", () => {
    const a = (track_id: string, title: string, has_audio: boolean) => ({
      track_id,
      position: null,
      title,
      has_audio,
    });
    const mapping = mapTracksWithAudio(
      [a("w1", "One", true), a("w2", "Two", true), a("w3", "Three", false)],
      [a("o1", "One", false), a("o2", "Two", true), a("o3", "Three", true)],
    );
    expect(mapping.pairs.map((p) => p.audio)).toEqual(["moves", "stays", "none"]);
  });
});
