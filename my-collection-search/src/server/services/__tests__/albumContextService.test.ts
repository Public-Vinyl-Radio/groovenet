import { describe, expect, it, vi } from "vitest";
import search from "@/lib/openData/__tests__/fixtures/wikidata_santana_discography_search.json";
import entities from "@/lib/openData/__tests__/fixtures/wikidata_santana_discography_entities.json";
import abraxas from "@/lib/openData/__tests__/fixtures/wikipedia_abraxas.json";
import disambiguation from "@/lib/openData/__tests__/fixtures/wikipedia_abraxas_disambiguation.json";
import { matchAlbumContext, type DiscographyCache } from "../albumContextService";
import { OpenDataDisabledError, OpenDataHttp } from "../openDataHttp";

const SANTANA = "Q873384";
const recorded = (entities as { entities: Record<string, unknown> }).entities;

/**
 * Answers from the recorded payloads. Only the first 50 of the search's 72
 * items were recorded; the second batch is answered with what was recorded
 * of it (none), as a sparse Wikidata response would be.
 */
function fakeHttp(summary: unknown = abraxas) {
  const urls: string[] = [];
  const json = vi.fn(async (raw: string) => {
    urls.push(raw);
    const url = new URL(raw);
    if (url.searchParams.get("list") === "search") return search;
    if (url.searchParams.get("action") === "wbgetentities") {
      const ids = url.searchParams.get("ids")!.split("|");
      return {
        entities: Object.fromEntries(
          ids.filter((id) => recorded[id]).map((id) => [id, recorded[id]]),
        ),
      };
    }
    if (url.pathname.startsWith("/api/rest_v1/page/summary/")) return summary;
    throw new Error(`unexpected ${raw}`);
  });
  return { http: { json } as unknown as Pick<OpenDataHttp, "json">, urls, json };
}

