import { beforeEach, describe, expect, it, vi } from "vitest";
const query = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery: query,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));
import { ArtistOpenDataRepository, OPEN_DATA_REFETCH_DAYS } from "../artistOpenDataRepository";
const repo = new ArtistOpenDataRepository();
const summary = {
  lang: "en",
  title: "Santana (band)",
  description: "American rock band",
  extract: "Santana is an American rock band.",
  article_url: "https://en.wikipedia.org/wiki/Santana_(band)",
  revision_id: 1380533477,
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
};
const id = {
  source: "wikidata" as const,
  external_id: "Q873384",
  url: "https://www.wikidata.org/wiki/Q873384",
  match_method: "discogs_link" as const,
  confidence: 1,
  confident: true,
};
const image = {
  url: "/uploads/album-covers/artist_x.jpg",
  source_url: "https://upload.wikimedia.org/x.png",
  file_page_url: "https://commons.wikimedia.org/wiki/File:X.png",
  author: "Columbia Records",
  license: "Public domain",
  license_url: null,
};
beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQuery.mockReset().mockResolvedValue({ rows: [] });
});
const sqls = () => clientQuery.mock.calls.map((c) => c[0] as string);

describe("artist open-data repository", () => {
  it("reads and writes the opt-in setting, off when missing", async () => {
    expect(await repo.isEnabled()).toBe(false);
    query.mockResolvedValueOnce({ rows: [{ enabled: true }] });
    expect(await repo.isEnabled()).toBe(true);
    query.mockResolvedValueOnce({ rows: [{ enabled: true }] });
    expect(await repo.setEnabled(true)).toBe(true);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("open_data_settings"), [true]);
  });
  it("selects never-matched or stale artists, scoped, with a re-fetch interval", async () => {
    await repo.candidates();
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("open_data_fetched_at IS NULL"),
      [null, null, OPEN_DATA_REFETCH_DAYS, null],
    );
    await repo.candidates(6, 10, 30);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("a.friend_id = $1"), [
      6,
      10,
      30,
      null,
    ]);
    await repo.candidates(undefined, undefined, undefined, 1271);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("ar.id = $4"), [
      null,
      null,
      OPEN_DATA_REFETCH_DAYS,
      1271,
    ]);
  });
  it("checks freshness", async () => {
    expect(await repo.isFresh(1)).toBe(false);
    query.mockResolvedValueOnce({ rows: [{ fresh: true }] });
    expect(await repo.isFresh(1, 5)).toBe(true);
    expect(query).toHaveBeenLastCalledWith(expect.any(String), [1, 5]);
  });
  it("saves IDs, summary, Commons image and status in one transaction", async () => {
    await repo.save(4, { status: "matched", ids: [id], summary, image });
    const s = sqls();
    expect(s[0]).toContain("DELETE FROM artist_external_ids");
    expect(clientQuery.mock.calls[1][1]).toEqual([
      4,
      "wikidata",
      "Q873384",
      id.url,
      "discogs_link",
      1,
      true,
    ]);
    // A hidden summary keeps `hidden`: the update never touches it.
    expect(s[2]).toContain("INSERT INTO artist_wiki_summaries");
    expect(s[2]).not.toMatch(/hidden\s*=/);
    expect(s[3]).toContain("'commons'");
    expect(s[4]).toContain("open_data_status");
    expect(clientQuery.mock.calls[4][1]).toEqual([4, "matched"]);
  });
  it("removes an unhidden summary and the Commons image when nothing is found", async () => {
    await repo.save(4, { status: "no_match", ids: [], summary: null, image: null });
    const s = sqls();
    expect(s).toContain("DELETE FROM artist_wiki_summaries WHERE artist_id = $1 AND NOT hidden");
    expect(s).toContain("DELETE FROM artist_images WHERE artist_id = $1 AND source = 'commons'");
  });
  it("reads images, choice, summary and IDs with numeric values", async () => {
    expect(await repo.get(4)).toEqual({
      images: [],
      image_choice: null,
      wikipedia: null,
      external_ids: [],
    });
    query
      .mockResolvedValueOnce({ rows: [{ source: "commons", url: "/c.jpg" }] })
      .mockResolvedValueOnce({ rows: [{ image_choice: "commons" }] })
      .mockResolvedValueOnce({ rows: [{ ...summary, revision_id: "1380533477", hidden: true }] })
      .mockResolvedValueOnce({ rows: [{ ...id, confidence: "0.9" }] });
    expect(await repo.get(4)).toMatchObject({
      images: [{ source: "commons" }],
      image_choice: "commons",
      wikipedia: { revision_id: 1380533477, hidden: true },
      external_ids: [{ confidence: 0.9 }],
    });
  });
  it("stores the image choice and hides the summary", async () => {
    await repo.setImageChoice(4, "none");
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("image_choice"), [4, "none"]);
    expect(await repo.setWikipediaHidden(4, true)).toBe(false);
    query.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    expect(await repo.setWikipediaHidden(4, false)).toBe(true);
    query.mockResolvedValueOnce({ rows: [] });
    expect(await repo.setWikipediaHidden(4, false)).toBe(false);
  });
});
