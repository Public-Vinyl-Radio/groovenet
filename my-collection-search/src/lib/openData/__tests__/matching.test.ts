import { describe, expect, it } from "vitest";
import santanaDiscogs from "@/lib/discogs/__tests__/fixtures/artist_30724.json";
import summaryBand from "./fixtures/wikipedia_santana_band.json";
import summaryDab from "./fixtures/wikipedia_santana_disambiguation.json";
import wikidata from "./fixtures/wikidata_Q873384.json";
import commons from "./fixtures/commons_santana_1971.json";
import commonsNc from "./fixtures/commons_synthetic_nc.json";
import searchNirvana from "./fixtures/musicbrainz_search_nirvana.json";
import santanaRels from "./fixtures/musicbrainz_santana_url_rels.json";
import {
  assessWikidataEntity,
  decideCommonsLicence,
  musicBrainzRelations,
  nameSearchConfidence,
  parseDiscogsLinks,
  parseWikipediaSummary,
  plainText,
  preferredArticle,
  searchableName,
  topSearchHit,
  wikipediaArticleUrl,
  wikipediaSummaryUrl,
  type CommonsImageInfo,
  type WikidataEntity,
} from "../matching";

const entity = wikidata.entities.Q873384 as WikidataEntity;
const info = (payload: { query: { pages: { imageinfo: unknown[] }[] } }) =>
  payload.query.pages[0].imageinfo[0] as CommonsImageInfo;

describe("Discogs links", () => {
  it("finds the Wikipedia article and the Bandcamp link in a recorded payload", () => {
    expect(parseDiscogsLinks(santanaDiscogs.urls)).toEqual({
      wikipedia: [{ lang: "en", title: "Santana (band)" }],
      wikidata: null,
      musicbrainz: null,
      bandcamp: "https://santanapurplep.bandcamp.com/",
    });
  });
  it("prefers English, decodes titles and reads direct Wikidata and MusicBrainz links", () => {
    const links = parseDiscogsLinks([
      "https://es.wikipedia.org/wiki/Sonia_L%C3%B3pez",
      "https://es.m.wikipedia.org/wiki/Duplicate",
      "https://en.wikipedia.org/wiki/Jesper_Dahlbäck#Career",
      "https://en.wikipedia.org/wiki/Special:Search",
      "https://en.wikipedia.org/w/index.php?title=X",
      "https://en.wikipedia.org/wiki/%E0%A4%A",
      "http://www.wikidata.org/wiki/Q42",
      "https://www.wikidata.org/wiki/Q43",
      "https://musicbrainz.org/artist/9A3BF45C-347D-4630-894D-7CF3E8E0B632",
      "https://musicbrainz.org/artist/not-an-id",
      "http://artist.bandcamp.com/album/x",
      "https://other.bandcamp.com/",
      "ftp://example.com",
      "not a url",
      42,
    ]);
    expect(links).toEqual({
      wikipedia: [
        { lang: "en", title: "Jesper Dahlbäck" },
        { lang: "es", title: "Sonia López" },
      ],
      wikidata: "Q42",
      musicbrainz: "9a3bf45c-347d-4630-894d-7cf3e8e0b632",
      bandcamp: "https://artist.bandcamp.com/album/x",
    });
    expect(parseDiscogsLinks(undefined)).toEqual({
      wikipedia: [],
      wikidata: null,
      musicbrainz: null,
      bandcamp: null,
    });
  });
  it("builds article and summary URLs", () => {
    const link = { lang: "en", title: "Santana (band)" };
    expect(wikipediaArticleUrl(link)).toBe("https://en.wikipedia.org/wiki/Santana_(band)");
    expect(wikipediaSummaryUrl(link)).toBe(
      "https://en.wikipedia.org/api/rest_v1/page/summary/Santana_(band)",
    );
  });
});

