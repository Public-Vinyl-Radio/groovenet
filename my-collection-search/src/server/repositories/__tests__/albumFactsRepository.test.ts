import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { AlbumFactsRepository } from "../albumFactsRepository";
import { parseReleaseFacts } from "@/lib/discogs/releaseFacts";
import abraxas from "@/lib/discogs/__tests__/fixtures/release_abraxas.json";
import empty from "@/lib/discogs/__tests__/fixtures/release_empty.json";

// Control flow and parameters. The SQL itself runs against real Postgres in
// albumFacts.integration.test.ts (`just db-test albumFacts`).

const repo = new AlbumFactsRepository();

beforeEach(() => {
  vi.resetAllMocks();
  dbQuery.mockResolvedValue({ rows: [] });
});

describe("writeFacts", () => {
  const db = () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) });

  it("does nothing for a missing album", async () => {
    const client = db();
    expect(await repo.writeFacts(client, "1", 6, parseReleaseFacts(empty), "h")).toBe("no_album");
    expect(client.query).toHaveBeenCalledTimes(1);
  });

  it("skips an unchanged parse unless forced", async () => {
    const client = db();
    client.query.mockResolvedValueOnce({ rows: [{ id: 3, source_hash: "h" }] });
    expect(await repo.writeFacts(client, "1", 6, parseReleaseFacts(empty), "h")).toBe("unchanged");
    expect(client.query).toHaveBeenCalledTimes(1);

    client.query.mockResolvedValueOnce({ rows: [{ id: 3, source_hash: "h" }] });
    expect(
      await repo.writeFacts(client, "1", 6, parseReleaseFacts(empty), "h", { force: true }),
    ).toBe("written");
    // Lookup, two deletes, the facts row, the original-year read: no credit or
    // company inserts for an empty release, and no year to write.
    expect(client.query).toHaveBeenCalledTimes(6);
  });

  it("replaces credits and companies with one insert each", async () => {
    const client = db();
    client.query.mockResolvedValueOnce({ rows: [{ id: 3, source_hash: null }] });
    const facts = parseReleaseFacts(abraxas);
    expect(await repo.writeFacts(client, "1", 6, facts, "new")).toBe("written");
    const sql = client.query.mock.calls.map((c) =>
      String(c[0]).trim().split(/\s+/).slice(0, 3).join(" "),
    );
    expect(sql).toEqual([
      "SELECT a.id, f.source_hash",
      "DELETE FROM album_credits",
      "DELETE FROM album_companies",
      "INSERT INTO album_credits",
      "INSERT INTO album_companies",
      "INSERT INTO album_release_facts",
      "SELECT a.id, a.year,",
    ]);
    const creditParams = client.query.mock.calls[3][1];
    expect(creditParams[0]).toBe(3);
    expect(creditParams[1]).toHaveLength(facts.credits.length);
    const factsParams = client.query.mock.calls[5][1];
    expect(factsParams.slice(0, 3)).toEqual([3, 31598, 1970]);
    expect(JSON.parse(factsParams[5])).toEqual(facts.notes_segments);
    expect(factsParams[6]).toBe("new");
  });
});

