import { describe, expect, it, vi } from "vitest";
import santanaDiscogs from "@/lib/discogs/__tests__/fixtures/artist_30724.json";
import summaryBand from "@/lib/openData/__tests__/fixtures/wikipedia_santana_band.json";
import summaryDab from "@/lib/openData/__tests__/fixtures/wikipedia_santana_disambiguation.json";
import wikidata from "@/lib/openData/__tests__/fixtures/wikidata_Q873384.json";
import commons from "@/lib/openData/__tests__/fixtures/commons_santana_1971.json";
import commonsNc from "@/lib/openData/__tests__/fixtures/commons_synthetic_nc.json";
import searchNirvana from "@/lib/openData/__tests__/fixtures/musicbrainz_search_nirvana.json";
import santanaRels from "@/lib/openData/__tests__/fixtures/musicbrainz_santana_url_rels.json";
import { matchArtistContext } from "../artistContextService";
import { OpenDataDisabledError, OpenDataHttp } from "../openDataHttp";

const SANTANA_MBID = "9a3bf45c-347d-4630-894d-7cf3e8e0b632";
/** The documented empty search shape (MusicBrainz was busy when recording one). */
const emptySearch = { count: 0, offset: 0, artists: [] };
const santanaSearch = { artists: [{ id: SANTANA_MBID, name: "Santana", score: 100 }] };

/** Serves recorded payloads by URL and records each request. */
function fakeHttp(routes: Record<string, unknown>) {
  const urls: string[] = [];
  return {
    urls,
    json: vi.fn(async (url: string) => {
      urls.push(url);
      const key = Object.keys(routes).find((k) => url.includes(k));
      if (key === undefined) throw new Error(`Unexpected request ${url}`);
      return routes[key] as never;
    }),
  };
}
const santana = {
  name: "Santana",
  discogs_artist_id: "30724",
  urls: santanaDiscogs.urls,
};