describe("Wikipedia summaries", () => {
  const link = { lang: "en", title: "Santana (band)" };
  it("keeps text, revision, article and the CC BY-SA licence", () => {
    const parsed = parseWikipediaSummary(summaryBand, link);
    expect(parsed).toMatchObject({
      kind: "article",
      wikidata: "Q873384",
      summary: {
        lang: "en",
        title: "Santana (band)",
        article_url: "https://en.wikipedia.org/wiki/Santana_(band)",
        revision_id: 1380533477,
        license: "CC BY-SA 4.0",
        license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      },
    });
    if (parsed.kind === "article") expect(parsed.summary.extract).toMatch(/Santana/);
  });
  it("never matches a disambiguation page", () => {
    expect(parseWikipediaSummary(summaryDab, { lang: "en", title: "Santana" })).toEqual({
      kind: "disambiguation",
    });
  });
  it("treats missing, empty or odd pages as empty and repairs a foreign article URL", () => {
    expect(parseWikipediaSummary(null, link)).toEqual({ kind: "empty" });
    expect(parseWikipediaSummary({ ...summaryBand, extract: " " }, link)).toEqual({
      kind: "empty",
    });
    expect(parseWikipediaSummary({ ...summaryBand, revision: "x" }, link)).toEqual({
      kind: "empty",
    });
    expect(parseWikipediaSummary({ ...summaryBand, type: "no-extract" }, link)).toEqual({
      kind: "empty",
    });
    const odd = parseWikipediaSummary(
      {
        type: "standard",
        extract: "Text",
        revision: 5,
        wikibase_item: "bad",
        content_urls: { desktop: { page: "https://evil.example/wiki/X" } },
      },
      link,
    );
    expect(odd).toMatchObject({
      kind: "article",
      wikidata: null,
      summary: {
        title: "Santana (band)",
        description: null,
        article_url: "https://en.wikipedia.org/wiki/Santana_(band)",
      },
    });
  });
});

describe("Wikidata confidence", () => {
  it("is 1.0 when the item lists this Discogs artist (exact link match)", () => {
    const facts = assessWikidataEntity(entity, "30724");
    expect(facts).toMatchObject({
      id: "Q873384",
      assessment: { confident: true, confidence: 1 },
      musicbrainz: "9a3bf45c-347d-4630-894d-7cf3e8e0b632",
      image: "Santana (1971).png",
    });
    expect(facts?.sitelinks.en).toBe("Santana (band)");
  });
  it("is not confident when the item lists a different Discogs artist", () => {
    expect(assessWikidataEntity(entity, "1")?.assessment).toEqual({
      confident: false,
      confidence: 0.3,
      reason: "Wikidata lists a different Discogs artist",
    });
  });
  it("is 0.9 for a musician or group without a Discogs ID, 0.5 otherwise", () => {
    const withoutDiscogs = { ...entity, claims: { ...entity.claims, P1953: [] } };
    expect(assessWikidataEntity(withoutDiscogs, "30724")?.assessment.confidence).toBe(0.9);
    const album: WikidataEntity = {
      id: "Q1",
      claims: {
        P31: [{ mainsnak: { datavalue: { value: { id: "Q482994" } } } }],
        P434: [{ mainsnak: { datavalue: { value: "bad" } } }],
        P18: [{ rank: "deprecated", mainsnak: { datavalue: { value: "Old.jpg" } } }],
      },
      sitelinks: { zh_min_nanwiki: { title: "X" }, commonswiki: { title: "Y" }, eswiki: {} },
    };
    const facts = assessWikidataEntity(album, null);
    expect(facts).toMatchObject({
      assessment: { confident: false, confidence: 0.5 },
      musicbrainz: null,
      image: null,
      sitelinks: { "zh-min-nan": "X" },
    });
  });
  it("rejects missing items", () => {
    expect(assessWikidataEntity(undefined, "1")).toBeNull();
    expect(assessWikidataEntity({ id: "Q1", missing: "" }, "1")).toBeNull();
    expect(assessWikidataEntity({ id: "nope" }, "1")).toBeNull();
  });
  it("prefers the English article, then the linked language, then any", () => {
    const facts = assessWikidataEntity(entity, "30724")!;
    expect(preferredArticle(facts, null)).toEqual({ lang: "en", title: "Santana (band)" });
    const noEn = { ...facts, sitelinks: { es: "Santana (banda)", pt: "Santana (banda)" } };
    expect(preferredArticle(noEn, { lang: "pt", title: "x" })).toEqual({
      lang: "pt",
      title: "Santana (banda)",
    });
    expect(preferredArticle(noEn, null)).toEqual({ lang: "es", title: "Santana (banda)" });
    expect(preferredArticle({ ...facts, sitelinks: {} }, null)).toBeNull();
  });
});

