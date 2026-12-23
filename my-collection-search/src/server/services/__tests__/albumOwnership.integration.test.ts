/**
 * Album ownership and the wantlist sync (#1384) against a real Postgres: every
 * sync rule, notes and rating precedence, idempotency, the collection cleanup
 * never deleting a wanted or passed album, the Albums ownership filter, the
 * tracks' `album_ownership` and the per-library setting. A mocked driver would
 * accept the `UPDATE … FROM albums old` and `unnest` casts either way.
 * Run with `just db-test discogsImport`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DiscogsRelease } from "@groovenet/contracts";
import { dbPool, dbQuery, withDbTransaction } from "@/lib/serverDb";
import {
  albumOwnershipRepository,
  type WantlistEntry,
} from "@/server/repositories/albumOwnershipRepository";
import { albumRepository } from "@/server/repositories/albumRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import { librarySettingsRepository } from "@/server/repositories/librarySettingsRepository";
import { trackGenresSelectSql } from "@/server/repositories/trackGenreRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import { homeRepository } from "@/server/repositories/homeRepository";
import { recordCareQueueRepository } from "@/server/repositories/recordCareQueueRepository";
import { householdOwnerId } from "@/test/householdOwnerId";
import { albumApiService } from "@/server/services/albumApiService";
import { discogsReleaseToAlbum, upsertAlbum } from "@/server/services/albumUpsertService";
import { cleanupDiscogsReleases } from "@/server/services/discogsCleanupService";
import { extractTracksFromAlbum } from "@/server/services/discogsManifestService";

const dbTest = it.skipIf(process.env.RUN_DB_TESTS !== "1");
const USERNAME = "1384-wantlist";
let friendId = 0;

const release = (id: string) =>
  ({
    id,
    title: `Album ${id}`,
    artists_sort: "Example Artist",
    genres: ["Jazz"],
    styles: [],
    uri: `https://www.discogs.com/release/${id}`,
    tracklist: [{ position: "A1", title: `Track ${id}`, duration: "3:00" }],
  }) as unknown as DiscogsRelease;

/** What the import's ingest does for one release: tracks, then the album. */
async function ingest(id: string, ownership?: "wanted") {
  const r = release(id);
  for (const track of extractTracksFromAlbum(r, USERNAME)) {
    await trackRepository.upsertDiscogsTrackByTrackIdUsername(track, friendId);
  }
  await withDbTransaction((client) =>
    upsertAlbum(
      client,
      { ...discogsReleaseToAlbum(r, friendId), ownership },
      {
        preserveManualFields: true,
      },
    ),
  );
}

const want = (release_id: string, extra: Partial<WantlistEntry> = {}): WantlistEntry => ({
  release_id,
  date_added: "2026-03-14T16:30:00.000Z",
  notes: "",
  rating: 0,
  ...extra,
});

const sync = (collection: string[], wants: WantlistEntry[]) =>
  withDbTransaction((client) =>
    albumOwnershipRepository.syncOwnership(client, friendId, collection, wants),
  );

type Row = {
  release_id: string;
  ownership: string;
  wanted_at: Date | null;
  passed_at: Date | null;
  album_notes: string | null;
  album_rating: number | null;
};

async function rows(): Promise<Record<string, Row>> {
  const { rows } = await dbQuery<Row>(
    `SELECT release_id, ownership, wanted_at, passed_at, album_notes, album_rating
     FROM albums WHERE friend_id = $1 ORDER BY release_id`,
    [friendId],
  );
  return Object.fromEntries(rows.map((r) => [r.release_id, r]));
}

/** Everything about the library's albums, to prove a re-run changes nothing. */
async function snapshot() {
  const { rows } = await dbQuery(
    `SELECT a.*, xmin::text AS version FROM albums a WHERE friend_id = $1 ORDER BY release_id`,
    [friendId],
  );
  return rows;
}

async function cleanup() {
  await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
  await dbQuery(
    "DELETE FROM albums WHERE friend_id IN (SELECT id FROM friends WHERE username = $1)",
    [USERNAME],
  );
  await dbQuery("DELETE FROM friends WHERE username = $1", [USERNAME]);
}

beforeAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  await cleanup();
  friendId = await friendRepository.ensureIdByUsername(USERNAME);
});

afterAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  await cleanup();
  await dbPool.end();
});