describe("original year (#1338)", () => {
  const db = () => ({ query: vi.fn().mockResolvedValue({ rows: [] }) });
  const row = (id: number, year: string, original: number | null, master: number | null) => ({
    id,
    year,
    original_year: original,
    master_id: master === null ? null : "77",
    master_year: master,
  });

  it("does nothing without a scope", async () => {
    const client = db();
    expect(await repo.refreshOriginalYears(client, {})).toBe(0);
    expect(await repo.refreshOriginalYears(client, { albumIds: [], masterIds: [] })).toBe(0);
    expect(client.query).not.toHaveBeenCalled();
  });

  it("writes only the albums whose year changes, by the reissue rule", async () => {
    const client = db();
    client.query.mockResolvedValueOnce({
      rows: [
        row(1, "2024", null, 1959), // reissue: becomes 1959
        row(2, "1974", 1974, 1974), // original, already right
        row(3, "1990", 1995, 1995), // master after the pressing: bad data, cleared
        row(4, "0", null, 1944), // pressing unknown: the master year
        row(5, "1998", null, null), // no master year: stays null
      ],
    });
    expect(await repo.refreshOriginalYears(client, { masterIds: [77], friendId: 6 })).toBe(3);
    expect(client.query.mock.calls[0][1]).toEqual([null, [77], 6]);
    expect(String(client.query.mock.calls[0][0])).toContain(
      "original_year_source IS DISTINCT FROM 'manual'",
    );
    expect(client.query.mock.calls[1][1]).toEqual([
      [1, 3, 4],
      [1959, null, 1944],
    ]);
  });

  it("recomputes every album with { all: true }", async () => {
    const client = db();
    expect(await repo.refreshOriginalYears(client, { all: true })).toBe(0);
    expect(client.query.mock.calls[0][1]).toEqual([null, null, null]);
  });

  it("writes nothing when every year is already right", async () => {
    const client = db();
    client.query.mockResolvedValueOnce({ rows: [row(2, "1974", 1974, 1974)] });
    expect(await repo.refreshOriginalYears(client, { albumIds: [2] })).toBe(0);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls[0][1]).toEqual([[2], null, null]);
  });

  it("sets a manual year, which nothing derived overwrites", async () => {
    const client = db();
    await repo.setManualOriginalYear(client, "10", 6, 1974);
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(String(client.query.mock.calls[0][0])).toContain("original_year_source = 'manual'");
    expect(client.query.mock.calls[0][1]).toEqual(["10", 6, 1974]);
  });

  it("hands a cleared manual year back to the master", async () => {
    const client = db();
    client.query
      .mockResolvedValueOnce({ rows: [{ id: 5 }] })
      .mockResolvedValueOnce({ rows: [row(5, "2024", null, 1959)] });
    await repo.setManualOriginalYear(client, "10", 6, null);
    expect(client.query.mock.calls[1][1]).toEqual([[5], null, null]);
    expect(client.query.mock.calls[2][1]).toEqual([[5], [1959]]);
  });

  it("leaves a derived year alone when clearing an album that has no manual one", async () => {
    const client = db();
    await repo.setManualOriginalYear(client, "10", 6, null);
    expect(client.query).toHaveBeenCalledTimes(1);
  });
});

describe("reads", () => {
  it("lists backfill candidates for one library or all", async () => {
    await repo.listBackfillCandidates(6);
    expect(dbQuery.mock.calls[0][1]).toEqual([6]);
    await repo.listBackfillCandidates();
    expect(dbQuery.mock.calls[1][1]).toEqual([null]);
  });

  it("lists missing masters as numbers, scoped and limited", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ master_id: "10" }, { master_id: "11" }] });
    expect(await repo.listMissingMasters({ friendId: 6, masterIds: [10], limit: 2 })).toEqual([
      10, 11,
    ]);
    expect(dbQuery.mock.calls[0][1]).toEqual([6, [10], 2]);
    await repo.listMissingMasters();
    expect(dbQuery.mock.calls[1][1]).toEqual([null, null, null]);
  });

  it("saves a master", async () => {
    await repo.saveMaster(5, null, "not_found");
    expect(dbQuery.mock.calls[0][1]).toEqual([5, null, "not_found"]);
  });

  it("returns facts only once parsed", async () => {
    expect(await repo.getFacts("1", 6)).toBeNull();
    dbQuery.mockResolvedValueOnce({ rows: [{ id: 3, parsed: false, album_id: null }] });
    expect(await repo.getFacts("1", 6)).toEqual({ albumId: 3, facts: null });
    dbQuery.mockResolvedValueOnce({
      rows: [{ id: 3, parsed: true, album_id: 3, master_id: "5", master_year: 1970 }],
    });
    expect(await repo.getFacts("1", 6)).toEqual({
      albumId: 3,
      facts: { album_id: 3, master_id: "5", master_year: 1970 },
    });
  });

  it("lists credits and companies by album", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ ordinal: 0 }] });
    expect(await repo.listCredits(3)).toEqual([{ ordinal: 0 }]);
    dbQuery.mockResolvedValueOnce({ rows: [{ ordinal: 1 }] });
    expect(await repo.listCompanies(3)).toEqual([{ ordinal: 1 }]);
  });

  it("skips the lookups when there is nothing to look up", async () => {
    expect(await repo.linkedArtists([], 6)).toEqual([]);
    expect(await repo.libraryReleases([], 6)).toEqual([]);
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValueOnce({ rows: [{ discogs_artist_id: "9", slug: "a", name: "A" }] });
    expect(await repo.linkedArtists([9], 6)).toHaveLength(1);
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "100", title: "T" }] });
    expect(await repo.libraryReleases([100], 6)).toEqual([{ release_id: "100", title: "T" }]);
    expect(dbQuery.mock.calls[1][1]).toEqual([6, ["100"]]);
  });
});
