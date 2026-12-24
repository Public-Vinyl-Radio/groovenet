import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_CANDIDATES,
  artistScore,
  assessAlbum,
  canonicalUrl,
  compareTracklists,
  rankCandidates,
  similarity,
  titleScore,
  type WantedAlbum,
} from "../matching";
import { parseAlbumPage, parseSearchResults, type BandcampAlbum } from "../parse";

const read = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures", name), "utf8");
const page = (name: string) => parseAlbumPage(read(name));
const hits = (name: string) => parseSearchResults(JSON.parse(read(name)));

/** The Discogs side for an album page: its own tracks, so the lists agree. */
const wantedFrom = (p: BandcampAlbum, over: Partial<WantedAlbum> = {}): WantedAlbum => ({
  title: p.title,
  artist: p.artist ?? "",
  tracks: p.tracks,
  ...over,
});

describe("assessAlbum() (#1397)", () => {
  const conTodo = page("album-lp-in-stock.html");

  it("matches an exact title, artist and tracklist", () => {
    const wanted: WantedAlbum = {
      title: "Con Todo El Mundo",
      artist: "Khruangbin",
      tracks: conTodo.tracks,
    };
    const result = assessAlbum(wanted, conTodo);
    expect(result.status).toBe("matched");
    expect(result.tracklist).toMatchObject({ shared: 10, extra: 0, coverage: 1 });
  });

  it("rejects a cover version: same title and tracks, another artist", () => {
    const result = assessAlbum(
      { title: "Con Todo El Mundo", artist: "Some Tribute Band", tracks: conTodo.tracks },
      conTodo,
    );
    expect(result).toMatchObject({ status: "none", reason: "the artist differs" });
  });

  it("rejects a different album with the same title and artist", () => {
    const result = assessAlbum(
      {
        title: "Con Todo El Mundo",
        artist: "Khruangbin",
        tracks: ["Totally", "Other", "Songs", "Entirely", "Here"],
      },
      conTodo,
    );
    expect(result).toMatchObject({ status: "none", reason: "the tracklist differs" });
  });

  it("rejects a different title", () => {
    const result = assessAlbum(
      { ...wantedFrom(conTodo), title: "The Universe Smiles Upon You" },
      conTodo,
    );
    expect(result).toMatchObject({ status: "none", reason: "the title differs" });
  });

  it("accepts a bonus-track edition: two extras are matched", () => {
    const edition = page("album-double-lp.html");
    expect(edition.tracks).toHaveLength(12);
    const result = assessAlbum(
      {
        title: "Hasta El Cielo (Con Todo El Mundo In Dub)",
        artist: "Khruangbin",
        tracks: edition.tracks.slice(0, 10),
      },
      edition,
    );
    expect(result.tracklist).toMatchObject({ shared: 10, extra: 2 });
    expect(result.status).toBe("matched");
  });

  it("calls a much larger edition possible", () => {
    const edition = page("album-double-lp.html");
    const result = assessAlbum(
      {
        title: "Hasta El Cielo (Con Todo El Mundo In Dub)",
        artist: "Khruangbin",
        tracks: edition.tracks.slice(0, 4),
      },
      edition,
    );
    expect(result).toMatchObject({
      status: "possible",
      reason: "a larger edition with many extra tracks",
    });
  });

  it("calls a partly different tracklist possible", () => {
    const tracks = [...conTodo.tracks.slice(0, 7), "Not", "On", "Bandcamp"];
    expect(assessAlbum({ ...wantedFrom(conTodo), tracks }, conTodo)).toMatchObject({
      status: "possible",
      reason: "part of the tracklist differs",
    });
  });

  it("calls a differently written title or artist possible", () => {
    expect(assessAlbum({ ...wantedFrom(conTodo), title: "Con Todo Mundo" }, conTodo).status).toBe(
      "possible",
    );
    expect(
      assessAlbum({ ...wantedFrom(conTodo), artist: "Khruangbin Trio" }, conTodo),
    ).toMatchObject({
      status: "possible",
      reason: "the title or artist is written differently",
    });
  });

  it("cannot confirm without a Discogs tracklist, or for Various Artists", () => {
    expect(assessAlbum({ ...wantedFrom(conTodo), tracks: [] }, conTodo)).toMatchObject({
      status: "possible",
      reason: "no Discogs tracklist to compare",
    });
    expect(assessAlbum({ ...wantedFrom(conTodo), artist: "Various" }, conTodo)).toMatchObject({
      status: "possible",
      reason: "a Various Artists release",
    });
    expect(
      assessAlbum(
        { ...wantedFrom(conTodo), artist: "Various Artists" },
        { ...conTodo, artist: null },
      ),
    ).toMatchObject({ status: "possible" });
  });

  it("does not match a page that names no artist", () => {
    expect(assessAlbum(wantedFrom(conTodo), { ...conTodo, artist: null })).toMatchObject({
      status: "none",
      artist_score: 0,
    });
  });
});