describe("ownership sync rules (#1384)", () => {
  beforeEach(async () => {
    if (process.env.RUN_DB_TESTS !== "1") return;
    await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
    await dbQuery("DELETE FROM albums WHERE friend_id = $1", [friendId]);
  });

  dbTest("existing albums stay owned; a want comes in as wanted, with its date", async () => {
    await ingest("1");
    await ingest("2");
    await ingest("10", "wanted");
    expect((await rows())["10"]).toMatchObject({ ownership: "wanted", wanted_at: null });

    const counts = await sync(["1", "2"], [want("2"), want("10")]);

    // A want with no note or rating changes nothing anyone sees, so it isn't counted.
    expect(counts).toEqual({ wanted: 1, promoted: 0, passed: 0, notes: 0, ratings: 0 });
    const after = await rows();
    expect(after["1"].ownership).toBe("owned");
    // In both: the collection wins.
    expect(after["2"]).toMatchObject({ ownership: "owned", wanted_at: null });
    expect(after["10"]).toMatchObject({ ownership: "wanted", passed_at: null });
    expect(after["10"].wanted_at?.toISOString()).toBe("2026-03-14T16:30:00.000Z");
  });

  dbTest("a second sync with the same data changes no row", async () => {
    await ingest("1");
    await ingest("10", "wanted");
    await ingest("11", "wanted");
    const wants = [want("10", { notes: "try it", rating: 4 }), want("11", { date_added: null })];
    await sync(["1"], wants);
    const before = await snapshot();

    expect(await sync(["1"], wants)).toEqual({
      wanted: 0,
      promoted: 0,
      passed: 0,
      notes: 0,
      ratings: 0,
    });
    expect(await snapshot()).toEqual(before);
  });

  dbTest("a removed want is passed, kept, and wanted again when re-added", async () => {
    await ingest("10", "wanted");
    await sync([], [want("10")]);

    expect(await sync([], [])).toMatchObject({ passed: 1 });
    const passed = (await rows())["10"];
    expect(passed.ownership).toBe("passed");
    expect(passed.passed_at).toBeInstanceOf(Date);

    expect(await sync([], [])).toMatchObject({ passed: 0 });

    expect(await sync([], [want("10")])).toMatchObject({ wanted: 1 });
    expect((await rows())["10"]).toMatchObject({ ownership: "wanted", passed_at: null });
  });

  dbTest("a bought want, or a bought passed album, is promoted to owned", async () => {
    await ingest("10", "wanted");
    await ingest("11", "wanted");
    await sync([], [want("10"), want("11")]);
    await sync([], [want("10")]);
    expect((await rows())["11"].ownership).toBe("passed");

    expect(await sync(["10", "11"], [want("10")])).toMatchObject({ promoted: 2, wanted: 0 });
    const after = await rows();
    expect(after["10"].ownership).toBe("owned");
    expect(after["11"]).toMatchObject({ ownership: "owned", passed_at: null });
  });

  dbTest("a record sold but still on the wantlist is wanted", async () => {
    await ingest("1");
    expect(await sync([], [want("1")])).toMatchObject({ wanted: 1 });
    expect((await rows())["1"].ownership).toBe("wanted");
  });
});

describe("want notes and rating (#1384)", () => {
  beforeEach(async () => {
    if (process.env.RUN_DB_TESTS !== "1") return;
    await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
    await dbQuery("DELETE FROM albums WHERE friend_id = $1", [friendId]);
  });

  dbTest("are imported, follow Discogs, and never overwrite an owner's edit", async () => {
    await ingest("10", "wanted");
    expect(await sync([], [want("10", { notes: "N1", rating: 4 })])).toMatchObject({
      notes: 1,
      ratings: 1,
    });
    expect((await rows())["10"]).toMatchObject({ album_notes: "N1", album_rating: 4 });

    // Still Discogs' values: a change on Discogs comes through.
    await sync([], [want("10", { notes: "N2", rating: 3 })]);
    expect((await rows())["10"]).toMatchObject({ album_notes: "N2", album_rating: 3 });

    // The owner edits the notes in Groovenet, and clears the rating.
    await albumRepository.updateAlbumFields(dbPool, {
      release_id: "10",
      friend_id: friendId,
      album_notes: "mine",
      album_rating: 0,
    });
    expect(await sync([], [want("10", { notes: "N3", rating: 5 })])).toMatchObject({
      notes: 0,
      ratings: 0,
    });
    expect((await rows())["10"]).toMatchObject({ album_notes: "mine", album_rating: 0 });
  });

  dbTest("keep notes an album already had before its first import", async () => {
    await ingest("1");
    await albumRepository.updateAlbumFields(dbPool, {
      release_id: "1",
      friend_id: friendId,
      album_notes: "kept from when I owned it",
      album_rating: 2,
    });
    await sync([], [want("1", { notes: "from Discogs", rating: 5 })]);
    expect((await rows())["1"]).toMatchObject({
      ownership: "wanted",
      album_notes: "kept from when I owned it",
      album_rating: 2,
    });
  });

  dbTest("leave an owned album's notes alone even when it is also wanted", async () => {
    await ingest("2");
    await sync(["2"], [want("2", { notes: "from the want", rating: 5 })]);
    expect((await rows())["2"]).toMatchObject({ ownership: "owned", album_notes: null });
  });
});

