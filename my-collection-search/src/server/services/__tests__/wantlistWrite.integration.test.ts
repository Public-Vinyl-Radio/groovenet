/**
 * Adding to and removing from the wantlist from Groovenet (#1416) against a
 * real Postgres, with the Discogs PUT and DELETE mocked (nothing here may reach
 * a real account). The point: after an add or a remove, a wantlist sync of the
 * same state changes no row, so the next import never flip-flops. Run with
 * `just db-test wantlistWrite`; CI runs it too.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiscogsRelease } from "@groovenet/contracts";
import { dbPool, dbQuery, withDbTransaction } from "@/lib/serverDb";
import { albumOwnershipRepository } from "@/server/repositories/albumOwnershipRepository";
import { friendRepository } from "@/server/repositories/friendRepository";
import { trackRepository } from "@/server/repositories/trackRepository";
import { discogsReleaseToAlbum, upsertAlbum } from "@/server/services/albumUpsertService";
import { extractTracksFromAlbum } from "@/server/services/discogsManifestService";
import {
  addToWantlist,
  removeFromWantlist,
  type WantlistWriteDeps,
} from "@/server/services/wantlistWriteService";

const dbTest = it.skipIf(process.env.RUN_DB_TESTS !== "1");
const USERNAME = "1416-wantlist";
const OTHER = "1416-friend";
const DATE_ADDED = "2026-12-06T16:30:00.000Z";
let friendId = 0;
let otherId = 0;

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
async function ingest(id: string, owner: string, ownerId: number, ownership?: "wanted") {
  const r = release(id);
  for (const track of extractTracksFromAlbum(r, owner)) {
    await trackRepository.upsertDiscogsTrackByTrackIdUsername(track, ownerId);
  }
  await withDbTransaction((client) =>
    upsertAlbum(
      client,
      { ...discogsReleaseToAlbum(r, ownerId), ownership },
      { preserveManualFields: true },
    ),
  );
}

const putWant = vi.fn();
const deleteWant = vi.fn();
let importFails = false;

const deps = (): WantlistWriteDeps => ({
  accountUsername: () => USERNAME,
  ensureFriendId: (username) => friendRepository.ensureIdByUsername(username),
  ownership: albumOwnershipRepository,
  putWant,
  deleteWant,
  importRelease: async (_username, releaseId) => {
    if (importFails) throw new Error("release fetch failed");
    await ingest(releaseId, USERNAME, friendId, "wanted");
    return { trackFailures: 0 };
  },
  rememberWant: () => {},
  logExploration: async () => true,
});

const sync = (collection: string[], wants: string[], notes = "") =>
  withDbTransaction((client) =>
    albumOwnershipRepository.syncOwnership(
      client,
      friendId,
      collection,
      wants.map((release_id) => ({ release_id, date_added: DATE_ADDED, notes, rating: 0 })),
    ),
  );

/** Every column plus xmin, so "changes no row" is provable. */
async function snapshot(id = friendId) {
  const { rows } = await dbQuery(
    `SELECT a.*, xmin::text AS version FROM albums a WHERE friend_id = $1 ORDER BY release_id`,
    [id],
  );
  return rows;
}

const ownershipOf = async (releaseId: string, id = friendId) =>
  (
    await dbQuery<{ ownership: string }>(
      "SELECT ownership FROM albums WHERE friend_id = $1 AND release_id = $2",
      [id, releaseId],
    )
  ).rows[0]?.ownership ?? null;

async function cleanup() {
  for (const name of [USERNAME, OTHER]) {
    await dbQuery("DELETE FROM tracks WHERE username = $1", [name]);
    await dbQuery(
      "DELETE FROM albums WHERE friend_id IN (SELECT id FROM friends WHERE username = $1)",
      [name],
    );
    await dbQuery("DELETE FROM friends WHERE username = $1", [name]);
  }
}

beforeAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  await cleanup();
  friendId = await friendRepository.ensureIdByUsername(USERNAME);
  otherId = await friendRepository.ensureIdByUsername(OTHER);
});

afterAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  await cleanup();
  await dbPool.end();
});

beforeEach(async () => {
  putWant.mockReset().mockResolvedValue({ date_added: DATE_ADDED });
  deleteWant.mockReset().mockResolvedValue({ removed: true });
  importFails = false;
  if (process.env.RUN_DB_TESTS !== "1") return;
  await dbQuery("DELETE FROM tracks WHERE username = ANY($1)", [[USERNAME, OTHER]]);
  await dbQuery("DELETE FROM albums WHERE friend_id = ANY($1)", [[friendId, otherId]]);
});