describe("matching an artist through open sources", () => {
  it("follows an exact Discogs link to Wikipedia, Wikidata, MusicBrainz and Commons", async () => {
    const http = fakeHttp({
      "summary/Santana_(band)": summaryBand,
      wbgetentities: wikidata,
      "commons.wikimedia.org": commons,
    });
    const result = await matchArtistContext(santana, http);
    expect(result.status).toBe("matched");
    expect(result.ids).toEqual([
      expect.objectContaining({
        source: "wikidata",
        external_id: "Q873384",
        match_method: "discogs_link",
        confidence: 1,
        confident: true,
      }),
      expect.objectContaining({
        source: "musicbrainz",
        external_id: SANTANA_MBID,
        match_method: "wikidata",
        confident: true,
      }),
      expect.objectContaining({
        source: "wikipedia",
        external_id: "en:Santana (band)",
        match_method: "discogs_link",
        url: "https://en.wikipedia.org/wiki/Santana_(band)",
      }),
    ]);
    expect(result.summary).toMatchObject({ revision_id: 1380533477, license: "CC BY-SA 4.0" });
    expect(result.image).toMatchObject({ author: "Columbia Records", license: "Public domain" });
    // Three requests, none to MusicBrainz (Wikidata gave the ID) and none to Bandcamp.
    expect(http.urls).toHaveLength(3);
    expect(http.urls.some((u) => /musicbrainz|bandcamp/.test(u))).toBe(false);
  });

  it("records no match when there is no link and the name search finds nothing", async () => {
    const http = fakeHttp({ "musicbrainz.org/ws/2/artist?": emptySearch });
    const result = await matchArtistContext(
      { name: "Zzqxv Quorble Ensemble (2)", discogs_artist_id: "5", urls: ["https://x.example"] },
      http,
    );
    expect(result).toEqual({
      status: "no_match",
      ids: [],
      summary: null,
      image: null,
      image_skipped: null,
    });
    expect(http.urls[0]).toContain(encodeURIComponent('artist:"Zzqxv Quorble Ensemble"'));
  });

  it("keeps an ambiguous name search as an unconfirmed hint, never confident", async () => {
    const http = fakeHttp({
      "musicbrainz.org/ws/2/artist?": searchNirvana,
      "url-rels": santanaRels,
    });
    const result = await matchArtistContext(
      { name: "Nirvana", discogs_artist_id: "999", urls: [] },
      http,
    );
    expect(result.status).toBe("unconfirmed");
    expect(result.ids).toEqual([
      expect.objectContaining({
        source: "musicbrainz",
        match_method: "name_search",
        confidence: 0.3,
        confident: false,
      }),
    ]);
    expect(result.summary).toBeNull();
    expect(result.image).toBeNull();
  });

  it("does not look up a name hit without a Discogs ID to confirm it", async () => {
    const http = fakeHttp({ "musicbrainz.org/ws/2/artist?": searchNirvana });
    const result = await matchArtistContext(
      { name: "Nirvana", discogs_artist_id: null, urls: null },
      http,
    );
    expect(http.urls).toHaveLength(1);
    expect(result.ids[0]).toMatchObject({ match_method: "name_search", confident: false });
  });

  it("never matches a disambiguation page", async () => {
    const http = fakeHttp({
      "summary/Santana": summaryDab,
      "musicbrainz.org/ws/2/artist?": emptySearch,
    });
    const result = await matchArtistContext(
      {
        name: "Santana",
        discogs_artist_id: "30724",
        urls: ["https://en.wikipedia.org/wiki/Santana"],
      },
      http,
    );
    expect(result).toMatchObject({ status: "disambiguation", ids: [], summary: null });
    expect(http.urls.some((u) => u.includes("wbgetentities"))).toBe(false);
  });

  it("skips a Commons file whose licence needs more than attribution", async () => {
    const http = fakeHttp({
      "summary/Santana_(band)": summaryBand,
      wbgetentities: wikidata,
      "commons.wikimedia.org": commonsNc,
    });
    const result = await matchArtistContext(santana, http);
    expect(result.status).toBe("matched");
    expect(result.summary).not.toBeNull();
    expect(result.image).toBeNull();
    expect(result.image_skipped).toBe("Licence not allowed: cc-by-nc-sa-2.0");
  });

  it("confirms a name hit by its Discogs backlink and follows it to Wikidata", async () => {
    const http = fakeHttp({
      "musicbrainz.org/ws/2/artist?": santanaSearch,
      "url-rels": santanaRels,
      wbgetentities: wikidata,
      "summary/Santana_(band)": summaryBand,
      "commons.wikimedia.org": { query: { pages: [{ missing: true }] } },
    });
    const result = await matchArtistContext(
      { name: "Santana", discogs_artist_id: "30724", urls: [] },
      http,
    );
    expect(result.status).toBe("matched");
    expect(result.ids).toEqual([
      expect.objectContaining({ source: "musicbrainz", match_method: "musicbrainz_backlink" }),
      expect.objectContaining({
        source: "wikidata",
        match_method: "musicbrainz_link",
        confidence: 0.95,
      }),
      expect.objectContaining({ source: "wikipedia", match_method: "wikidata" }),
    ]);
    expect(result.image).toBeNull();
    expect(result.image_skipped).toBe("No image info");
  });

  it("shows nothing from an item that lists a different Discogs artist", async () => {
    const http = fakeHttp({
      "summary/Santana_(band)": summaryBand,
      wbgetentities: wikidata,
      "musicbrainz.org/ws/2/artist?": emptySearch,
    });
    const result = await matchArtistContext({ ...santana, discogs_artist_id: "1" }, http);
    expect(result.status).toBe("unconfirmed");
    expect(result.ids).toEqual([
      expect.objectContaining({ source: "wikidata", confident: false, confidence: 0.3 }),
    ]);
    expect(result.summary).toBeNull();
    expect(http.urls.some((u) => u.includes("commons"))).toBe(false);
  });

  it("uses a direct MusicBrainz link and a direct Wikidata link, fetching English text", async () => {
    const http = fakeHttp({
      wbgetentities: wikidata,
      "summary/Santana_(band)": summaryBand,
      "commons.wikimedia.org": commons,
    });
    const result = await matchArtistContext(
      {
        name: "Santana",
        discogs_artist_id: "30724",
        urls: [
          "https://www.wikidata.org/wiki/Q873384",
          `https://musicbrainz.org/artist/${SANTANA_MBID}`,
        ],
      },
      http,
    );
    expect(result.ids.map((id) => [id.source, id.match_method])).toEqual([
      ["musicbrainz", "discogs_link"],
      ["wikidata", "discogs_link"],
      ["wikipedia", "wikidata"],
    ]);
  });

  it("drops a linked article whose item has no usable English or linked text", async () => {
    const http = fakeHttp({
      "summary/Santana_(band)": { ...summaryBand, wikibase_item: undefined },
      "musicbrainz.org/ws/2/artist?": emptySearch,
    });
    const result = await matchArtistContext(santana, http);
    expect(result).toMatchObject({ status: "no_match", summary: null });
  });

  it("keeps a backlink-confirmed ID when MusicBrainz has no Wikidata link", async () => {
    const rels = {
      ...santanaRels,
      relations: santanaRels.relations.filter((r) => !r.url.resource.includes("wikidata")),
    };
    const http = fakeHttp({ "musicbrainz.org/ws/2/artist?": santanaSearch, "url-rels": rels });
    const result = await matchArtistContext(
      { name: "Santana", discogs_artist_id: "30724", urls: [] },
      http,
    );
    expect(result.status).toBe("matched");
    expect(result.ids).toEqual([expect.objectContaining({ match_method: "musicbrainz_backlink" })]);
    expect(http.urls).toHaveLength(2);
  });

  it("stores a confident item with no MusicBrainz ID, image or usable article", async () => {
    const bare = {
      entities: {
        Q873384: {
          ...wikidata.entities.Q873384,
          claims: { P31: wikidata.entities.Q873384.claims.P31 },
          sitelinks: { enwiki: { site: "enwiki", title: "Santana", badges: [] } },
        },
      },
    };
    const http = fakeHttp({
      wbgetentities: bare,
      "summary/Santana": summaryDab,
      "musicbrainz.org/ws/2/artist?": emptySearch,
    });
    const result = await matchArtistContext(
      {
        name: "Santana",
        discogs_artist_id: "30724",
        urls: ["https://www.wikidata.org/wiki/Q873384"],
      },
      http,
    );
    expect(result).toMatchObject({
      status: "matched",
      summary: null,
      image: null,
      image_skipped: null,
    });
    expect(result.ids).toEqual([expect.objectContaining({ source: "wikidata", confidence: 0.9 })]);
  });

  it("fetches nothing while the setting is off", async () => {
    const fetchSpy = vi.fn();
    const http = new OpenDataHttp({ isEnabled: async () => false, fetch: fetchSpy });
    await expect(matchArtistContext(santana, http)).rejects.toBeInstanceOf(OpenDataDisabledError);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(http.requests).toBe(0);
  });
});
