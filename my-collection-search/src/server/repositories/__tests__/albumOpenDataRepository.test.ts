import { beforeEach, describe, expect, it, vi } from "vitest";
const query = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery: query,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));
import { AlbumOpenDataRepository } from "../albumOpenDataRepository";
import { OPEN_DATA_REFETCH_DAYS } from "../artistOpenDataRepository";

const repo = new AlbumOpenDataRepository();
const master = { kind: "master" as const, id: 31598 };
const release = { kind: "release" as const, id: 737224 };
const summary = {
  lang: "en",
  title: "Abraxas (album)",
  description: "1970 studio album by Santana",
  extract: "Abraxas is the second studio album by Santana.",
  article_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
  revision_id: 1382784499,
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
};
const id = {
  source: "wikidata" as const,
  external_id: "Q284798",
  url: "https://www.wikidata.org/wiki/Q284798",
  match_method: "discogs_master" as const,
  confidence: 1,
  confident: true,
};
beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQuery.mockReset().mockResolvedValue({ rows: [{ id: 9 }] });
});

describe("AlbumOpenDataRepository", () => {
  it("selects stale works with a confident artist, keyed and typed", async () => {
    query.mockResolvedValueOnce({
      rows: [
        {
          key_kind: "master",
          key_id: "31598",
          master_id: "31598",
          title: "Abraxas",
          artist_wikidata: ["Q873384"],
        },
        {
          key_kind: "release",
          key_id: "737224",
          master_id: null,
          title: "Santana",
          artist_wikidata: ["Q873384"],
        },
      ],
    });
    expect(await repo.candidates({ friendId: 6, limit: 10 })).toEqual([
      { key: master, title: "Abraxas", master_id: 31598, artist_wikidata: ["Q873384"] },
      { key: release, title: "Santana", master_id: null, artist_wikidata: ["Q873384"] },
    ]);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain("cardinality(k.artist_wikidata) > 0");
    expect(sql).toContain("x.confident");
    expect(params).toEqual([6, null, OPEN_DATA_REFETCH_DAYS, 10]);
    await repo.candidates();
    expect(query.mock.calls[1][1]).toEqual([null, null, OPEN_DATA_REFETCH_DAYS, null]);
    await repo.candidates({ friendId: 6, releaseId: "1", refetchDays: 1 });
    expect(query.mock.calls[2][1]).toEqual([6, "1", 1, null]);
  });
  it("counts works waiting for their artist", async () => {
    query.mockResolvedValueOnce({ rows: [{ n: "4" }] });
    expect(await repo.countWithoutArtist({ friendId: 6 })).toBe(4);
    expect(query.mock.calls[0][1]).toEqual([6, null]);
    query.mockResolvedValueOnce({ rows: [] });
    expect(await repo.countWithoutArtist()).toBe(0);
  });
  it("checks freshness on the key's own column", async () => {
    query.mockResolvedValueOnce({ rows: [{ fresh: true }] });
    expect(await repo.isFresh(master)).toBe(true);
    expect(query.mock.calls[0][0]).toContain("discogs_master_id = $1");
    expect(query.mock.calls[0][1]).toEqual([31598, OPEN_DATA_REFETCH_DAYS]);
    expect(await repo.isFresh(release, 5)).toBe(false);
    expect(query.mock.calls[1][0]).toContain("discogs_release_id = $1");
  });
  it("saves the work, replaces IDs, upserts the summary and keeps a hidden one", async () => {
    await repo.save(master, { status: "matched", ids: [id], summary });
    const sql = clientQuery.mock.calls.map((c) => c[0] as string);
    expect(sql[0]).toContain("INSERT INTO album_open_data (discogs_master_id, status, fetched_at)");
    expect(clientQuery.mock.calls[0][1]).toEqual([31598, "matched"]);
    expect(sql[1]).toContain("DELETE FROM album_external_ids");
    expect(clientQuery.mock.calls[2][1]).toEqual([
      9,
      "wikidata",
      "Q284798",
      id.url,
      "discogs_master",
      1,
      true,
    ]);
    expect(sql[3]).toContain("INSERT INTO album_wiki_summaries");
    expect(sql[3]).not.toContain("hidden =");
    clientQuery.mockClear();
    await repo.save(release, { status: "no_match", ids: [], summary: null });
    expect(clientQuery.mock.calls[0][0]).toContain("discogs_release_id");
    expect(clientQuery.mock.calls.at(-1)![0]).toBe(
      "DELETE FROM album_wiki_summaries WHERE album_open_data_id = $1 AND NOT hidden",
    );
  });
  it("finds an album's key: master, else a parsed numeric release, else none", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await repo.keyFor("x", 6)).toBeUndefined();
    query.mockResolvedValueOnce({ rows: [{ master_id: "31598", release_id: "1", parsed: true }] });
    expect(await repo.keyFor("1", 6)).toEqual(master);
    query.mockResolvedValueOnce({
      rows: [{ master_id: null, release_id: "737224", parsed: true }],
    });
    expect(await repo.keyFor("737224", 6)).toEqual(release);
    query.mockResolvedValueOnce({
      rows: [{ master_id: null, release_id: "737224", parsed: false }],
    });
    expect(await repo.keyFor("737224", 6)).toBeNull();
    query.mockResolvedValueOnce({
      rows: [{ master_id: null, release_id: "local-1", parsed: true }],
    });
    expect(await repo.keyFor("local-1", 6)).toBeNull();
  });
  it("reads everything for the page, typed", async () => {
    const fetched = new Date("2026-12-02T00:00:00Z");
    const bandcamp = [{ name: "Santana", slug: "santana", urls: [] }];
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("JOIN album_release_facts"))
        return { rows: [{ master_id: "31598", release_id: "1", parsed: true }] };
      if (sql.includes("artist_profiles")) return { rows: bandcamp };
      if (sql.includes("FROM album_open_data"))
        return { rows: [{ id: 9, status: "matched", fetched_at: fetched }] };
      if (sql.includes("album_wiki_summaries"))
        return {
          rows: [{ ...summary, revision_id: "1382784499", hidden: true, fetched_at: fetched }],
        };
      if (sql.includes("album_external_ids")) return { rows: [{ ...id, confidence: "1" }] };
      return { rows: [] };
    });
    expect(await repo.get("1", 6)).toEqual({
      key: master,
      status: "matched",
      fetched_at: fetched,
      wikipedia: { ...summary, hidden: true, fetched_at: fetched },
      external_ids: [id],
      bandcamp_sources: bandcamp,
    });
  });
  it("reads an album never matched, one with no key, and a missing one", async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("JOIN album_release_facts"))
        return { rows: [{ master_id: "31598", release_id: "1", parsed: true }] };
      return { rows: [] };
    });
    expect(await repo.get("1", 6)).toEqual({
      key: master,
      status: null,
      fetched_at: null,
      wikipedia: null,
      external_ids: [],
      bandcamp_sources: [],
    });
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("JOIN album_release_facts"))
        return { rows: [{ master_id: null, release_id: "x", parsed: false }] };
      return { rows: [] };
    });
    expect(await repo.get("x", 6)).toMatchObject({ key: null, status: null });
    query.mockImplementation(async (sql: string) => {
      if (sql.includes("FROM album_open_data"))
        return { rows: [{ id: 9, status: "no_match", fetched_at: new Date() }] };
      if (sql.includes("JOIN album_release_facts"))
        return { rows: [{ master_id: "31598", release_id: "1", parsed: true }] };
      return { rows: [] };
    });
    expect(await repo.get("1", 6)).toMatchObject({ status: "no_match", wikipedia: null });
    query.mockResolvedValue({ rows: [] });
    expect(await repo.get("missing", 6)).toBeNull();
  });
  it("hides a summary by key and says when there is none", async () => {
    query.mockResolvedValueOnce({ rowCount: 1 });
    expect(await repo.setWikipediaHidden(master, true)).toBe(true);
    expect(query.mock.calls[0][0]).toContain("o.discogs_master_id = $1");
    expect(query.mock.calls[0][1]).toEqual([31598, true]);
    query.mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.setWikipediaHidden(release, false)).toBe(false);
    query.mockResolvedValueOnce({});
    expect(await repo.setWikipediaHidden(release, false)).toBe(false);
  });
});