describe("wantlist writes then a wantlist sync (#1416)", () => {
  dbTest("add → wanted, remove → passed, and a sync of the same state changes no row", async () => {
    const added = await addToWantlist("9001", { notes: "first press" }, deps());
    expect(added).toMatchObject({
      kind: "ok",
      response: { outcome: "added", ownership: "wanted" },
    });
    expect(putWant).toHaveBeenCalledWith(USERNAME, "9001", { notes: "first press" });
    const afterAdd = await snapshot();
    expect(afterAdd).toHaveLength(1);
    expect(afterAdd[0]).toMatchObject({
      ownership: "wanted",
      album_notes: "first press",
      discogs_want_notes: "first press",
      discogs_want_rating: 0,
      passed_at: null,
    });
    expect(new Date(afterAdd[0].wanted_at).toISOString()).toBe(DATE_ADDED);

    // The import that follows reads the same want from Discogs and agrees.
    expect(await sync([], ["9001"], "first press")).toEqual({
      wanted: 0,
      promoted: 0,
      passed: 0,
      notes: 0,
      ratings: 0,
    });
    expect(await snapshot()).toEqual(afterAdd);

    // Doing it twice is safe.
    expect(await addToWantlist("9001", {}, deps())).toMatchObject({
      response: { outcome: "unchanged" },
    });
    expect(await snapshot()).toEqual(afterAdd);

    const removed = await removeFromWantlist("9001", {}, deps());
    expect(removed).toMatchObject({
      kind: "ok",
      response: { outcome: "removed", ownership: "passed" },
    });
    const afterRemove = await snapshot();
    expect(afterRemove[0]).toMatchObject({ ownership: "passed", album_notes: "first press" });
    expect(afterRemove[0].passed_at).not.toBeNull();

    // The import that follows no longer finds the want, and agrees.
    expect(await sync([], [])).toMatchObject({ wanted: 0, passed: 0, promoted: 0 });
    expect(await snapshot()).toEqual(afterRemove);

    // Removing again is a no-op.
    expect(await removeFromWantlist("9001", {}, deps())).toMatchObject({
      response: { outcome: "unchanged", ownership: "passed" },
    });
    expect(await snapshot()).toEqual(afterRemove);
  });

  dbTest("a passed album comes back as wanted, and a sync agrees", async () => {
    await addToWantlist("9002", {}, deps());
    await removeFromWantlist("9002", {}, deps());
    expect(await ownershipOf("9002")).toBe("passed");

    const restored = await addToWantlist("9002", {}, deps());
    expect(restored).toMatchObject({ response: { outcome: "restored", ownership: "wanted" } });
    const after = await snapshot();
    expect(after[0].passed_at).toBeNull();
    expect(await sync([], ["9002"])).toMatchObject({ wanted: 0, passed: 0 });
    expect(await snapshot()).toEqual(after);
  });

  dbTest("an owned album is rejected before Discogs is called", async () => {
    await ingest("9003", USERNAME, friendId);
    expect(await addToWantlist("9003", {}, deps())).toEqual({ kind: "owned" });
    expect(putWant).not.toHaveBeenCalled();
    expect(await ownershipOf("9003")).toBe("owned");
    // Removing the want of an owned record never changes the album.
    expect(await removeFromWantlist("9003", {}, deps())).toMatchObject({
      response: { outcome: "unchanged", ownership: "owned" },
    });
  });

  dbTest(
    "a good PUT with a failed ingest says so and leaves the import to pick it up",
    async () => {
      importFails = true;
      const result = await addToWantlist("9004", {}, deps());
      expect(result).toEqual({
        kind: "ok",
        response: {
          release_id: "9004",
          outcome: "not_imported",
          ownership: null,
          error: "release fetch failed",
        },
      });
      expect(await snapshot()).toEqual([]);
      // The next import ingests it as a want; the sync then agrees.
      await ingest("9004", USERNAME, friendId, "wanted");
      expect(await sync([], ["9004"])).toMatchObject({ wanted: 1 });
      expect(await ownershipOf("9004")).toBe("wanted");
    },
  );

  dbTest("a Discogs refusal changes nothing", async () => {
    putWant.mockRejectedValue(Object.assign(new Error("HTTP 404"), { status: 404 }));
    expect(await addToWantlist("9005", {}, deps())).toMatchObject({ kind: "discogs_error" });
    expect(await snapshot()).toEqual([]);
    await ingest("9006", USERNAME, friendId, "wanted");
    const before = await snapshot();
    deleteWant.mockRejectedValue(Object.assign(new Error("HTTP 500"), { status: 500 }));
    expect(await removeFromWantlist("9006", {}, deps())).toMatchObject({ kind: "discogs_error" });
    expect(await snapshot()).toEqual(before);
  });

  dbTest(
    "only the owner's album moves; a friend's row for the same release is untouched",
    async () => {
      await ingest("9007", OTHER, otherId);
      const friendBefore = await snapshot(otherId);
      await addToWantlist("9007", {}, deps());
      await removeFromWantlist("9007", {}, deps());
      expect(await snapshot(otherId)).toEqual(friendBefore);
      expect(await ownershipOf("9007")).toBe("passed");
      expect(await ownershipOf("9007", otherId)).toBe("owned");
    },
  );
});