describe("rankCandidates() (#1397)", () => {
  const wanted: WantedAlbum = { title: "Con Todo El Mundo", artist: "Khruangbin", tracks: [] };

  it("orders the real search results and keeps every edition of the album", () => {
    const ranked = rankCandidates(hits("search-khruangbin.json"), wanted, new Set());
    expect(ranked.map((h) => h.url)).toEqual([
      "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-n-s-america-edition",
      "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-world-ex-n-s-america",
    ]);
    expect(ranked[0].title_score).toBe(1);
    expect(ranked[0].artist_score).toBe(1);
  });

  it("finds nothing in a noisy search with no real hit", () => {
    expect(rankCandidates(hits("search-noise.json"), wanted, new Set())).toEqual([]);
  });

  it("never offers a rejected URL again, however it is written", () => {
    const rejected = new Set([
      canonicalUrl(
        "https://KHRUANGBIN.bandcamp.com/album/con-todo-el-mundo-n-s-america-edition/?from=x#y",
      ),
    ]);
    const ranked = rankCandidates(hits("search-khruangbin.json"), wanted, rejected);
    expect(ranked.map((h) => h.url)).toEqual([
      "https://khruangbin.bandcamp.com/album/con-todo-el-mundo-world-ex-n-s-america",
    ]);
  });

  it("fetches only Bandcamp pages over https, and at most three", () => {
    const hit = (url: string, title = "Con Todo El Mundo") => ({
      title,
      artist: "Khruangbin",
      url,
    });
    const ranked = rankCandidates(
      [
        hit("http://a.bandcamp.com/album/x"),
        hit("https://example.com/album/x"),
        hit("https://evilbandcamp.com/album/x"),
        hit("not a url"),
        hit("https://bandcamp.com/album/top"),
        hit("https://a.bandcamp.com/album/1", "Con Todo El Mundo (Deluxe Edition)"),
        hit("https://a.bandcamp.com/album/2"),
        hit("https://a.bandcamp.com/album/3"),
        hit("https://a.bandcamp.com/album/4"),
      ],
      wanted,
      new Set(),
    );
    expect(ranked).toHaveLength(MAX_CANDIDATES);
    expect(ranked.map((h) => h.url)).toEqual([
      "https://bandcamp.com/album/top",
      "https://a.bandcamp.com/album/1",
      "https://a.bandcamp.com/album/2",
    ]);
  });

  it("lets Various Artists through on the title alone", () => {
    const hit = {
      title: "Con Todo El Mundo",
      artist: "Some Label",
      url: "https://l.bandcamp.com/album/x",
    };
    expect(rankCandidates([hit], { ...wanted, artist: "Various" }, new Set())).toHaveLength(1);
    expect(rankCandidates([hit], wanted, new Set())).toHaveLength(0);
  });
});

