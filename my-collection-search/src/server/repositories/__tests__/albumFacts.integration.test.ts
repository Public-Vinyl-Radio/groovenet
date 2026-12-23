/**
 * "About this record" storage against a real Postgres (#1331): the facts
 * tables, the idempotent write, the master-year queue the backfill works
 * through, the artist links (reconciled, merged, placeholder, per library) and
 * the read service on top. Run with `just db-test albumFacts` against a
 * throwaway database; CI runs it after the migration test.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery, withDbTransaction } from "@/lib/serverDb";
import { parseReleaseFacts, releaseFactsHash } from "@/lib/discogs/releaseFacts";
import abraxas from "@/lib/discogs/__tests__/fixtures/release_abraxas.json";
import brazilia from "@/lib/discogs/__tests__/fixtures/release_brazilia.json";
import empty from "@/lib/discogs/__tests__/fixtures/release_empty.json";
import { AlbumFactsRepository } from "../albumFactsRepository";
import { getAlbumAbout } from "@/server/services/albumAboutService";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);
const repo = new AlbumFactsRepository();

const OWNER = "facts-1331-owner";
const FRIEND = "facts-1331-friend";
const ABRAXAS = String(abraxas.id);
const BRAZILIA = String(brazilia.id);
const EMPTY = String(empty.id);
// Discogs ids in the Abraxas fixture: Santana (album artist and arranger), Mati Klarwein (artwork).
const SANTANA = 30724;
const KLARWEIN = 365399;
const BROWN = 253469;

let owner = 0;
let friend = 0;

async function friendId(username: string): Promise<number> {
  const { rows } = await dbQuery<{ id: number }>(
    "INSERT INTO friends (username) VALUES ($1) ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id",
    [username],
  );
  return rows[0].id;
}

async function album(releaseId: string, friendIdValue: number, title: string): Promise<number> {
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO albums (release_id, friend_id, title, artist) VALUES ($1, $2, $3, 'A') RETURNING id`,
    [releaseId, friendIdValue, title],
  );
  return rows[0].id;
}

async function artist(
  name: string,
  discogsId: number | null,
  extra: { placeholder?: boolean } = {},
) {
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO artists (name, sort_name, slug, discogs_artist_id, is_placeholder)
     VALUES ($1, $1, $2, $3, $4) RETURNING id`,
    [
      name,
      `${name.toLowerCase().replace(/\W+/g, "-")}-1331`,
      discogsId,
      extra.placeholder ?? false,
    ],
  );
  return rows[0].id;
}

async function cleanup() {
  await dbQuery("DELETE FROM discogs_masters WHERE master_id IN (31598, 99001, 99002)");
  await dbQuery(
    "DELETE FROM albums WHERE friend_id IN (SELECT id FROM friends WHERE username = ANY($1))",
    [[OWNER, FRIEND]],
  );
  await dbQuery("UPDATE artists SET merged_into = NULL WHERE slug LIKE '%-1331'");
  await dbQuery("DELETE FROM artists WHERE slug LIKE '%-1331'");
  await dbQuery("DELETE FROM friends WHERE username = ANY($1)", [[OWNER, FRIEND]]);
}

const write = (releaseId: string, friendIdValue: number, release: unknown, force = false) => {
  const facts = parseReleaseFacts(release);
  return withDbTransaction((db) =>
    repo.writeFacts(db, releaseId, friendIdValue, facts, releaseFactsHash(facts), { force }),
  );
};

const count = async (table: string, albumId: number) =>
  (
    await dbQuery<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE album_id = $1`, [
      albumId,
    ])
  ).rows[0].n;

describe.skipIf(!enabled)("album facts (Postgres)", () => {
  let ownerAbraxas = 0;
  let friendAbraxas = 0;

  beforeAll(async () => {
    await cleanup();
    owner = await friendId(OWNER);
    friend = await friendId(FRIEND);
    ownerAbraxas = await album(ABRAXAS, owner, "Abraxas");
    friendAbraxas = await album(ABRAXAS, friend, "Abraxas");
    await album(BRAZILIA, owner, "Brazilia");
    await album(EMPTY, owner, "Empty");

    // Santana is reconciled and credited in the owner's library only.
    const santana = await artist("Santana", SANTANA);
    await dbQuery(
      `INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source)
       VALUES ($1, $2, 'primary', 0, 'Santana', 'discogs')`,
      [ownerAbraxas, santana],
    );
    // Klarwein was merged into a survivor credited in the owner's library.
    const survivor = await artist("Mati Klarwein Survivor", null);
    const merged = await artist("Mati Klarwein", KLARWEIN);
    await dbQuery("UPDATE artists SET merged_into = $1 WHERE id = $2", [survivor, merged]);
    await dbQuery(
      `INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source)
       VALUES ($1, $2, 'featured', 1, 'Mati', 'manual')`,
      [ownerAbraxas, survivor],
    );
    // A placeholder never links, even when credited.
    const placeholder = await artist("Placeholder", BROWN, { placeholder: true });
    await dbQuery(
      `INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source)
       VALUES ($1, $2, 'featured', 2, 'Placeholder', 'legacy')`,
      [ownerAbraxas, placeholder],
    );
  });

  afterAll(async () => {
    await cleanup();
    await dbPool.end();
  });

  dbTest("writes credits, companies and facts once, and skips an unchanged parse", async () => {
    const facts = parseReleaseFacts(abraxas);
    expect(await write(ABRAXAS, owner, abraxas)).toBe("written");
    expect(await count("album_credits", ownerAbraxas)).toBe(facts.credits.length);
    expect(await count("album_companies", ownerAbraxas)).toBe(facts.companies.length);

    expect(await write(ABRAXAS, owner, abraxas)).toBe("unchanged");
    // Forced: replaced, never duplicated.
    expect(await write(ABRAXAS, owner, abraxas, true)).toBe("written");
    expect(await count("album_credits", ownerAbraxas)).toBe(facts.credits.length);

    const { rows } = await dbQuery(
      "SELECT master_id::int AS master_id, release_year, notes_segments FROM album_release_facts WHERE album_id = $1",
      [ownerAbraxas],
    );
    expect(rows[0]).toMatchObject({ master_id: 31598, release_year: 1970 });
    expect(rows[0].notes_segments).toEqual(facts.notes_segments);

    expect(await write("no-such-release", owner, abraxas)).toBe("no_album");
    expect(await write(EMPTY, owner, empty)).toBe("written");
    expect(await count("album_credits", (await repo.getFacts(EMPTY, owner))!.albumId)).toBe(0);
  });

  dbTest("keys facts per library: a friend's copy has its own rows", async () => {
    expect(await repo.getFacts(ABRAXAS, friend)).toEqual({ albumId: friendAbraxas, facts: null });
    expect(await write(ABRAXAS, friend, abraxas)).toBe("written");
    expect(await count("album_credits", friendAbraxas)).toBe(
      await count("album_credits", ownerAbraxas),
    );
    expect(await repo.getFacts(ABRAXAS, 999_999)).toBeNull();
  });

  dbTest("queues each master once, scoped by library, resumable after a partial run", async () => {
    await write(BRAZILIA, owner, { ...brazilia, master_id: 99001 });
    expect(await repo.listMissingMasters({ friendId: owner })).toEqual(
      expect.arrayContaining([31598, 99001]),
    );
    // Shared by both libraries' Abraxas: listed once.
    const all = await repo.listMissingMasters();
    expect(all.filter((m) => m === 31598)).toHaveLength(1);
    expect(await repo.listMissingMasters({ friendId: owner, limit: 1 })).toHaveLength(1);
    expect(await repo.listMissingMasters({ masterIds: [99001] })).toEqual([99001]);

    await repo.saveMaster(31598, 1970, "found");
    await repo.saveMaster(99001, null, "not_found");
    expect(await repo.listMissingMasters({ friendId: owner })).not.toContain(31598);
    expect(await repo.listMissingMasters({ friendId: owner })).not.toContain(99001);
    await repo.saveMaster(31598, 1969, "found");
    expect((await repo.getFacts(ABRAXAS, friend))?.facts?.master_year).toBe(1969);
  });

  dbTest("links only reconciled artists credited in this library, through merges", async () => {
    const owners = await repo.linkedArtists([SANTANA, KLARWEIN, BROWN, 424242], owner);
    expect(owners.map((a) => [Number(a.discogs_artist_id), a.slug]).sort()).toEqual([
      [SANTANA, "santana-1331"],
      [KLARWEIN, "mati-klarwein-survivor-1331"],
    ]);
    expect(await repo.linkedArtists([SANTANA, KLARWEIN], friend)).toEqual([]);
  });

  dbTest("reads the whole section through the service, per library", async () => {
    await dbQuery("UPDATE discogs_masters SET year = 1970 WHERE master_id = 31598");
    const about = await getAlbumAbout(ABRAXAS, owner);
    expect(about?.parsed).toBe(true);
    expect(about?.pressing).toMatchObject({
      release_year: 1970,
      master_year: 1970,
      is_reissue: false,
    });
    const people = about!.credits.flatMap((g) => g.people);
    expect(people.find((p) => p.discogs_artist_id === SANTANA)?.artist?.slug).toBe("santana-1331");
    expect(about?.companies.map((c) => c.type)).not.toContain("Published By");
    expect(about?.notes?.text).toContain("Matte gatefold sleeve.");

    const friends = await getAlbumAbout(ABRAXAS, friend);
    expect(friends!.credits.flatMap((g) => g.people).every((p) => p.artist === null)).toBe(true);

    const none = await getAlbumAbout(EMPTY, owner);
    expect(none).toMatchObject({ parsed: true, credits: [], companies: [], notes: null });
  });

  dbTest("resolves a note's release to an album in the same library", async () => {
    await album("18302275", owner, "Abraxas (Ascap sleeve)");
    const about = await getAlbumAbout(ABRAXAS, owner);
    expect(about?.notes?.segments).toContainEqual({
      kind: "release",
      text: "Abraxas (Ascap sleeve)",
      href: `/albums/18302275?friend_id=${owner}`,
      internal: true,
    });
    const friends = await getAlbumAbout(ABRAXAS, friend);
    expect(friends?.notes?.segments.find((s) => s.kind === "release")?.internal).toBe(false);
  });

  dbTest("lists backfill candidates and drops facts with the album", async () => {
    const candidates = await repo.listBackfillCandidates(owner);
    expect(candidates.map((c) => c.release_id)).toEqual(
      expect.arrayContaining([ABRAXAS, BRAZILIA, EMPTY]),
    );
    expect(candidates.every((c) => c.username === OWNER)).toBe(true);

    await dbQuery("DELETE FROM albums WHERE id = $1", [friendAbraxas]);
    expect(await count("album_credits", friendAbraxas)).toBe(0);
    expect(await count("album_release_facts", friendAbraxas)).toBe(0);
  });
});