describe("Commons licences", () => {
  it("keeps a public-domain file with its author, licence and file page", () => {
    const decision = decideCommonsLicence(info(commons));
    expect(decision).toMatchObject({
      ok: true,
      image: {
        author: "Columbia Records",
        license: "Public domain",
        license_url: null,
        file_page_url: expect.stringContaining("commons.wikimedia.org/wiki/File:Santana"),
      },
    });
    if (decision.ok)
      expect(decision.image.download_url).toMatch(/^https:\/\/upload\.wikimedia\.org\//);
  });
  it("skips a licence that needs more than attribution", () => {
    expect(decideCommonsLicence(info(commonsNc))).toEqual({
      ok: false,
      reason: "Licence not allowed: cc-by-nc-sa-2.0",
    });
  });
  const base = info(commons);
  const withMeta = (meta: Record<string, string>, extra: Partial<CommonsImageInfo> = {}) => ({
    ...base,
    ...extra,
    extmetadata: Object.fromEntries(Object.entries(meta).map(([k, value]) => [k, { value }])),
  });
  it.each([
    [{ License: "cc-by-sa-4.0", LicenseShortName: "CC BY-SA 4.0", Artist: "<a>Ann</a>" }, true],
    [{ License: "cc-by-2.0-de", Artist: "Ann" }, true],
    [{ License: "cc0" }, true],
    [{ LicenseShortName: "Public domain" }, true],
    [{ License: "cc-by-nd-4.0", Artist: "Ann" }, false],
    [{ License: "gfdl", Artist: "Ann" }, false],
    [{ License: "cc-by-sa-4.0", NonFree: "true", Artist: "Ann" }, false],
    [{}, false],
    [{ License: "cc-by-4.0" }, false],
  ])("licence %j allowed: %s", (meta, ok) => {
    expect(decideCommonsLicence(withMeta(meta)).ok).toBe(ok);
  });
  it("skips non-images, foreign URLs and missing info, and falls back to the original URL", () => {
    expect(decideCommonsLicence(null)).toEqual({ ok: false, reason: "No image info" });
    expect(decideCommonsLicence(withMeta({ License: "cc0" }, { mime: "video/webm" })).ok).toBe(
      false,
    );
    expect(
      decideCommonsLicence(withMeta({ License: "cc0" }, { url: "https://evil.example/x.png" })),
    ).toEqual({ ok: false, reason: "Unexpected file URL" });
    const noThumb = decideCommonsLicence(
      withMeta(
        {
          License: "cc-by-4.0",
          Credit: "Own work",
          LicenseUrl: "https://creativecommons.org/licenses/by/4.0",
        },
        { thumburl: undefined },
      ),
    );
    expect(noThumb).toMatchObject({
      ok: true,
      image: { download_url: base.url, author: "Own work", license: "CC-BY-4.0" },
    });
  });
  it("strips markup from author fields", () => {
    expect(plainText('<a href="x">A&amp;B</a>&nbsp;&quot;C&#39;s&quot; &lt;d&gt;')).toBe(
      `A&B "C's" <d>`,
    );
    expect(plainText("&amp;lt;b&amp;gt;")).toBe("&lt;b&gt;");
  });
});

describe("MusicBrainz", () => {
  it("never trusts an ambiguous name search", () => {
    const hit = topSearchHit(searchNirvana)!;
    expect(hit).toMatchObject({ name: "Nirvana", score: 100, ambiguous: true });
    expect(nameSearchConfidence(hit)).toBe(0.3);
    expect(nameSearchConfidence({ ...hit, ambiguous: false })).toBe(0.6);
  });
  it("finds nothing in an empty or malformed search", () => {
    expect(topSearchHit(null)).toBeNull();
    expect(topSearchHit({ artists: [{ id: "x", score: 100 }] })).toBeNull();
    expect(
      topSearchHit({
        artists: [
          { id: "9a3bf45c-347d-4630-894d-7cf3e8e0b632", name: "A", score: 90 },
          { id: "5b11f4ce-a62d-471e-81fc-a69a8278c7da", name: "B", score: 50 },
        ],
      })?.ambiguous,
    ).toBe(false);
  });
  it("cleans Discogs name suffixes and query syntax", () => {
    expect(searchableName("Nirvana (2)")).toBe("Nirvana");
    expect(searchableName('A "B" \\C')).toBe("A  B   C");
  });
  it("confirms a match only through a Discogs backlink", () => {
    expect(musicBrainzRelations(santanaRels, "30724")).toEqual({
      discogsBacklink: true,
      wikidata: "Q873384",
    });
    expect(musicBrainzRelations(santanaRels, "1").discogsBacklink).toBe(false);
    expect(musicBrainzRelations(null, "1")).toEqual({ discogsBacklink: false, wikidata: null });
    expect(
      musicBrainzRelations({ relations: [{ url: { resource: "bad" } }, {}] }, "1").wikidata,
    ).toBeNull();
  });
});
