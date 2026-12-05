import { beforeEach, describe, expect, it, vi } from "vitest";
const query = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery: query,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));
import { AlbumExtractedFactsRepository, sourcesOf, toFact } from "../albumExtractedFactsRepository";

const repo = new AlbumExtractedFactsRepository();
const row = {
  rid: "1065960",
  title: "Abraxas",
  artist: "Santana",
  year: "1970",
  original_year: 1970,
  genres: null,
  styles: ["Fusion"],
  companies: null,
  label: "Columbia",
  country: "US",
  format: "Vinyl",
  notes_text: "Original copies include a poster.",
  wiki_extract: "Abraxas is the second studio album.",
  wiki_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
  artist_summaries: [
    {
      name: "Santana",
      extract: "Santana is a band.",
      url: "https://en.wikipedia.org/wiki/Santana_(band)",
    },
    { name: "Nobody", extract: " ", url: "x" },
  ],
  credits: [{ name: "Mike Carabello", role: "Congas" }],
  e_status: null,
  input_hash: null,
  model_digest: null,
  prompt_hash: null,
};
const save = {
  input_hash: "h",
  model: "m",
  model_digest: "d",
  prompt_hash: "p",
  options: { temperature: 0 },
  dropped: 1,
  duration_ms: 10,
  error: null,
};
const fact = {
  field: "region" as const,
  value: "San Francisco",
  value_key: "san francisco",
  source: "discogs_notes" as const,
  source_name: null,
  source_url: null,
  passage: "Recorded at Wally Heider, San Francisco.",
};
beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  clientQuery.mockReset().mockResolvedValue({ rows: [] });
});

