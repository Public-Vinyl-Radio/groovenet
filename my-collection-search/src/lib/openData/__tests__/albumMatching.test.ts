import { describe, expect, it } from "vitest";
import search from "./fixtures/wikidata_santana_discography_search.json";
import entities from "./fixtures/wikidata_santana_discography_entities.json";
import {
  ALBUM_TYPES,
  assessAlbumCandidates,
  discographyIds,
  discographySearchUrl,
  entitiesUrl,
  entityTitles,
  musicBrainzReleaseGroupUrl,
  normaliseAlbumTitle,
  stripWikiQualifier,
} from "../albumMatching";
import type { WikidataEntity } from "../matching";

const SANTANA = "Q873384";
const discography = Object.values(
  (entities as unknown as { entities: Record<string, WikidataEntity> }).entities,
);
const assess = (title: string, master_id: number | null, artists = [SANTANA]) =>
  assessAlbumCandidates(discography, { title, master_id, artist_wikidata: artists });

describe("normaliseAlbumTitle", () => {
  it.each([
    ["Abraxas", "abraxas"],
    ["ABRAXAS", "abraxas"],
    ["Brothers And Sisters", "brothers and sisters"],
    ["Brothers & Sisters", "brothers and sisters"],
    ["Weekend In L.A.", "weekend in la"],
    ["Breezin'", "breezin"],
    ["¿Dónde Estás María?", "donde estas maria"],
    ["Canción Animal", "cancion animal"],
    ["Zoé", "zoe"],
    ["Shangó", "shango"],
    ["Zebop!", "zebop"],
    ["The Dark Side of the Moon (Remastered 2011)", "dark side of the moon"],
    ["Rumours [Deluxe Edition]", "rumours"],
    ["Abraxas (Legacy Edition)", "abraxas"],
    ["Abraxas - Remastered 1998", "abraxas"],
    ["Room On Fire – 20th Anniversary Edition", "room on fire"],
    ["Is This It (2001)", "is this it"],
    ["Currents [2015]", "currents"],
    ["Kind of Blue (1959 - 2009)", "kind of blue"],
    ["Pet Sounds (Mono)", "pet sounds"],
    ["The Strokes", "strokes"],
    ["Them Changes", "them changes"],
    ["  Spaced   Out  ", "spaced out"],
  ])("%s → %s", (input, expected) => {
    expect(normaliseAlbumTitle(input)).toBe(expected);
  });
  it("keeps a subtitle or bracket that is part of the title", () => {
    expect(normaliseAlbumTitle("Eldorado - A Symphony By The Electric Light Orchestra")).toBe(
      "eldorado a symphony by the electric light orchestra",
    );
    expect(normaliseAlbumTitle("Música De Fondo (Unplugged On MTV)")).toBe(
      "musica de fondo unplugged on mtv",
    );
    expect(normaliseAlbumTitle("OK Computer OKNOTOK 1997 2017")).toBe(
      "ok computer oknotok 1997 2017",
    );
    expect(normaliseAlbumTitle("Santana III")).not.toBe(normaliseAlbumTitle("Santana"));
  });
  it("leaves nothing for punctuation alone", () => {
    expect(normaliseAlbumTitle("()")).toBe("");
    expect(normaliseAlbumTitle("...")).toBe("");
  });
});

describe("stripWikiQualifier", () => {
  it.each([
    ["Abraxas (album)", "Abraxas"],
    ["Santana (1969 album)", "Santana"],
    ["Supernatural (Santana album)", "Supernatural"],
    ["Corazón (álbum de Santana)", "Corazón"],
    ["Kid A (EP)", "Kid A"],
    ["Santana III", "Santana III"],
    ["The Game of Love (Santana song)", "The Game of Love (Santana song)"],
  ])("%s → %s", (input, expected) => {
    expect(stripWikiQualifier(input)).toBe(expected);
  });
});

describe("Wikidata requests", () => {
  it("searches the artist's releases by performer and album kind", () => {
    const url = new URL(discographySearchUrl(SANTANA));
    expect(url.hostname).toBe("www.wikidata.org");
    expect(url.searchParams.get("srsearch")).toBe(
      `haswbstatement:P175=${SANTANA} haswbstatement:${ALBUM_TYPES.map((t) => `P31=${t}`).join("|")}`,
    );
    expect(url.searchParams.get("srlimit")).toBe("200");
    expect(() => discographySearchUrl("Q1 OR x")).toThrow("Not a Wikidata item");
  });
  it("reads the recorded search's item ids, once each", () => {
    const ids = discographyIds(search);
    expect(ids).toHaveLength(72);
    expect(ids.slice(0, 2)).toEqual(["Q439005", "Q284798"]);
    expect(
      discographyIds({ query: { search: [{ title: "Q1" }, { title: "Q1" }, { title: 5 }] } }),
    ).toEqual(["Q1"]);
    expect(discographyIds(null)).toEqual([]);
  });
  it("batches entity reads at 50 with the title languages", () => {
    const url = new URL(entitiesUrl(["Q1", "Q2"]));
    expect(url.searchParams.get("ids")).toBe("Q1|Q2");
    expect(url.searchParams.get("languages")).toBe("en|mul|es|pt|fr|de|it");
    expect(url.searchParams.get("sitefilter")).toContain("enwiki");
    expect(() => entitiesUrl([])).toThrow();
    expect(() => entitiesUrl(Array.from({ length: 51 }, (_, i) => `Q${i + 1}`))).toThrow();
    expect(() => entitiesUrl(["x"])).toThrow();
  });
});