describe("collection cleanup (#1384)", () => {
  dbTest("never deletes a wanted or passed album or its tracks", async () => {
    await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
    await dbQuery("DELETE FROM albums WHERE friend_id = $1", [friendId]);
    await ingest("1");
    await ingest("10", "wanted");
    await ingest("11", "wanted");
    await sync(["1"], [want("10"), want("11")]);
    await sync(["1"], [want("10")]);

    const result = await cleanupDiscogsReleases(USERNAME, ["1", "10", "11"]);

    expect(result).toMatchObject({ deletedAlbumsCount: 1, deletedTracksCount: 1 });
    expect(result.keptReleaseIds.sort()).toEqual(["10", "11"]);
    expect(Object.keys(await rows())).toEqual(["10", "11"]);
    const { rows: tracks } = await dbQuery<{ release_id: string }>(
      "SELECT release_id FROM tracks WHERE friend_id = $1 ORDER BY release_id",
      [friendId],
    );
    expect(tracks.map((t) => t.release_id)).toEqual(["10", "11"]);
    // Even called directly, the delete leaves non-owned albums alone.
    expect(await albumRepository.deleteAlbumsByFriendAndReleaseIds(friendId, ["10"])).toBe(0);
  });
});

describe("reads (#1384)", () => {
  beforeAll(async () => {
    if (process.env.RUN_DB_TESTS !== "1") return;
    await dbQuery("DELETE FROM tracks WHERE username = $1", [USERNAME]);
    await dbQuery("DELETE FROM albums WHERE friend_id = $1", [friendId]);
    await ingest("1");
    await ingest("10", "wanted");
    await ingest("11", "wanted");
    await sync(["1"], [want("10"), want("11")]);
    await sync(["1"], [want("10")]);
  });

  const search = async (ownership?: ("owned" | "wanted" | "passed")[]) =>
    (
      await albumApiService.searchAlbums({
        q: "",
        limit: 20,
        offset: 0,
        friendId: String(friendId),
        sort: "title:asc",
        ownership,
      })
    ).hits.map((h) => [h.release_id, h.ownership]);

  dbTest("Albums shows owned and wanted by default, passed only when asked", async () => {
    expect(await search()).toEqual([
      ["1", "owned"],
      ["10", "wanted"],
    ]);
    expect(await search(["passed"])).toEqual([["11", "passed"]]);
    expect(await search(["owned"])).toEqual([["1", "owned"]]);
    expect((await search(["owned", "wanted", "passed"])).length).toBe(3);
  });

  dbTest(
    "only the owned release counts as shelf stock or appears in chores and missing IDs",
    async () => {
      expect(await homeRepository.counts(friendId, await householdOwnerId())).toMatchObject({
        albums: 1,
        tracks: 1,
      });
      expect(
        (await friendRepository.listFriendsWithReleaseCounts()).find((f) => f.id === friendId)
          ?.release_count,
      ).toBe(1);
      const queue = await recordCareQueueRepository.queue(
        friendId,
        "2026-03",
        "UTC",
        new Date(),
        null,
        0,
        [],
      );
      expect(queue.items.map((item) => item.release_id)).toEqual(["1"]);
      expect((await recordCareQueueRepository.history(friendId, new Date(), "UTC")).total).toBe(1);
      const result = await albumApiService.searchAlbums({
        q: "",
        limit: 20,
        offset: 0,
        friendId: String(friendId),
        sort: "title:asc",
        missingLibraryIdentifier: true,
      });
      expect(result.hits.map((album) => album.release_id)).toEqual(["1"]);
    },
  );

  dbTest("tracks carry their album's ownership", async () => {
    const { rows } = await dbQuery<{ release_id: string; album_ownership: string | null }>(
      `SELECT t.release_id, ${trackGenresSelectSql("t")} FROM tracks t
       WHERE t.friend_id = $1 ORDER BY t.release_id`,
      [friendId],
    );
    expect(rows.map((r) => [r.release_id, r.album_ownership])).toEqual([
      ["1", "owned"],
      ["10", "wanted"],
      ["11", "passed"],
    ]);
  });
});

describe("library settings (#1384)", () => {
  dbTest("are off until switched on, per library, and listed with the libraries", async () => {
    expect(await librarySettingsRepository.isWantlistImportEnabled(USERNAME)).toBe(false);
    expect(await librarySettingsRepository.get(friendId)).toEqual({
      friend_id: friendId,
      import_wantlist: false,
      track_market: false,
      bandcamp_lookup: false,
    });
    expect(await librarySettingsRepository.update(friendId, { import_wantlist: true })).toEqual({
      friend_id: friendId,
      import_wantlist: true,
      track_market: false,
      bandcamp_lookup: false,
    });
    expect(await librarySettingsRepository.isWantlistImportEnabled(USERNAME)).toBe(true);
    const listed = (await friendRepository.listFriendsWithReleaseCounts()).find(
      (f) => f.id === friendId,
    );
    expect(listed?.import_wantlist).toBe(true);
    expect(await librarySettingsRepository.update(friendId, { import_wantlist: false })).toEqual({
      friend_id: friendId,
      import_wantlist: false,
      track_market: false,
      bandcamp_lookup: false,
    });
    expect(await librarySettingsRepository.update(2_000_000_000, { import_wantlist: true })).toBe(
      null,
    );
  });
});
