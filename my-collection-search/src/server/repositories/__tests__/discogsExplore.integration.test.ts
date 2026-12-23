/**
 * The Discogs exploration cache against a real Postgres (#1418): the three
 * cache tables, `discogs_masters` shared with the year backfill (#1331/#1338),
 * and the library reads that mark results owned / wanted / passed. Discogs
 * itself is faked; nothing here leaves the machine. Run with
 * `just db-test discogsExplore`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { albumFactsRepository } from "../albumFactsRepository";
import { discogsExploreRepository as repo } from "../discogsExploreRepository";
import {
  defaultExploreDeps,
  getArtistDiscography,
  getMasterDetail,
  type ExploreDeps,
} from "@/server/services/discogsExploreService";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const PREFIX = "exp1418-";
const id = (n: string) => `${PREFIX}${n}`;
// Ids far above anything Discogs has, so a shared database is safe.
const BASE = 9_141_800_000;
const MASTER = BASE + 1;
const LISTED = BASE + 2;
const ARTIST = BASE + 3;
const LABEL = BASE + 4;
/** Albums with digit release ids, as Discogs' are, for release matching. */
const PASSED_RELEASE = String(BASE + 50);
const OTHER_RELEASE = String(BASE + 51);
const OTHER_MASTER = BASE + 52;
let friend = 0;
let other = 0;

async function addAlbum(
  release: string,
  friendId: number,
  ownership: string,
  { master, year, label }: { master?: number; year?: string; label?: string } = {},
): Promise<number> {
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO albums (release_id, friend_id, title, artist, ownership, year, label)
     VALUES ($1, $2, $3, 'A', $4, $5, $6) RETURNING id`,
    [release, friendId, `Title ${release}`, ownership, year ?? null, label ?? null],
  );
  if (master) {
    await dbQuery(
      `INSERT INTO album_release_facts (album_id, master_id, source_hash) VALUES ($1, $2, 'h')`,
      [rows[0].id, master],
    );
  }
  return rows[0].id;
}

const NOW = new Date();
const fakeDeps = (over: Partial<ExploreDeps> = {}): ExploreDeps => ({
  ...defaultExploreDeps,
  hasToken: () => true,
  now: () => NOW,
  ownerFriendId: async () => friend,
  getArtistProfile: async () => ({
    id: ARTIST,
    name: "Explorer",
    urls: ["https://x.bandcamp.com"],
  }),
  getArtistReleasesPage: async () => ({
    pagination: { page: 1, pages: 1, items: 2 },
    releases: [
      {
        id: MASTER,
        type: "master",
        main_release: 11,
        role: "Main",
        title: "Owned One",
        artist: "Explorer",
        year: 1975,
        stats: { community: { in_collection: 50, in_wantlist: 7 } },
      },
      {
        id: 4242,
        type: "release",
        role: "Main",
        title: "Single",
        format: '7", Single',
        year: 1976,
      },
    ],
  }),
  getMaster: async () => ({
    id: MASTER,
    title: "Owned One",
    year: 1975,
    artists: [{ id: ARTIST, name: "Explorer" }],
    styles: ["Afrobeat"],
    genres: ["Funk / Soul"],
    main_release: 11,
    tracklist: [{ position: "A1", title: "Song", duration: "5:00" }],
  }),
  log: () => {},
  ...over,
});

beforeAll(async () => {
  if (!enabled) return;
  const upsert = (name: string) =>
    dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ($1) ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id",
      [name],
    );
  friend = (await upsert(`${PREFIX}owner`)).rows[0].id;
  other = (await upsert(`${PREFIX}other`)).rows[0].id;
  const owned = await addAlbum(id("owned"), friend, "owned", {
    master: MASTER,
    year: "1990",
    label: "Explore Label",
  });
  await addAlbum(id("wanted"), friend, "wanted", { master: MASTER });
  await addAlbum(id("passed"), friend, "passed");
  await addAlbum(id("elsewhere"), other, "owned", { master: LISTED });
  await addAlbum(PASSED_RELEASE, friend, "passed");
  await addAlbum(OTHER_RELEASE, other, "owned", { master: OTHER_MASTER });
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO artists (name, sort_name, slug, discogs_artist_id)
     VALUES ('Explorer', 'Explorer', $1, $2) RETURNING id`,
    [id("explorer"), ARTIST],
  );
  await dbQuery(
    `INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source)
     VALUES ($1, $2, 'primary', 0, 'Explorer', 'discogs')`,
    [owned, rows[0].id],
  );
});