describe("entityTitles", () => {
  it("collects labels, aliases and Wikipedia titles without their qualifier", () => {
    const santanaIII = discography.find((e) => e.id === "Q2319825")!;
    expect([...entityTitles(santanaIII)]).toEqual(
      expect.arrayContaining(["santana", "santana 3", "santana iii"]),
    );
    expect([...entityTitles({ id: "Q1", labels: { en: { value: " " } } })]).toEqual([]);
    expect([...entityTitles({ id: "Q1" })]).toEqual([]);
    expect([
      ...entityTitles({
        id: "Q1",
        labels: { en: undefined as never },
        aliases: { en: undefined as never, es: [undefined as never, { value: "Abraxas" }] },
      }),
    ]).toEqual(["abraxas"]);
  });
});

describe("assessAlbumCandidates (recorded Santana discography)", () => {
  it("matches the item that lists this Discogs master (P1954), confidently", () => {
    const result = assess("Abraxas", 31598);
    expect(result).toMatchObject({
      status: "matched",
      method: "discogs_master",
      confidence: 1,
      confident: true,
      candidate: { id: "Q284798", sitelinks: { en: "Abraxas (album)" } },
    });
    if (result.status !== "no_match")
      expect(result.candidate.musicbrainz_release_group).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("tells the self-titled debut from Santana III by master, though both are titled Santana", () => {
    expect(assess("Santana", 37570)).toMatchObject({ candidate: { id: "Q1920700" } });
    expect(assess("Santana III", 31601)).toMatchObject({ candidate: { id: "Q2319825" } });
  });
  it("matches one exact title when the album has no master", () => {
    expect(assess("Caravanserai", null)).toMatchObject({
      status: "matched",
      method: "title",
      confidence: 0.9,
      confident: true,
      candidate: { id: "Q1035461" },
    });
    expect(assess("Abraxas (Remastered 1998)", null)).toMatchObject({
      candidate: { id: "Q284798" },
      confident: true,
    });
    // A master Wikidata doesn't list falls through to the title; the item lists no master.
    expect(assess("Santana IV", 9999999)).toMatchObject({
      status: "matched",
      method: "title",
      candidate: { id: "Q22905759" },
    });
  });
  it("keeps an ambiguous title as an unconfirmed hint", () => {
    expect(assess("Santana", null)).toMatchObject({
      status: "unconfirmed",
      method: "title",
      confidence: 0.4,
      confident: false,
      reason: "2 items in the discography have this title",
    });
  });
  it("does not trust a title whose item lists a different master", () => {
    expect(assess("Abraxas", 999)).toMatchObject({
      status: "unconfirmed",
      confidence: 0.3,
      confident: false,
      candidate: { id: "Q284798" },
    });
  });
  it("flags two items listing one master as unconfirmed", () => {
    const abraxas = discography.find((e) => e.id === "Q284798")!;
    const copy = { ...abraxas, id: "Q99999999" };
    expect(
      assessAlbumCandidates([abraxas, copy], {
        title: "x",
        master_id: 31598,
        artist_wikidata: [SANTANA],
      }),
    ).toMatchObject({ status: "unconfirmed", method: "discogs_master", confidence: 0.4 });
  });
  it("finds nothing for another title, another artist, or no usable title", () => {
    expect(assess("Not A Santana Record", null)).toEqual({
      status: "no_match",
      reason: "No title in the discography matches",
    });
    expect(assess("Abraxas", 31598, ["Q1"]).status).toBe("no_match");
    expect(assess("...", null)).toEqual({ status: "no_match", reason: "No usable title" });
  });
  it("ignores missing, malformed and non-release items", () => {
    const abraxas = discography.find((e) => e.id === "Q284798")!;
    const song = {
      ...abraxas,
      id: "Q5",
      claims: { ...abraxas.claims, P31: [{ mainsnak: { datavalue: { value: { id: "Q7366" } } } }] },
    };
    for (const entity of [{ ...abraxas, missing: "" }, { ...abraxas, id: "x" }, song]) {
      expect(
        assessAlbumCandidates([entity], {
          title: "Abraxas",
          master_id: null,
          artist_wikidata: [SANTANA],
        }).status,
      ).toBe("no_match");
    }
  });
  it("links a MusicBrainz release group", () => {
    expect(musicBrainzReleaseGroupUrl("abc")).toBe("https://musicbrainz.org/release-group/abc");
  });
});
