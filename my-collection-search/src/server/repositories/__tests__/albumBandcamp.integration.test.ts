/**
 * The Bandcamp lookup's tables against a real Postgres (#1397): the claim that
 * keeps two lookups of one album apart, the due list (setting on, wanted only,
 * failures wait), a saved result read back, confirm and reject (a rejected URL
 * is listed and the result cleared), the badge query and the cascade on delete.
 * Run with `just db-test albumBandcamp`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { albumBandcampRepository as repo, type BandcampResult } from "../albumBandcampRepository";
import { librarySettingsRepository } from "../librarySettingsRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const PREFIX = "bc1397-";
const id = (n: string) => `${PREFIX}${n}`;
const URL_A = "https://band.bandcamp.com/album/a";
let friend = 0;
let otherFriend = 0;

const result = (over: Partial<BandcampResult> = {}): BandcampResult => ({
  status: "matched",
  confirmed: false,
  url: URL_A,
  title: "A",
  artist: "Band",
  label: "Label",
  packages_known: true,
  vinyl: [
    {
      title: "Black",
      format: "Vinyl LP",
      price: 20,
      currency: "USD",
      sold_out: false,
      quantity: 4,
    },
  ],
  digital: { available: true, price: 7, currency: "USD", free: false },
  ...over,
});

async function addAlbum(release: string, friendId: number, ownership: string) {
  await dbQuery(
    `INSERT INTO albums (release_id, friend_id, title, artist, ownership)
     VALUES ($1, $2, $3, 'Band', $4)`,
    [release, friendId, `Title ${release}`, ownership],
  );
}

beforeAll(async () => {
  if (!enabled) return;
  const upsert = (name: string) =>
    dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ($1) ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id",
      [name],
    );
  friend = (await upsert(`${PREFIX}on`)).rows[0].id;
  otherFriend = (await upsert(`${PREFIX}off`)).rows[0].id;
  await librarySettingsRepository.update(friend, { bandcamp_lookup: true });
  await librarySettingsRepository.update(otherFriend, { bandcamp_lookup: false });
  await addAlbum(id("a"), friend, "wanted");
  await addAlbum(id("b"), friend, "wanted");
  await addAlbum(id("owned"), friend, "owned");
  await addAlbum(id("off"), otherFriend, "wanted");
});

afterAll(async () => {
  if (!enabled) return;
  await dbQuery("DELETE FROM albums WHERE release_id LIKE $1", [`${PREFIX}%`]);
  await dbQuery("DELETE FROM friends WHERE username LIKE $1", [`${PREFIX}%`]);
  await dbPool.end();
});

describe("album Bandcamp repository (#1397)", () => {
  dbTest("targets only a wanted album, and reads no tracks when there are none", async () => {
    expect(await repo.getTarget(id("a"), friend)).toMatchObject({
      release_id: id("a"),
      artist: "Band",
      credits: [],
      tracks: [],
      confirmed_url: null,
    });
    expect(await repo.getTarget(id("owned"), friend)).toBeNull();
  });

  dbTest(
    "reads the credited artists in order, following merges, skipping placeholders",
    async () => {
      const release = id("credits");
      await addAlbum(release, friend, "wanted");
      const albumId = (
        await dbQuery<{ id: number }>(
          "SELECT id FROM albums WHERE release_id = $1 AND friend_id = $2",
          [release, friend],
        )
      ).rows[0].id;
      const artist = async (name: string, extra = "", placeholder = false) =>
        (
          await dbQuery<{ id: number }>(
            `INSERT INTO artists (name, sort_name, slug, is_placeholder${extra ? ", merged_into" : ""})
           VALUES ($1, $1, $2, $3${extra ? ", $4" : ""}) RETURNING id`,
            extra
              ? [name, `${PREFIX}${name}`, placeholder, extra]
              : [name, `${PREFIX}${name}`, placeholder],
          )
        ).rows[0].id;
      const canonical = await artist("Frente Cumbiero");
      const duplicate = await artist("Frente Cumbiero dup", String(canonical));
      const second = await artist("Mad Professor");
      const placeholder = await artist("Unknown", "", true);
      const credit = (artistId: number, position: number) =>
        dbQuery(
          `INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source)
         VALUES ($1, $2, 'primary', $3, 'x', 'manual')`,
          [albumId, artistId, position],
        );
      await credit(second, 1);
      await credit(duplicate, 0);
      await credit(placeholder, 2);
      expect((await repo.getTarget(release, friend))?.credits).toEqual([
        "Frente Cumbiero",
        "Mad Professor",
      ]);
      await dbQuery("DELETE FROM albums WHERE id = $1", [albumId]);
      await dbQuery("DELETE FROM artists WHERE slug LIKE $1", [`${PREFIX}%`]);
    },
  );

  dbTest("lists wanted albums of libraries with the lookup on, never looked up first", async () => {
    const due = (await repo.listDue(7, 100)).filter((r) => r.release_id.startsWith(PREFIX));
    expect(due.map((r) => r.release_id).sort()).toEqual([id("a"), id("b")]);
  });

  dbTest("claims once, and a second claim finds a live run", async () => {
    expect(await repo.claimRefresh(id("a"), friend)).toBe(true);
    expect(await repo.claimRefresh(id("a"), friend)).toBe(false);
    expect((await repo.getRow(id("a"), friend))?.refreshing).toBe(true);
    const due = (await repo.listDue(7, 100)).map((r) => r.release_id);
    expect(due).not.toContain(id("a"));
    await repo.releaseClaim(id("a"), friend);
    expect((await repo.getRow(id("a"), friend))?.refreshing).toBe(false);
  });

  dbTest("saves a result and reads it back, clearing the claim and a failure", async () => {
    await repo.markFailed(id("a"), friend, "boom");
    expect((await repo.getRow(id("a"), friend))?.failed).toBe(true);
    expect((await repo.listDue(7, 100)).map((r) => r.release_id)).not.toContain(id("a"));
    await repo.saveResult(id("a"), friend, result());
    const row = await repo.getRow(id("a"), friend);
    expect(row).toMatchObject({
      status: "matched",
      url: URL_A,
      failed: false,
      refreshing: false,
      vinyl_in_stock: true,
    });
    expect(row?.vinyl[0]).toMatchObject({ price: 20, quantity: 4 });
    expect(row?.digital).toMatchObject({ price: 7 });
    expect(row?.checked_at).toBeInstanceOf(Date);
    // Fresh now: not due again for a week.
    expect((await repo.listDue(7, 100)).map((r) => r.release_id)).not.toContain(id("a"));
  });

  dbTest("the badge needs a matched result with an LP in stock and the setting on", async () => {
    const refs = [
      { release_id: id("a"), friend_id: friend },
      { release_id: id("b"), friend_id: friend },
    ];
    expect(await repo.getBadges(refs)).toEqual(new Set([`${id("a")}:${friend}`]));
    await repo.saveResult(
      id("b"),
      friend,
      result({ vinyl: [{ ...result().vinyl[0], sold_out: true, quantity: 0 }] }),
    );
    expect((await repo.getBadges(refs)).has(`${id("b")}:${friend}`)).toBe(false);
    await repo.saveResult(id("off"), otherFriend, result());
    expect((await repo.getBadges([{ release_id: id("off"), friend_id: otherFriend }])).size).toBe(
      0,
    );
    expect((await repo.getBadges([])).size).toBe(0);
  });

  dbTest("confirm sticks and the target then reads the confirmed page", async () => {
    await repo.saveResult(id("b"), friend, result({ status: "possible" }));
    expect(await repo.confirm(id("b"), friend)).toBe(true);
    expect(await repo.getRow(id("b"), friend)).toMatchObject({
      status: "matched",
      confirmed: true,
    });
    expect((await repo.getTarget(id("b"), friend))?.confirmed_url).toBe(URL_A);
    expect(await repo.confirm(id("missing"), friend)).toBe(false);
  });

  dbTest("reject lists the URL in canonical form and clears the result", async () => {
    expect(await repo.reject(id("b"), friend)).toBe(true);
    expect(await repo.listRejected(id("b"), friend)).toEqual(
      new Set(["band.bandcamp.com/album/a"]),
    );
    expect(await repo.getRow(id("b"), friend)).toMatchObject({
      status: "none",
      url: null,
      confirmed: false,
      vinyl: [],
      digital: null,
      vinyl_in_stock: false,
    });
    expect((await repo.getTarget(id("b"), friend))?.confirmed_url).toBeNull();
    // Nothing left to reject, and rejecting twice keeps one row.
    expect(await repo.reject(id("b"), friend)).toBe(false);
    expect((await repo.listRejected(id("a"), friend)).size).toBe(0);
  });

  dbTest("the rows go with the album", async () => {
    await dbQuery("DELETE FROM albums WHERE release_id = $1 AND friend_id = $2", [id("b"), friend]);
    const left = await dbQuery(
      "SELECT 1 FROM album_bandcamp WHERE release_id = $1 UNION ALL SELECT 1 FROM album_bandcamp_rejections WHERE release_id = $1",
      [id("b")],
    );
    expect(left.rows).toHaveLength(0);
  });
});