afterAll(async () => {
  if (!enabled) return;
  await dbQuery("DELETE FROM albums WHERE release_id LIKE $1 OR release_id = ANY($2)", [
    `${PREFIX}%`,
    [PASSED_RELEASE, OTHER_RELEASE],
  ]);
  await dbQuery("DELETE FROM artists WHERE slug LIKE $1", [`${PREFIX}%`]);
  await dbQuery("DELETE FROM friends WHERE username LIKE $1", [`${PREFIX}%`]);
  await dbQuery("DELETE FROM discogs_masters WHERE master_id >= $1", [BASE]);
  await dbQuery("DELETE FROM discogs_artist_discography WHERE artist_id >= $1", [BASE]);
  await dbQuery("DELETE FROM discogs_label_releases WHERE label_id >= $1", [BASE]);
  await dbQuery("DELETE FROM discogs_search_cache WHERE query_key LIKE $1", [`${PREFIX}%`]);
  await dbPool.end();
});

const masterRow = async (masterId: number) =>
  (
    await dbQuery<{ status: string; year: number | null; community_have: number | null }>(
      "SELECT status, year, community_have FROM discogs_masters WHERE master_id = $1",
      [masterId],
    )
  ).rows[0];

describe("Discogs exploration cache (#1418)", () => {
  dbTest("keeps a listed master out of the year until /masters is read", async () => {
    await repo.upsertListedMasters([
      {
        master_id: LISTED,
        title: "Listed",
        artist: "B",
        styles: ["Dub"],
        genres: ["Reggae"],
        thumb: null,
        community: { have: 5, want: 9 },
      },
    ]);
    expect(await masterRow(LISTED)).toEqual({ status: "listed", year: null, community_have: 5 });
    // The year backfill still asks for it.
    expect(await albumFactsRepository.listMissingMasters({ masterIds: [LISTED] })).toEqual([
      LISTED,
    ]);

    await albumFactsRepository.saveMaster(LISTED, 1979, "found");
    expect(await masterRow(LISTED)).toEqual({ status: "found", year: 1979, community_have: 5 });
    expect(await albumFactsRepository.listMissingMasters({ masterIds: [LISTED] })).toEqual([]);

    // A later listing never downgrades it, keeps counts it lacks, takes counts it has.
    await repo.upsertListedMasters([
      {
        master_id: LISTED,
        title: "Other",
        artist: null,
        styles: null,
        genres: null,
        thumb: null,
        community: { have: null, want: null },
      },
    ]);
    expect(await masterRow(LISTED)).toEqual({ status: "found", year: 1979, community_have: 5 });
    await repo.upsertListedMasters([
      {
        master_id: LISTED,
        title: "Other",
        artist: null,
        styles: null,
        genres: null,
        thumb: null,
        community: { have: 6, want: 10 },
      },
    ]);
    const row = await repo.getMaster(LISTED);
    expect(row).toMatchObject({
      title: "Listed",
      styles: ["Dub"],
      community_have: 6,
      community_want: 10,
    });
  });

  dbTest("rejects a status the year backfill would not understand", async () => {
    await expect(
      dbQuery(`INSERT INTO discogs_masters (master_id, status) VALUES ($1, 'guessed')`, [BASE + 9]),
    ).rejects.toThrow(/discogs_masters_status_check/);
  });

  dbTest("caches a discography with its profile, and marks it against one library", async () => {
    const deps = fakeDeps();
    const first = await getArtistDiscography(ARTIST, {}, deps);
    expect(first.source.cached).toBe(false);
    expect(first.artist).toEqual({
      id: ARTIST,
      name: "Explorer",
      urls: ["https://x.bandcamp.com"],
      library: { owned: 1, wanted: 0, passed: 0 },
    });
    expect(first.items.map((i) => [i.id, i.library.status, i.library.release_id])).toEqual([
      [MASTER, "owned", id("owned")],
    ]);
    expect(first.hidden).toEqual({ formats: 1, owned: 0 });

    const again = await getArtistDiscography(
      ARTIST,
      { formats: "all" },
      fakeDeps({
        getArtistReleasesPage: async () => {
          throw new Error("must come from the cache");
        },
      }),
    );
    expect(again.source.cached).toBe(true);
    expect(again.items).toHaveLength(2);
    expect(again.items[0].community).toEqual({ have: 50, want: 7 });

    const elsewhere = await getArtistDiscography(ARTIST, { friendId: other }, deps);
    expect(elsewhere.items[0].library.status).toBeNull();
    expect(elsewhere.artist.library).toEqual({ owned: 0, wanted: 0, passed: 0 });

    // A profile saved alone keeps the cached discography.
    await repo.saveArtistProfile({ id: ARTIST, name: "Renamed", urls: [] });
    const cached = await repo.getArtist(ARTIST);
    expect(cached?.items).toHaveLength(2);
    expect(cached?.profile).toEqual({ id: ARTIST, name: "Renamed", urls: [] });
  });

  dbTest("fetches a master once, storing the year the original-year rule reads", async () => {
    const result = await getMasterDetail(MASTER, {}, fakeDeps());
    expect(result).toMatchObject({
      year: 1975,
      styles: ["Afrobeat"],
      library: { status: "owned", release_id: id("owned") },
      artists: [{ id: ARTIST, library: { owned: 1, wanted: 0, passed: 0 } }],
    });
    // The owned album's pressing says 1990; its master now says 1975 (#1338).
    const { rows } = await dbQuery<{ original_year: number | null; original_year_source: string }>(
      "SELECT original_year, original_year_source FROM albums WHERE release_id = $1",
      [id("owned")],
    );
    expect(rows[0]).toEqual({ original_year: 1975, original_year_source: "master" });

    const cached = await getMasterDetail(
      MASTER,
      {},
      fakeDeps({
        getMaster: async () => {
          throw new Error("must come from the cache");
        },
      }),
    );
    expect(cached.source.cached).toBe(true);
    expect(cached.tracklist).toEqual([
      { position: "A1", title: "Song", duration: "5:00", type: "track" },
    ]);

    await repo.saveMasterVersions(MASTER, [{ id: 11, title: "Owned One" }]);
    expect((await repo.getMaster(MASTER))?.versions).toEqual([{ id: 11, title: "Owned One" }]);
    await repo.saveMasterNotFound(BASE + 8);
    expect(await masterRow(BASE + 8)).toEqual({
      status: "not_found",
      year: null,
      community_have: null,
    });
  });

  dbTest("stores label listings and searches, and drops searches past retention", async () => {
    const item = {
      release_id: 1,
      master_id: null,
      title: "T",
      artist: "A",
      year: 1999,
      format: "LP, Album",
      catno: "X1",
      thumb: null,
      community: { have: null, want: null },
    };
    await repo.saveLabel(LABEL, {
      name: "L",
      items: [item],
      total_items: 1,
      pages_fetched: 1,
      truncated: false,
    });
    expect(await repo.getLabel(LABEL)).toMatchObject({
      name: "L",
      items: [item],
      pages_fetched: 1,
    });

    const listing = { items: [], total_items: 0, pages_fetched: 1, truncated: false };
    await repo.saveSearch(id("old"), { style: "Old" }, listing);
    await dbQuery(
      "UPDATE discogs_search_cache SET fetched_at = now() - interval '91 days' WHERE query_key = $1",
      [id("old")],
    );
    await repo.saveSearch(id("new"), { style: "New" }, listing);
    expect(await repo.getSearch(id("old"))).toBeNull();
    expect(await repo.getSearch(id("new"))).toMatchObject({ pages_fetched: 1, items: [] });
  });

  dbTest("matches albums by master or release, finds masters and resolves refs", async () => {
    const matches = await repo.libraryMatches(friend, [MASTER], [Number(PASSED_RELEASE)]);
    expect(
      matches.map((m) => [m.release_id, m.friend_id === friend, m.ownership, m.master_id]).sort(),
    ).toEqual([
      [PASSED_RELEASE, true, "passed", null],
      [id("owned"), true, "owned", MASTER],
      [id("wanted"), true, "wanted", MASTER],
    ]);
    expect(await repo.libraryMatches(other, [MASTER], [Number(PASSED_RELEASE)])).toEqual([]);
    // Masters are Discogs facts, read from any library's parsed release.
    expect(await repo.mastersForReleases([Number(OTHER_RELEASE), Number(PASSED_RELEASE)])).toEqual(
      new Map([[Number(OTHER_RELEASE), OTHER_MASTER]]),
    );

    expect(await repo.findArtistDiscogsIdBySlug(id("explorer"))).toBe(ARTIST);
    expect(await repo.findArtistDiscogsIdBySlug(id("nobody"))).toBeNull();
    expect(await repo.listLibraryLabels(friend)).toEqual([
      { label: "Explore Label", release_ids: [id("owned")] },
    ]);
  });
});