describe("matchAlbumContext", () => {
  it("matches Abraxas by its Discogs master and keeps the Wikipedia summary", async () => {
    const { http, urls } = fakeHttp();
    const result = await matchAlbumContext(
      { title: "Abraxas", master_id: 31598, artist_wikidata: [SANTANA] },
      http,
    );
    expect(result.status).toBe("matched");
    expect(
      result.ids.map((id) => [id.source, id.external_id, id.match_method, id.confident]),
    ).toEqual([
      ["wikidata", "Q284798", "discogs_master", true],
      ["musicbrainz", expect.stringMatching(/^[0-9a-f-]{36}$/), "wikidata", true],
      ["wikipedia", "en:Abraxas (album)", "wikidata", true],
    ]);
    expect(result.summary).toMatchObject({
      title: "Abraxas (album)",
      revision_id: 1382784499,
      license: "CC BY-SA 4.0",
      article_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
    });
    // One search, two entity batches (72 items), one summary.
    expect(urls).toHaveLength(4);
    expect(urls[3]).toBe("https://en.wikipedia.org/api/rest_v1/page/summary/Abraxas_(album)");
  });
  it("matches one exact title and stores an ambiguous one as a hint with no text", async () => {
    const { http, json } = fakeHttp({ ...abraxas, wikibase_item: "Q1035461" });
    const cache: DiscographyCache = new Map();
    const exact = await matchAlbumContext(
      { title: "Caravanserai", master_id: null, artist_wikidata: [SANTANA] },
      http,
      cache,
    );
    expect(exact).toMatchObject({ status: "matched" });
    expect(exact.ids[0]).toMatchObject({ match_method: "title", confidence: 0.9, confident: true });
    const ambiguous = await matchAlbumContext(
      { title: "Santana", master_id: null, artist_wikidata: [SANTANA] },
      http,
      cache,
    );
    expect(ambiguous).toEqual({
      status: "unconfirmed",
      ids: [expect.objectContaining({ source: "wikidata", confident: false, confidence: 0.4 })],
      summary: null,
      reason: "2 items in the discography have this title",
    });
    // The discography is read once per run: 3 requests, then one summary for the exact match.
    expect(json).toHaveBeenCalledTimes(4);
  });
  it("shows no text when the article is a disambiguation page or about another item", async () => {
    const album = { title: "Abraxas", master_id: 31598, artist_wikidata: [SANTANA] };
    const disamb = await matchAlbumContext(album, fakeHttp(disambiguation).http);
    expect(disamb.status).toBe("matched");
    expect(disamb.summary).toBeNull();
    expect(disamb.ids.map((id) => id.source)).toEqual(["wikidata", "musicbrainz"]);
    expect(disamb.reason).toMatch(/disambiguation page/);
    const other = await matchAlbumContext(
      album,
      fakeHttp({ ...abraxas, wikibase_item: "Q1" }).http,
    );
    expect(other.summary).toBeNull();
    expect(other.reason).toMatch(/about Q1/);
    const gone = await matchAlbumContext(album, fakeHttp(null).http);
    expect(gone.summary).toBeNull();
  });
  it("skips an album whose artist has no confident Wikidata item, without a request", async () => {
    const { http, json } = fakeHttp();
    expect(
      await matchAlbumContext({ title: "Abraxas", master_id: 31598, artist_wikidata: [] }, http),
    ).toEqual({
      status: "no_match",
      ids: [],
      summary: null,
      reason: "No album artist has a confident Wikidata item",
    });
    expect(json).not.toHaveBeenCalled();
  });
  it("reports no match, and an item without a Wikipedia article", async () => {
    const { http } = fakeHttp();
    expect(
      await matchAlbumContext({ title: "Nope", master_id: null, artist_wikidata: [SANTANA] }, http),
    ).toMatchObject({ status: "no_match", ids: [] });
    // Q23858799 "The Best of Santana" has only a French article; the answer here is
    // Abraxas's summary, an article about another item, so it is not kept.
    const { http: frHttp, urls } = fakeHttp();
    const french = await matchAlbumContext(
      { title: "The Best of Santana", master_id: null, artist_wikidata: [SANTANA] },
      frHttp,
    );
    expect(urls.at(-1)).toBe(
      "https://fr.wikipedia.org/api/rest_v1/page/summary/The_Best_of_Santana",
    );
    expect(french).toMatchObject({ status: "matched", summary: null });
    expect(french.ids.map((id) => id.source)).toEqual(["wikidata"]);
    // An item with no Wikipedia article at all: no summary request.
    const abraxasItem = recorded.Q284798 as { sitelinks?: unknown };
    recorded.Q284798 = { ...abraxasItem, sitelinks: {} };
    try {
      const { http: noWiki, urls: noWikiUrls } = fakeHttp();
      const bare = await matchAlbumContext(
        { title: "Abraxas", master_id: 31598, artist_wikidata: [SANTANA] },
        noWiki,
      );
      expect(bare.summary).toBeNull();
      expect(noWikiUrls.some((u) => new URL(u).hostname.endsWith(".wikipedia.org"))).toBe(false);
    } finally {
      recorded.Q284798 = abraxasItem;
    }
  });
  it("retries a discography that failed to load instead of caching the failure", async () => {
    const { http, json } = fakeHttp();
    json.mockRejectedValueOnce(new Error("wikidata HTTP 500"));
    const cache: DiscographyCache = new Map();
    const album = { title: "Abraxas", master_id: 31598, artist_wikidata: [SANTANA] };
    await expect(matchAlbumContext(album, http, cache)).rejects.toThrow("HTTP 500");
    await Promise.resolve();
    expect(cache.size).toBe(0);
    expect((await matchAlbumContext(album, http, cache)).status).toBe("matched");
  });
  it("treats an empty entities answer as no discography", async () => {
    const { http, json } = fakeHttp();
    json.mockImplementation(async (raw: string) =>
      new URL(raw).searchParams.get("list") === "search" ? search : null,
    );
    expect(
      (
        await matchAlbumContext(
          { title: "Abraxas", master_id: 31598, artist_wikidata: [SANTANA] },
          http,
        )
      ).status,
    ).toBe("no_match");
  });
  it("fetches nothing while the open-data setting is off (real OpenDataHttp)", async () => {
    const fetch = vi.fn();
    const http = new OpenDataHttp({ isEnabled: async () => false, fetch });
    await expect(
      matchAlbumContext({ title: "Abraxas", master_id: 31598, artist_wikidata: [SANTANA] }, http),
    ).rejects.toBeInstanceOf(OpenDataDisabledError);
    expect(fetch).not.toHaveBeenCalled();
    expect(http.requests).toBe(0);
  });
});