describe("the pieces", () => {
  it("scores similarity from 0 to 1, with word order forgiven", () => {
    expect(similarity("", "a")).toBe(0);
    expect(similarity("abc", "abc")).toBe(1);
    expect(similarity("blue train", "train blue")).toBe(1);
    expect(similarity("abc", "xyz")).toBe(0);
    expect(similarity("kitten", "sitting")).toBeCloseTo(1 - 3 / 7);
  });

  it("folds edition notes, case, accents and a leading The out of titles", () => {
    expect(titleScore("The Dark Side of the Moon (Remastered)", "Dark Side Of The Moon")).toBe(1);
    expect(titleScore("Café Tacvba", "cafe tacvba")).toBe(1);
  });

  it("keeps a title that is only a bracketed note", () => {
    expect(titleScore("(Live)", "(Live)")).toBe(1);
  });

  it("compares artists by any credited name, ignoring Discogs' (2) suffix", () => {
    expect(artistScore("Khruangbin (2)", "Khruangbin")).toBe(1);
    expect(artistScore("The Beatles", "beatles")).toBe(1);
    expect(artistScore("Simon & Garfunkel", "Garfunkel")).toBe(1);
    expect(artistScore("A feat. B", "B")).toBe(1);
    expect(artistScore("Khruangbin", "Someone Else Entirely")).toBeLessThan(0.5);
  });

  it("counts shared and extra tracks once each, ignoring numbering and bonus notes", () => {
    expect(
      compareTracklists(
        ["A1 Intro", "Song (Live)", "Song"],
        ["1. Intro", "Song (Live)", "Extra [bonus track]"],
      ),
    ).toMatchObject({ shared: 2, extra: 1, coverage: 2 / 3 });
    const none = compareTracklists([], ["x"]);
    expect(none).toMatchObject({ coverage: null, shared: 0, extra: 1, extraShare: 1 });
    expect(compareTracklists(["x"], [])).toMatchObject({ coverage: 0, extraShare: 0 });
  });

  it("canonicalises URLs, and tolerates text that is not one", () => {
    expect(canonicalUrl("https://A.Bandcamp.com/album/x/?a=1#b")).toBe("a.bandcamp.com/album/x");
    expect(canonicalUrl("  Not A URL ")).toBe("not a url");
  });
});

describe('"A meets B" credits (#1673)', () => {
  // Hand-built from release 3169969's search: three pages, tracklists trimmed.
  const tracks = ["Cumbia Dub", "Tierra", "Rio Abajo", "Sol y Luna"];
  const wanted: WantedAlbum = {
    title: "Frente Cumbiero Meets Mad Professor",
    artist: "Frente Cumbiero Meets Mad Professor",
    credits: ["Frente Cumbiero", "Mad Professor"],
    tracks,
  };
  const searchHits = parseSearchResults({
    auto: {
      results: [
        ["Frente Cumbiero", "frentecumbiero", "frente-cumbiero-meets-mad-professor"],
        ["Mad Professor", "madprofessor", "frente-cumbiero-meets-mad-professor"],
      ].map(([band, sub, slug], id) => ({
        type: "a",
        id,
        name: "Frente Cumbiero Meets Mad Professor",
        band_name: band,
        item_url_path: `https://${sub}.bandcamp.com/album/${slug}`,
      })),
    },
  });
  const bandPage = (artist: string, list: string[]): BandcampAlbum => ({
    url: "https://frentecumbiero.bandcamp.com/album/frente-cumbiero-meets-mad-professor",
    title: "Frente Cumbiero Meets Mad Professor",
    artist,
    label: null,
    tracks: list,
    packages_known: true,
    vinyl: [],
    digital: null,
  });

  it("drops both hits without the credits, keeps both with them", () => {
    const { credits: _credits, ...bare } = wanted;
    expect(
      rankCandidates(searchHits, { ...bare, artist: "Frente Cumbiero Mad Professor" }, new Set()),
    ).toHaveLength(0);
    expect(rankCandidates(searchHits, wanted, new Set()).map((h) => h.artist)).toEqual([
      "Frente Cumbiero",
      "Mad Professor",
    ]);
  });

  it("matches the band's own page, and the other artist's page with renamed tracks", () => {
    expect(assessAlbum(wanted, bandPage("Frente Cumbiero", tracks)).status).toBe("matched");
    const dubs = bandPage("Mad Professor", [tracks[0], tracks[1], "VERSION", "VERSION"]);
    expect(assessAlbum(wanted, dubs).status).toBe("possible");
  });

  it("splits on meets and presents without structured credits", () => {
    expect(artistScore("Frente Cumbiero Meets Mad Professor", "Mad Professor")).toBe(1);
    expect(artistScore("Mad Professor Presents Dub", "Dub")).toBe(1);
    expect(artistScore("A", "B", ["B"])).toBe(1);
  });
});