describe("AlbumExtractedFactsRepository (#1334)", () => {
  it("reads and writes the setting", async () => {
    expect(await repo.isEnabled()).toBe(false);
    query.mockResolvedValueOnce({ rows: [{ enabled: true }] });
    expect(await repo.isEnabled()).toBe(true);
    query.mockResolvedValueOnce({ rows: [{ enabled: true }] });
    expect(await repo.setEnabled(true)).toBe(true);
    expect(query.mock.calls.at(-1)![1]).toEqual([true]);
  });

  it("builds each candidate's sources and known metadata, keeping only albums with text or a result", async () => {
    query.mockResolvedValueOnce({
      rows: [
        row,
        { ...row, rid: "2", notes_text: null, wiki_extract: null, artist_summaries: [] },
        {
          ...row,
          rid: "3",
          notes_text: "",
          wiki_extract: null,
          artist_summaries: [],
          e_status: "extracted",
          input_hash: "h",
          model_digest: "d",
          prompt_hash: "p",
        },
      ],
    });
    const out = await repo.candidates({ friendId: 6 });
    expect(query.mock.calls[0][1]).toEqual([6, null]);
    expect(out.map((c) => c.release_id)).toEqual([1065960, 3]);
    expect(out[0].inputs.sources.map((s) => [s.id, s.source, s.name])).toEqual([
      ["notes", "discogs_notes", null],
      ["album_wikipedia", "wikipedia_album", null],
      ["artist_wikipedia_1", "wikipedia_artist", "Santana"],
    ]);
    expect(out[0].inputs.known).toMatchObject({
      genres: [],
      styles: ["Fusion"],
      original_year: 1970,
      companies: [],
    });
    expect(out[1].previous).toEqual({
      status: "extracted",
      input_hash: "h",
      model_digest: "d",
      prompt_hash: "p",
    });
    await repo.candidates();
    expect(query.mock.calls[1][1]).toEqual([null, null]);
  });

  it("keys only numeric Discogs releases", async () => {
    expect(await repo.keyFor("1", 6)).toBeUndefined();
    query.mockResolvedValueOnce({ rows: [{ release_id: "1065960" }] });
    expect(await repo.keyFor("1065960", 6)).toBe(1065960);
    query.mockResolvedValueOnce({ rows: [{ release_id: "manual-abc" }] });
    expect(await repo.keyFor("manual-abc", 6)).toBeNull();
  });

  it("replaces the model's facts around the owner's rows", async () => {
    clientQuery.mockImplementation(async (sql: string) =>
      sql.startsWith("SELECT field")
        ? { rows: [{ field: "region", value_key: "san francisco" }] }
        : { rows: [] },
    );
    await repo.save(1, { ...save, status: "extracted" }, [
      fact,
      { ...fact, field: "notable", value_key: "x" },
    ]);
    const sqls = clientQuery.mock.calls.map((c) =>
      String(c[0]).trim().split(/\s+/).slice(0, 3).join(" "),
    );
    expect(sqls).toEqual([
      "INSERT INTO album_fact_extractions",
      "DELETE FROM album_extracted_facts",
      "SELECT field, value_key",
      "INSERT INTO album_extracted_facts",
    ]);
    expect(clientQuery.mock.calls[0][1][6]).toBe('{"temperature":0}');
    expect(clientQuery.mock.calls[3][1].slice(1, 4)).toEqual(["notable", "San Francisco", "x"]);
  });

  it("records a failure without touching facts, and only over another failure", async () => {
    await repo.save(1, { ...save, status: "failed", options: null }, []);
    expect(clientQuery).toHaveBeenCalledTimes(1);
    expect(clientQuery.mock.calls[0][0]).toContain(
      "WHERE album_fact_extractions.status = 'failed'",
    );
    expect(clientQuery.mock.calls[0][1][6]).toBeNull();
  });

  it("reads the extraction, the facts and the timing", async () => {
    expect(await repo.extraction(1)).toBeNull();
    query.mockResolvedValueOnce({
      rows: [
        {
          id: 4,
          field: "region",
          extracted_value: "SF",
          edited_value: "San Francisco",
          status: "edited",
          source: "discogs_notes",
          source_name: null,
          source_url: null,
          passage: "p",
        },
      ],
    });
    expect((await repo.facts(1))[0]).toMatchObject({
      value: "San Francisco",
      extracted_value: "SF",
    });
    expect(
      toFact({
        id: 1,
        field: "notable",
        extracted_value: "a",
        edited_value: null,
        status: "extracted",
        source: "discogs_notes",
        source_name: null,
        source_url: null,
        passage: "p",
      }).value,
    ).toBe("a");
    expect(await repo.timing("m")).toEqual({ ms: null, n: 0 });
    query.mockResolvedValueOnce({ rows: [{ ms: "11792.5", n: "3" }] });
    expect(await repo.timing("m", 10)).toEqual({ ms: 11793, n: 3 });
    expect(query.mock.calls.at(-1)![1]).toEqual(["m", 10]);
  });

  it("reads a missing row count as no update, and missing styles as none", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(await repo.update(1, 4, { hidden: false })).toBe(false);
    query.mockResolvedValueOnce({ rows: [{ ...row, styles: null, companies: ["GZ Media"] }] });
    const [c] = await repo.candidates();
    expect(c.inputs.known).toMatchObject({ styles: [], companies: ["GZ Media"] });
  });

  it("passes edits and hides to one update", async () => {
    expect(await repo.update(1, 4, { hidden: true })).toBe(false);
    expect(query.mock.calls[0][1]).toEqual([1, 4, false, null, true]);
    query.mockResolvedValueOnce({ rows: [], rowCount: 1 });
    expect(await repo.update(1, 4, { value: "Bay Area" })).toBe(true);
    expect(query.mock.calls[1][1]).toEqual([1, 4, true, "Bay Area", null]);
    await repo.update(1, 4, { value: null });
    expect(query.mock.calls[2][1]).toEqual([1, 4, true, null, null]);
  });

  it("orders sources: notes, album summary, then each artist with text", () => {
    expect(
      sourcesOf({ notes_text: null, wiki_extract: null, wiki_url: null, artist_summaries: [] }),
    ).toEqual([]);
  });
});
