/**
 * Explore (#1438) against a real Postgres: the taste query over one library
 * (genre flag through the album taxonomy, the profile's track ratings, spins,
 * a promotion, primary Discogs artists, credits for in-genre albums only),
 * the `explore_results` upsert keyed by the generated topic_key, and the
 * passes per linked artist or label from the exploration log.
 * Run with `just db-test exploreResults`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { exploreRepository } from "../exploreRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

// Ids far above anything Discogs has, so a shared database is safe.
const BASE = 9_143_800_000;
let profile = "";
let other = "";
let friend = 0;

const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await dbQuery<T>(sql, params)).rows[0];

async function cleanup() {
  await dbQuery("DELETE FROM users WHERE name LIKE 'exp1438-%'");
  await dbQuery("DELETE FROM friends WHERE username LIKE 'exp1438-%'");
  await dbQuery("DELETE FROM artists WHERE slug LIKE 'exp1438-%'");
}

async function album(
  release: string,
  title: string,
  styles: string[],
  extra: Record<string, unknown> = {},
) {
  const row = await one<{ id: number }>(
    `INSERT INTO albums (release_id, friend_id, title, artist, styles, label, country, year, ownership, album_rating)
     VALUES ($1, $2, $3, 'A', $4::text[], $5, $6, $7, $8, $9) RETURNING id`,
    [
      release,
      friend,
      title,
      styles,
      extra.label ?? null,
      extra.country ?? null,
      extra.year ?? "1976",
      extra.ownership ?? "owned",
      extra.album_rating ?? null,
    ],
  );
  return row.id;
}

async function artist(name: string, discogsId: number | null, placeholder = false) {
  const row = await one<{ id: number }>(
    `INSERT INTO artists (name, sort_name, slug, discogs_artist_id, is_placeholder)
     VALUES ($1, $1, $2, $3, $4) RETURNING id`,
    [name, `exp1438-${name.toLowerCase().replace(/\W+/g, "-")}`, discogsId, placeholder],
  );
  return row.id;
}

beforeAll(async () => {
  if (!enabled) return;
  await cleanup();
  const { rows } = await dbQuery<{ id: string }>(
    `INSERT INTO users (name, is_owner) VALUES ('exp1438-a', false), ('exp1438-b', false) RETURNING id`,
  );
  [profile, other] = rows.map((r) => r.id);
  friend = (
    await one<{ id: number }>(
      "INSERT INTO friends (username) VALUES ('exp1438-library') RETURNING id",
    )
  ).id;

  const ebo = await artist("Ebo Taylor", BASE + 10);
  const various = await artist("Various", BASE + 11, true);
  const legacy = await artist("Legacy Only", null);

  const inGenre = await album("exp1438-1", "My Love", ["Afrobeat", "Highlife"], {
    label: "Essiebons, Agoro",
    country: "Ghana ",
    album_rating: 5,
  });
  const outside = await album("exp1438-2", "Disco", ["Disco"], {
    label: "Not On Label",
    year: "0",
  });
  await album("exp1438-3", "Wanted", ["Afrobeat"], { ownership: "wanted" });

  for (const [id, artistId, role] of [
    [inGenre, ebo, "primary"],
    [inGenre, various, "primary"],
    [inGenre, legacy, "primary"],
    [outside, ebo, "featured"],
  ] as const) {
    await dbQuery(
      `INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source)
       VALUES ($1, $2, $3, 0, 'x', 'discogs') ON CONFLICT DO NOTHING`,
      [id, artistId, role],
    );
  }
  await dbQuery(
    `INSERT INTO album_release_facts (album_id, master_id, source_hash) VALUES ($1, $2, 'h')`,
    [inGenre, BASE + 100],
  );
  for (const [albumId, ordinal, discogsId, role, roleClass] of [
    [inGenre, 0, BASE + 50, "Drums", "instrument"],
    [inGenre, 1, BASE + 51, "Mastered By", "production"],
    [inGenre, 2, BASE + 52, "Design", "other"],
    [inGenre, 3, null, "Bass", "instrument"],
    [outside, 0, BASE + 53, "Drums", "instrument"],
  ] as const) {
    await dbQuery(
      `INSERT INTO album_credits (album_id, ordinal, discogs_artist_id, name, credited_as, role, role_raw, role_class)
       VALUES ($1, $2, $3, $4, $4, $5, $5, $6)`,
      [albumId, ordinal, discogsId, `Person ${ordinal}`, role, roleClass],
    );
  }
  for (const track of ["exp1438-t1", "exp1438-t2"]) {
    await dbQuery(
      "INSERT INTO tracks (track_id, username, friend_id, title, artist, release_id) VALUES ($1, 'exp1438', $2, $1, 'A', 'exp1438-1')",
      [track, friend],
    );
  }
  for (const [user, track, rating] of [
    [profile, "exp1438-t1", 5],
    [profile, "exp1438-t2", 3],
    [other, "exp1438-t1", 1],
  ] as const) {
    await dbQuery(
      "INSERT INTO track_ratings (user_id, track_id, friend_id, rating) VALUES ($1, $2, $3, $4)",
      [user, track, friend, rating],
    );
  }
  for (const at of ["2026-11-01T10:00:00Z", "2026-11-02T10:00:00Z"]) {
    const { id } = await one<{ id: number }>(
      `INSERT INTO spin_sessions (friend_id, release_id, medium, selection_mode, played_at)
       VALUES ($1, 'exp1438-1', 'vinyl', 'sides', $2) RETURNING id`,
      [friend, at],
    );
    await dbQuery(
      `INSERT INTO track_spin_events (session_id, friend_id, release_id, track_id, played_at, ordinal, title_snapshot, artist_snapshot, album_snapshot)
       VALUES ($1, $2, 'exp1438-1', 'exp1438-t1', $3, 1, 't', 'a', 'al')`,
      [id, friend, at],
    );
  }
  await dbQuery(
    `INSERT INTO album_promotions (friend_id, wanted_release_id, owned_release_id, master_id, status)
     VALUES ($1, 'exp1438-x', 'exp1438-1', $2, 'promoted')`,
    [friend, BASE + 100],
  );
});

afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

describe("explore results (#1438)", () => {
  dbTest("reads every album's taste signals, credits for in-genre albums only", async () => {
    const albums = await exploreRepository.tasteAlbums(
      friend,
      { ids: [], keys: ["afrobeat"] },
      profile,
    );
    const byId = Object.fromEntries(albums.map((a) => [a.release_id, a]));
    expect(Object.keys(byId).sort()).toEqual(["exp1438-1", "exp1438-2", "exp1438-3"]);
    expect(byId["exp1438-1"]).toMatchObject({
      ownership: "owned",
      in_genre: true,
      album_rating: 5,
      track_rating: 4,
      plays: 2,
      promoted: true,
      master_id: BASE + 100,
      // Placeholders and artists with no Discogs id never count; featured isn't primary.
      artists: [{ id: BASE + 10, name: "Ebo Taylor" }],
      labels: ["Essiebons", "Agoro"],
      year: 1976,
      country: "Ghana",
      styles: ["Afrobeat", "Highlife"],
      credits: [{ id: BASE + 50, name: "Person 0", role: "Drums" }],
    });
    expect(byId["exp1438-2"]).toMatchObject({
      in_genre: false,
      track_rating: null,
      plays: 0,
      promoted: false,
      master_id: null,
      artists: [],
      labels: [],
      year: null,
      credits: [],
    });
    expect(byId["exp1438-3"]).toMatchObject({ ownership: "wanted", in_genre: true });
  });

  dbTest("saves one result per profile and topic, matched case-insensitively", async () => {
    expect(await exploreRepository.getResult(profile, "Afrobeat")).toBeNull();
    const base = {
      profile_id: profile,
      topic: "Afrobeat",
      genre_id: null,
      styles: ["Afrobeat"],
      candidates: [],
      taste: { favourites: 1 },
      build: { requests: 3 },
    };
    await exploreRepository.saveResult(base);
    await exploreRepository.saveResult({
      ...base,
      topic: " afrobeat ",
      build: { requests: 9 },
      built_at: new Date("2026-12-09T12:00:00Z"),
    });
    await exploreRepository.saveResult({ ...base, profile_id: other });
    const row = await exploreRepository.getResult(profile, "AFROBEAT");
    expect(row).toMatchObject({
      topic: " afrobeat ",
      build: { requests: 9 },
      taste: { favourites: 1 },
    });
    expect(row?.built_at.toISOString()).toBe("2026-12-09T12:00:00.000Z");
    const { rows } = await dbQuery("SELECT 1 FROM explore_results WHERE profile_id = $1", [
      profile,
    ]);
    expect(rows).toHaveLength(1);
    await expect(
      dbQuery(
        `INSERT INTO explore_results (profile_id, topic, candidates) VALUES ($1, 'x', '{}'::jsonb)`,
        [profile],
      ),
    ).rejects.toThrow(/check/);
  });

  dbTest("counts passes per linked artist and label in one topic", async () => {
    await dbQuery(
      `INSERT INTO exploration_events (profile_id, friend_id, topic, source, kind, discogs_artist_id, discogs_label_id, discogs_master_id)
       VALUES ($1, $2, 'Afrobeat', 'genre_explore', 'passed', $3, NULL, $5),
              ($1, $2, 'afrobeat', 'genre_explore', 'not_interested', $3, $4, $5),
              ($1, $2, 'Afrobeat', 'genre_explore', 'shown', $3, $4, $5),
              ($1, $2, 'Highlife', 'genre_explore', 'passed', $3, NULL, $5),
              ($6, $2, 'Afrobeat', 'genre_explore', 'passed', $3, NULL, $5)`,
      [profile, friend, BASE + 10, BASE + 7, BASE + 100, other],
    );
    const passes = await exploreRepository.linkPasses(profile, "AfroBeat");
    expect(Object.fromEntries(passes)).toEqual({
      [`artist:${BASE + 10}`]: 2,
      [`label:${BASE + 7}`]: 1,
    });
  });
});
