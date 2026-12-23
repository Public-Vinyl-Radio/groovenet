/**
 * The original year (#1338) against a real Postgres: the migration's one-off
 * fill (checked against `resolveOriginalYear`, the rule the app uses), the
 * stored-year refresh and the album editor's manual year, then the Albums
 * sort and range filter and the Tracks year filter, each falling back to the
 * pressing year, with the bad-data rule and the "0" (unknown) pressing year.
 * Run with `just db-test albumOriginalYear` against a throwaway database; CI runs it
 * after the migration test.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery, withDbTransaction } from "@/lib/serverDb";
import { resolveOriginalYear } from "@/lib/discogs/releaseFacts";
import { parseStoredYear } from "@/lib/albumYear";
import {
  albumYearSql,
  trackEarlierYearSql,
  trackOriginalYearSql,
  trackYearSql,
} from "@/lib/trackFilterSpec";
import { buildTrackSearchWhere } from "@/server/services/trackSearchWhere";
import { AlbumApiService } from "@/server/services/albumApiService";
import { FILL_ORIGINAL_YEAR_SQL } from "../../../../migrations/1796300000000_album-original-year.js";
import { AlbumFactsRepository } from "../albumFactsRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);
const repo = new AlbumFactsRepository();
const service = new AlbumApiService();

const OWNER = "years-1338-owner";
// Masters, outside the range real Discogs ids reach in a test database.
const M = { latin: 991338001, timeOut: 991338002, same: 991338003, later: 991338004 };
const M2 = { tico: 991338005, unfetched: 991338006, notFound: 991338007 };

let owner = 0;

type Case = { release: string; title: string; year: string; master: number | null };
// The owner's own shapes, from prod: a reissue, an original, bad data, and a
// pressing year of "0" with and without a master year.
const CASES: Case[] = [
  { release: "y1", title: "Latin Kick", year: "2024", master: M.latin },
  { release: "y2", title: "Time Out", year: "2024", master: M.timeOut },
  { release: "y3", title: "Original Pressing", year: "1974", master: M.same },
  { release: "y4", title: "Bad Master", year: "1990", master: M.later },
  { release: "y5", title: "Tico-Tico", year: "0", master: M2.tico },
  { release: "y6", title: "No Year", year: "0", master: null },
  { release: "y7", title: "Unfetched", year: "1998", master: M2.unfetched },
  { release: "y8", title: "Not Found", year: "2001", master: M2.notFound },
  { release: "y9", title: "No Master", year: "1985", master: null },
];
const MASTER_YEARS: [number, number | null, string][] = [
  [M.latin, 1958, "found"],
  [M.timeOut, 1959, "found"],
  [M.same, 1974, "found"],
  [M.later, 1995, "found"],
  [M2.tico, 1944, "found"],
  [M2.notFound, null, "not_found"],
];
const EXPECTED: Record<string, number | null> = {
  "Latin Kick": 1958,
  "Time Out": 1959,
  "Original Pressing": 1974,
  "Bad Master": null,
  "Tico-Tico": 1944,
  "No Year": null,
  Unfetched: null,
  "Not Found": null,
  "No Master": null,
};

async function cleanup() {
  await dbQuery("DELETE FROM discogs_masters WHERE master_id = ANY($1::bigint[])", [
    [...Object.values(M), ...Object.values(M2)],
  ]);
  await dbQuery("DELETE FROM tracks WHERE username = $1", [OWNER]);
  await dbQuery(
    "DELETE FROM albums WHERE friend_id IN (SELECT id FROM friends WHERE username = $1)",
    [OWNER],
  );
  await dbQuery("DELETE FROM friends WHERE username = $1", [OWNER]);
}

const albumId = new Map<string, number>();

async function years(): Promise<Record<string, { year: number | null; source: string | null }>> {
  const { rows } = await dbQuery<{ title: string; original_year: number | null; src: string }>(
    "SELECT title, original_year, original_year_source AS src FROM albums WHERE friend_id = $1",
    [owner],
  );
  return Object.fromEntries(rows.map((r) => [r.title, { year: r.original_year, source: r.src }]));
}

const titles = (rows: Record<string, unknown>[]) => rows.map((r) => r.title);

describe.skipIf(!enabled)("album original year (Postgres)", () => {
  beforeAll(async () => {
    await cleanup();
    owner = (
      await dbQuery<{ id: number }>("INSERT INTO friends (username) VALUES ($1) RETURNING id", [
        OWNER,
      ])
    ).rows[0].id;
    for (const c of CASES) {
      const { rows } = await dbQuery<{ id: number }>(
        `INSERT INTO albums (release_id, friend_id, title, artist, year)
         VALUES ($1, $2, $3, 'A', $4) RETURNING id`,
        [c.release, owner, c.title, c.year],
      );
      albumId.set(c.title, rows[0].id);
      await dbQuery(
        `INSERT INTO album_release_facts (album_id, master_id, release_year, source_hash)
         VALUES ($1, $2, $3, 'h')`,
        [rows[0].id, c.master, parseStoredYear(c.year)],
      );
      await dbQuery(
        `INSERT INTO tracks (track_id, username, friend_id, title, artist, album, year, release_id)
         VALUES ($1, $2, $3, $4, 'A', $4, $5, $6)`,
        [`t-${c.release}`, OWNER, owner, c.title, c.year, c.release],
      );
    }
    for (const [master, year, status] of MASTER_YEARS) {
      await repo.saveMaster(master, year, status as "found" | "not_found");
    }
  });

  afterAll(async () => {
    await cleanup();
    await dbPool.end();
  });

  dbTest("the migration's fill gives what resolveOriginalYear gives, case by case", async () => {
    await dbQuery(FILL_ORIGINAL_YEAR_SQL);
    const filled = await years();
    const { rows } = await dbQuery<{
      title: string;
      year: string;
      master_year: number | null;
      master_id: string | null;
    }>(
      `SELECT a.title, a.year, m.year AS master_year, f.master_id
         FROM albums a JOIN album_release_facts f ON f.album_id = a.id
         LEFT JOIN discogs_masters m ON m.master_id = f.master_id
        WHERE a.friend_id = $1`,
      [owner],
    );
    for (const row of rows) {
      const rule = resolveOriginalYear({
        pressing_year: parseStoredYear(row.year),
        master_id: row.master_id === null ? null : Number(row.master_id),
        master_year: row.master_year,
      });
      expect([row.title, filled[row.title].year]).toEqual([row.title, rule]);
      expect([row.title, filled[row.title].year]).toEqual([row.title, EXPECTED[row.title]]);
      expect(filled[row.title].source).toBe(rule === null ? null : "master");
    }
  });

  dbTest("refreshes from the master years, writing nothing on a second run", async () => {
    await dbQuery(
      "UPDATE albums SET original_year = NULL, original_year_source = NULL WHERE friend_id = $1",
      [owner],
    );
    const changed = await withDbTransaction((db) =>
      repo.refreshOriginalYears(db, { friendId: owner }),
    );
    expect(changed).toBe(4);
    const after = await years();
    for (const [title, year] of Object.entries(EXPECTED))
      expect([title, after[title].year]).toEqual([title, year]);
    expect(
      await withDbTransaction((db) => repo.refreshOriginalYears(db, { friendId: owner })),
    ).toBe(0);
  });

  dbTest(
    "recomputes every album with { all: true }, as the backfill's last step does",
    async () => {
      await dbQuery(
        "UPDATE albums SET original_year = NULL, original_year_source = NULL WHERE friend_id = $1",
        [owner],
      );
      expect(
        await withDbTransaction((db) => repo.refreshOriginalYears(db, { all: true })),
      ).toBeGreaterThanOrEqual(4);
      expect((await years())["Time Out"]).toEqual({ year: 1959, source: "master" });
    },
  );

  dbTest("a newly fetched master year reaches its albums", async () => {
    await repo.saveMaster(M2.unfetched, 1977, "found");
    expect(await repo.refreshOriginalYears(dbPool, { masterIds: [M2.unfetched] })).toBe(1);
    expect((await years()).Unfetched).toEqual({ year: 1977, source: "master" });
  });

  dbTest("a manual year beats the master year, and clearing it hands the album back", async () => {
    await withDbTransaction((db) => repo.setManualOriginalYear(db, "y2", owner, 1960));
    expect(
      await withDbTransaction((db) => repo.refreshOriginalYears(db, { friendId: owner })),
    ).toBe(0);
    await dbQuery(FILL_ORIGINAL_YEAR_SQL);
    expect((await years())["Time Out"]).toEqual({ year: 1960, source: "manual" });

    await withDbTransaction((db) => repo.setManualOriginalYear(db, "y2", owner, null));
    expect((await years())["Time Out"]).toEqual({ year: 1959, source: "master" });
  });

  dbTest("the source check refuses a year without a source", async () => {
    await expect(
      dbQuery("UPDATE albums SET original_year = 1960, original_year_source = NULL WHERE id = $1", [
        albumId.get("Time Out"),
      ]),
    ).rejects.toThrow(/albums_original_year_source_check/);
  });

  dbTest("sorts Albums by the original year, else the pressing year, unknown last", async () => {
    const search = (sort: string) =>
      service.searchAlbums({ q: "", limit: 50, offset: 0, friendId: String(owner), sort });
    const asc = titles((await search("year:asc")).hits);
    expect(asc).toEqual([
      "Tico-Tico", // 1944, pressing year unknown
      "Latin Kick", // 1958, pressed 2024
      "Time Out", // 1959, pressed 2024
      "Original Pressing", // 1974
      "Unfetched", // 1977 (fetched above), pressed 1998
      "No Master", // 1985: the pressing year
      "Bad Master", // 1990: the master's 1995 is ignored
      "Not Found", // 2001: the pressing year
      "No Year", // unknown
    ]);
    const desc = titles((await search("year:desc")).hits);
    expect(desc.slice(0, 3)).toEqual(["Not Found", "Bad Master", "No Master"]);
    expect(desc.at(-1)).toBe("No Year");
  });

  dbTest("filters Albums by a year range on the same years", async () => {
    const range = (yearMin?: number, yearMax?: number) =>
      service.searchAlbums({
        q: "",
        limit: 50,
        offset: 0,
        friendId: String(owner),
        sort: "year:asc",
        yearMin,
        yearMax,
      });
    const fifties = await range(1950, 1959);
    expect(titles(fifties.hits)).toEqual(["Latin Kick", "Time Out"]);
    expect(fifties.estimatedTotalHits).toBe(2);
    expect(titles((await range(undefined, 1944)).hits)).toEqual(["Tico-Tico"]);
    // A 2024 reissue is not in the 2020s, and bad data stays at its pressing year.
    expect(titles((await range(1990, 2030)).hits)).toEqual(["Bad Master", "Not Found"]);
  });

  dbTest("gives track reads the album's original year and filters Tracks by it", async () => {
    const { rows } = await dbQuery<{
      title: string;
      original_year: number | null;
      y: number | null;
    }>(
      `SELECT t.title, ${trackOriginalYearSql("t")} AS original_year, ${trackYearSql("t")} AS y
         FROM tracks t WHERE t.username = $1 ORDER BY t.title`,
      [OWNER],
    );
    const byTitle = Object.fromEntries(rows.map((r) => [r.title, r]));
    expect(byTitle["Time Out"]).toMatchObject({ original_year: 1959, y: 1959 });
    expect(byTitle["Tico-Tico"]).toMatchObject({ original_year: 1944, y: 1944 });
    expect(byTitle["Bad Master"]).toMatchObject({ original_year: null, y: 1990 });
    expect(byTitle["No Year"]).toMatchObject({ original_year: null, y: null });

    const where = buildTrackSearchWhere({
      friendId: owner,
      attributes: { yearMin: 1950, yearMax: 1959 },
    });
    const hits = await dbQuery<{ title: string }>(
      `SELECT t.title FROM tracks t WHERE ${where.where.join(" AND ")} ORDER BY t.title`,
      where.params,
    );
    expect(titles(hits.rows)).toEqual(["Latin Kick", "Time Out"]);
  });

  dbTest("the era signal's earlier year moves a track only earlier (#1365)", async () => {
    // Track shapes on the fixture's albums, by (release, own year).
    const { rows } = await dbQuery<{ name: string; y: number | null }>(
      `SELECT t.name, ${trackEarlierYearSql("t")} AS y
         FROM (VALUES ('reissue', 'y1', '2024'), ('earlier track', 'y1', '1950'),
                      ('compilation', 'y3', '1969'), ('later track', 'y3', '2003'),
                      ('unknown pressing', 'y5', '0'), ('bad master', 'y4', '1990'),
                      ('no year', 'y6', '0'), ('no album', 'nope', '1977'))
              AS v(name, release_id, year)
         CROSS JOIN LATERAL (SELECT v.name, v.release_id, $1::int AS friend_id, v.year) t`,
      [owner],
    );
    expect(Object.fromEntries(rows.map((r) => [r.name, r.y]))).toEqual({
      reissue: 1958, // Latin Kick, pressed 2024
      "earlier track": 1950, // keeps its own earlier year, where trackYearSql gives 1958
      compilation: 1969, // keeps its own earlier year on a 1974 original
      "later track": 1974, // a later track year falls back to the album's
      "unknown pressing": 1944,
      "bad master": 1990,
      "no year": null,
      "no album": 1977,
    });
  });

  dbTest("the year sort can use the library's expression index", async () => {
    const plan = await withDbTransaction(async (db) => {
      await db.query("SET LOCAL enable_seqscan = off");
      const { rows } = await db.query<{ "QUERY PLAN": string }>(
        `EXPLAIN SELECT a.release_id FROM albums a WHERE a.friend_id = $1
          ORDER BY ${albumYearSql("a")} ASC LIMIT 20`,
        [owner],
      );
      return rows.map((r) => r["QUERY PLAN"]).join("\n");
    });
    expect(plan).toContain("albums_friend_effective_year_idx");
  });
});
