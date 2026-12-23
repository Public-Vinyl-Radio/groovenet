/**
 * Wanted-album promotion against a real Postgres (#1387): detection by master,
 * a full promotion touching every table in the inventory (posted on the issue),
 * a promotion that removes the emptied wanted album, keep both, albums without
 * a master, a repeat being a no-op, and the ownership sync leaving a promoted
 * album passed. Run with `just db-test albumPromotion`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery, withDbTransaction } from "@/lib/serverDb";
import { albumPromotionRepository } from "@/server/repositories/albumPromotionRepository";
import { albumOwnershipRepository } from "@/server/repositories/albumOwnershipRepository";
import { AlbumPromotionService } from "../albumPromotionService";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const PREFIX = "promo1387-";
const id = (n: string) => `${PREFIX}${n}`;
let friend = 0;
let otherFriend = 0;
let user1 = "";
let user2 = "";
let genre1 = "";
let genre2 = "";
const queued: Array<{ track_id: string; friend_id: number }> = [];

const service = new AlbumPromotionService({
  repo: albumPromotionRepository,
  transaction: withDbTransaction,
  findFriendId: async (username) =>
    (await dbQuery<{ id: number }>("SELECT id FROM friends WHERE username = $1", [username]))
      .rows[0]?.id ?? null,
  queueEmbeddings: async (tracks) => {
    queued.push(...tracks);
  },
});

const one = async <T extends Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await dbQuery<T>(sql, params)).rows[0];
const count = async (sql: string, params: unknown[] = []) =>
  Number((await one<{ n: string }>(sql, params)).n);

async function addAlbum(
  release: string,
  friendId: number,
  ownership: string,
  master: string | null,
  extra: { notes?: string; rating?: number } = {},
) {
  const { id: albumId } = await one<{ id: number }>(
    `INSERT INTO albums (release_id, friend_id, title, artist, ownership, album_notes, album_rating)
     VALUES ($1, $2, $3, 'Artist', $4, $5, $6) RETURNING id`,
    [release, friendId, `Title ${release}`, ownership, extra.notes ?? "", extra.rating ?? 0],
  );
  if (master) {
    await dbQuery(
      `INSERT INTO album_release_facts (album_id, master_id, source_hash) VALUES ($1, $2, 'h')`,
      [albumId, master],
    );
  }
  return albumId;
}

async function addTrack(
  release: string,
  trackId: string,
  position: string,
  title: string,
  fields: Record<string, unknown> = {},
  friendId = friend,
) {
  const columns = Object.keys(fields);
  await dbQuery(
    `INSERT INTO tracks (track_id, release_id, friend_id, username, position, title, artist${columns
      .map((c) => `, ${c}`)
      .join("")})
     VALUES ($1, $2, $3, $4, $5, $6, 'Artist'${columns.map((_, i) => `, $${i + 7}`).join("")})`,
    [
      trackId,
      release,
      friendId,
      friendId === friend ? id("lib") : id("other"),
      position,
      title,
      ...Object.values(fields),
    ],
  );
}

const vector = `[${Array.from({ length: 3 }, () => "0.1").join(",")}]`;

beforeAll(async () => {
  if (!enabled) return;
  const upsert = (name: string) =>
    one<{ id: number }>(
      "INSERT INTO friends (username) VALUES ($1) ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id",
      [name],
    );
  friend = (await upsert(id("lib"))).id;
  otherFriend = (await upsert(id("other"))).id;
  user1 = (
    await one<{ id: string }>(`INSERT INTO users (name) VALUES ($1) RETURNING id`, [id("u1")])
  ).id;
  user2 = (
    await one<{ id: string }>(`INSERT INTO users (name) VALUES ($1) RETURNING id`, [id("u2")])
  ).id;
  const genre = async (n: string) =>
    (
      await one<{ id: string }>(
        `INSERT INTO genres (name, normalized_name, slug, source) VALUES ($1, $1, $1, 'custom') RETURNING id`,
        [id(n)],
      )
    ).id;
  genre1 = await genre("g1");
  genre2 = await genre("g2");
});

afterAll(async () => {
  if (!enabled) return;
  const like = `${PREFIX}%`;
  await dbQuery("DELETE FROM album_promotions WHERE friend_id = ANY($1)", [[friend, otherFriend]]);
  for (const table of [
    "playlist_tracks",
    "play_detections",
    "track_spin_events",
    "spin_session_selections",
    "server_player_plays",
    "track_embeddings",
  ]) {
    await dbQuery(`DELETE FROM ${table} WHERE friend_id = ANY($1)`, [[friend, otherFriend]]);
  }
  await dbQuery("DELETE FROM spin_sessions WHERE friend_id = ANY($1)", [[friend, otherFriend]]);
  await dbQuery("DELETE FROM record_copies WHERE friend_id = ANY($1)", [[friend, otherFriend]]);
  await dbQuery("DELETE FROM tracks WHERE friend_id = ANY($1)", [[friend, otherFriend]]);
  await dbQuery("DELETE FROM albums WHERE friend_id = ANY($1)", [[friend, otherFriend]]);
  await dbQuery("DELETE FROM playlists WHERE name LIKE $1", [like]);
  await dbQuery("DELETE FROM server_players WHERE id LIKE $1", [like]);
  await dbQuery("DELETE FROM audio_ingests WHERE source_id LIKE $1", [like]);
  await dbQuery("DELETE FROM release_market_snapshots WHERE release_id LIKE $1", [like]);
  await dbQuery("DELETE FROM genres WHERE slug LIKE $1", [like]);
  await dbQuery("DELETE FROM users WHERE name LIKE $1", [like]);
  await dbQuery("DELETE FROM friends WHERE username LIKE $1", [like]);
  await dbPool.end();
});

describe("detection (#1387)", () => {
  dbTest("records a pending promotion by master, never for albums without one", async () => {
    await addAlbum(id("d-w"), friend, "wanted", "9100");
    await addAlbum(id("d-o"), friend, "owned", "9100");
    await addAlbum(id("d-other"), otherFriend, "owned", "9100");
    await addAlbum(id("d-nomaster-w"), friend, "wanted", null);
    await addAlbum(id("d-nomaster-o"), friend, "owned", null);
    await addAlbum(id("d-passed"), friend, "passed", "9100");

    expect(await service.detectAfterImport(id("lib"))).toBe(1);
    expect(await service.detectAfterImport(id("lib"))).toBe(0);
    expect(await service.detectAfterImport("nobody-1387")).toBe(0);

    const listed = await service.list({
      friend_id: friend,
      status: "pending",
      release_id: id("d-o"),
    });
    expect(listed.map((p) => [p.wanted.release_id, p.owned.release_id, p.master_id])).toEqual([
      [id("d-w"), id("d-o"), 9100],
    ]);
    expect(listed[0].wanted).toMatchObject({ ownership: "wanted", title: `Title ${id("d-w")}` });
    expect(
      await count(
        "SELECT count(*) AS n FROM album_promotions WHERE wanted_release_id LIKE $1 AND (wanted_release_id LIKE '%nomaster%' OR owned_release_id LIKE '%nomaster%')",
        [`${PREFIX}%`],
      ),
    ).toBe(0);
  });

  dbTest("keep both: stays wanted, never offered again, and can't be promoted", async () => {
    const [pending] = await service.list({
      friend_id: friend,
      status: "pending",
      release_id: id("d-w"),
    });
    const kept = await service.keep(pending.id);
    expect(kept).toMatchObject({ kind: "ok", promotion: { status: "kept" } });
    expect(await service.keep(pending.id)).toMatchObject({ kind: "ok" });
    expect(await service.detectAfterImport(id("lib"))).toBe(0);
    expect(
      await service.list({ friend_id: friend, status: "pending", release_id: id("d-w") }),
    ).toEqual([]);
    expect(
      (
        await one<{ ownership: string }>("SELECT ownership FROM albums WHERE release_id = $1", [
          id("d-w"),
        ])
      ).ownership,
    ).toBe("wanted");
    expect(await service.promote(pending.id, { pairs: [], dry_run: false })).toEqual({
      kind: "kept",
    });
    expect(await service.keep(999_999_999)).toEqual({ kind: "not_found" });
    expect(await service.promote(999_999_999, { pairs: [], dry_run: false })).toEqual({
      kind: "not_found",
    });
  });
});

describe("a full promotion (#1387)", () => {
  const W = id("w");
  const O = id("o");
  let promotionId = 0;
  let wantedAlbumId = 0;

  beforeAll(async () => {
    if (!enabled) return;
    wantedAlbumId = await addAlbum(W, friend, "wanted", "9200", { notes: "want note", rating: 4 });
    await addAlbum(O, friend, "owned", "9200");

    // W-A1 → O-A1: W has the audio, O has none, so the audio moves.
    await addTrack(W, id("w-a1"), "A1", "Opening", {
      local_audio_url: "/app/audio/w-a1.m4a",
      audio_codec: "aac",
      bpm: 120,
      key: "Am",
      notes: "w note",
      local_tags: "deep",
      apple_music_url: "am-w",
      youtube_url: "yt-w",
      descriptors: ["warm"],
    });
    await addTrack(O, id("o-a1"), "A1", "Opening", { notes: "o note", apple_music_url: "am-o" });
    // W-A2 → O-A2: both have audio, so W keeps its own.
    await addTrack(W, id("w-a2"), "A2", "Second Song", { local_audio_url: "/app/audio/w-a2.m4a" });
    await addTrack(O, id("o-a2"), "A2", "Second Song", { local_audio_url: "/app/audio/o-a2.m4a" });
    // Unmatched on both sides.
    await addTrack(W, id("w-b1"), "B1", "Rare Bit");
    await addTrack(O, id("o-b9"), "B9", "Bonus Beat");

    const q = (sql: string, params: unknown[]) => dbQuery(sql, params);
    await q(
      `INSERT INTO track_audio_files (track_id, friend_id, filename, codec, lossless) VALUES ($1, $2, 'w-a1.flac', 'flac', true)`,
      [id("w-a1"), friend],
    );
    for (const [track, sha] of [
      [id("w-a1"), "sha-w-a1"],
      [id("w-a2"), "sha-w-a2"],
    ]) {
      await q(
        `INSERT INTO track_fingerprints (track_id, friend_id, fingerprint_type, fingerprint_version, fingerprint_data, audio_sha256)
         VALUES ($1, $2, 'chromaprint', '1', '\\x00', $3)`,
        [track, friend, sha],
      );
    }
    for (const type of ["audio_vibe", "identity"]) {
      await q(
        `INSERT INTO track_embeddings (track_id, friend_id, embedding_type, model, dims, embedding, source_hash)
         VALUES ($1, $2, $3, 'm', 3, $4, 'h')`,
        [id("w-a1"), friend, type, vector],
      );
    }
    await q(
      `INSERT INTO track_ratings (user_id, track_id, friend_id, rating) VALUES ($1, $2, $3, 5)`,
      [user1, id("w-a1"), friend],
    );
    await q(
      `INSERT INTO track_ratings (user_id, track_id, friend_id, rating) VALUES ($1, $2, $3, 3)`,
      [user2, id("w-a1"), friend],
    );
    await q(
      `INSERT INTO track_ratings (user_id, track_id, friend_id, rating) VALUES ($1, $2, $3, 4)`,
      [user2, id("o-a1"), friend],
    );
    await q(
      `INSERT INTO track_ratings (user_id, track_id, friend_id, rating) VALUES ($1, $2, $3, 2)`,
      [user1, id("w-b1"), friend],
    );
    for (const [track, g] of [
      [id("w-a1"), genre1],
      [id("w-a1"), genre2],
      [id("o-a1"), genre1],
    ]) {
      await q(
        `INSERT INTO track_genres (track_id, friend_id, genre_id, source) VALUES ($1, $2, $3, 'manual')`,
        [track, friend, g],
      );
    }
    await q(
      `INSERT INTO track_lyrics (track_id, friend_id, lyrics, source) VALUES ($1, $2, 'w lyrics', 'user')`,
      [id("w-a1"), friend],
    );
    await q(
      `INSERT INTO track_lyrics (track_id, friend_id, lyrics, source) VALUES ($1, $2, 'w2 lyrics', 'user')`,
      [id("w-a2"), friend],
    );
    await q(
      `INSERT INTO track_lyrics (track_id, friend_id, lyrics, source) VALUES ($1, $2, 'o2 lyrics', 'user')`,
      [id("o-a2"), friend],
    );

    const p1 = (
      await one<{ id: number }>(`INSERT INTO playlists (name) VALUES ($1) RETURNING id`, [id("p1")])
    ).id;
    const p2 = (
      await one<{ id: number }>(`INSERT INTO playlists (name) VALUES ($1) RETURNING id`, [id("p2")])
    ).id;
    await q(
      `INSERT INTO playlist_tracks (playlist_id, track_id, friend_id, position) VALUES ($1, $2, $3, 1)`,
      [p1, id("w-a1"), friend],
    );
    await q(
      `INSERT INTO playlist_tracks (playlist_id, track_id, friend_id, position) VALUES ($1, $2, $3, 1)`,
      [p2, id("w-a1"), friend],
    );
    await q(
      `INSERT INTO playlist_tracks (playlist_id, track_id, friend_id, position) VALUES ($1, $2, $3, 2)`,
      [p2, id("o-a1"), friend],
    );

    const ingest = (
      await one<{ id: string }>(
        `INSERT INTO audio_ingests (id, source_id, received_at, status) VALUES (gen_random_uuid(), $1, now(), 'processed') RETURNING id`,
        [id("pi")],
      )
    ).id;
    await q(
      `INSERT INTO play_detections (id, ingest_id, source_id, track_id, friend_id, confidence) VALUES (gen_random_uuid(), $1, $2, $3, $4, 0.9)`,
      [ingest, id("pi"), id("w-a1"), friend],
    );
    const session = (
      await one<{ id: number }>(
        `INSERT INTO spin_sessions (friend_id, release_id, medium, selection_mode, played_at) VALUES ($1, $2, 'vinyl', 'tracks', now()) RETURNING id`,
        [friend, W],
      )
    ).id;
    await q(
      `INSERT INTO spin_session_selections (session_id, ordinal, selection_type, track_id, friend_id) VALUES ($1, 1, 'track', $2, $3)`,
      [session, id("w-a1"), friend],
    );
    await q(
      `INSERT INTO track_spin_events (session_id, friend_id, release_id, track_id, played_at, ordinal, title_snapshot, artist_snapshot, album_snapshot)
       VALUES ($1, $2, $3, $4, now(), 1, 'Opening', 'Artist', 'W title')`,
      [session, friend, W, id("w-a1")],
    );
    await q(
      `INSERT INTO server_players (id, name, engine_id, state) VALUES ($1, 'Lounge', 'e', '{}')`,
      [id("player")],
    );
    await q(
      `INSERT INTO server_player_plays (entry_id, player_id, track_id, friend_id, release_id, started_at) VALUES (gen_random_uuid(), $4, $1, $2, $3, now())`,
      [id("w-a1"), friend, W, id("player")],
    );
    await q(
      `INSERT INTO album_taxonomy_overrides (release_id, friend_id, kind) VALUES ($1, $2, 'genres'), ($1, $2, 'styles'), ($3, $2, 'styles')`,
      [W, friend, O],
    );
    await q(
      `INSERT INTO album_taxonomy_override_genres (release_id, friend_id, kind, genre_id) VALUES ($1, $2, 'genres', $4), ($1, $2, 'styles', $5), ($3, $2, 'styles', $4)`,
      [W, friend, O, genre1, genre2],
    );
    await q(`INSERT INTO album_market (release_id, friend_id, master_id) VALUES ($1, $2, 9200)`, [
      W,
      friend,
    ]);
    await q(
      `INSERT INTO release_market_snapshots (release_id, master_id, num_for_sale) VALUES ($1, 9200, 3)`,
      [W],
    );
    // The Bandcamp match and a rejected URL for the wanted record (#1397).
    await q(
      `INSERT INTO album_bandcamp (release_id, friend_id, status, url) VALUES ($1, $2, 'possible', 'https://x.bandcamp.com/album/a')`,
      [W, friend],
    );
    await q(
      `INSERT INTO album_bandcamp_rejections (release_id, friend_id, url) VALUES ($1, $2, 'x.bandcamp.com/album/b')`,
      [W, friend],
    );
    await q(`INSERT INTO record_copies (friend_id, release_id, is_default) VALUES ($1, $2, true)`, [
      friend,
      W,
    ]);

    expect(await service.detectAfterImport(id("lib"))).toBe(1);
    const [pending] = await service.list({ friend_id: friend, status: "pending", release_id: W });
    promotionId = pending.id;
  });

  dbTest("previews the mapping with the audio's fate and the unmatched tracks", async () => {
    const detail = (await service.get(promotionId))!;
    expect(
      detail.mapping!.pairs.map((p) => [p.from.track_id, p.to.track_id, p.method, p.audio]),
    ).toEqual([
      [id("w-a1"), id("o-a1"), "position", "moves"],
      [id("w-a2"), id("o-a2"), "position", "stays"],
    ]);
    expect(detail.mapping!.unmatched_wanted.map((t) => t.track_id)).toEqual([id("w-b1")]);
    expect(detail.mapping!.unmatched_owned.map((t) => t.track_id)).toEqual([id("o-b9")]);

    const dry = await service.promote(promotionId, {
      pairs: [{ from: id("w-b1"), to: id("o-b9") }],
      dry_run: true,
    });
    expect(dry.kind === "ok" && dry.response.mapping!.pairs.map((p) => p.method)).toEqual([
      "position",
      "position",
      "manual",
    ]);
    expect(dry.kind === "ok" && dry.response.result).toBeNull();
    expect(
      await service.promote(promotionId, { pairs: [{ from: "nope", to: null }], dry_run: true }),
    ).toEqual({
      kind: "invalid_pairs",
      message: "nope is not on the wanted album",
    });
  });

  dbTest("moves every table in the inventory in one go", async () => {
    const outcome = await service.promote(promotionId, { pairs: [], dry_run: false });
    expect(outcome.kind).toBe("ok");
    if (outcome.kind !== "ok") return;
    expect(outcome.response.already_promoted).toBe(false);
    expect(outcome.response.result).toMatchObject({
      wanted_album: "passed",
      pairs: 2,
      moved: {
        "tracks.audio": 1,
        "tracks.fields": 1,
        track_audio_files: 1,
        track_fingerprints: 1,
        track_embeddings: 1,
        track_ratings: 1,
        track_lyrics: 1,
        track_genres: 1,
        playlist_tracks: 1,
        play_detections: 1,
        spin_session_selections: 1,
        track_spin_events: 1,
        server_player_plays: 1,
        spin_sessions: 1,
        "albums.fields": 1,
        album_taxonomy_overrides: 1,
        album_taxonomy_override_genres: 1,
      },
    });
    expect(outcome.response.promotion).toMatchObject({
      status: "promoted",
      wanted: { ownership: "passed" },
    });
    expect(queued).toEqual([
      { track_id: id("o-a1"), friend_id: friend },
      { track_id: id("o-a2"), friend_id: friend },
    ]);

    const track = (t: string) =>
      one<Record<string, unknown>>(
        `SELECT local_audio_url, audio_codec, bpm, key, notes, local_tags, apple_music_url, youtube_url, descriptors
           FROM tracks WHERE track_id = $1 AND friend_id = $2`,
        [t, friend],
      );
    // tracks: audio group moved, owner fields merged, W cleared.
    expect(await track(id("o-a1"))).toEqual({
      local_audio_url: "/app/audio/w-a1.m4a",
      audio_codec: "aac",
      bpm: 120,
      key: "Am",
      notes: "o note\n\nw note",
      local_tags: "deep",
      apple_music_url: "am-o",
      youtube_url: "yt-w",
      descriptors: ["warm"],
    });
    expect(await track(id("w-a1"))).toEqual({
      local_audio_url: null,
      audio_codec: null,
      bpm: null,
      key: null,
      notes: "",
      local_tags: null,
      apple_music_url: null,
      youtube_url: null,
      descriptors: [],
    });
    // Both had audio: each keeps its own.
    expect((await track(id("w-a2"))).local_audio_url).toBe("/app/audio/w-a2.m4a");
    expect((await track(id("o-a2"))).local_audio_url).toBe("/app/audio/o-a2.m4a");

    const owner = async (table: string, where = "") =>
      (
        await dbQuery<{ track_id: string }>(
          `SELECT track_id FROM ${table} WHERE friend_id = $1 ${where} ORDER BY track_id`,
          [friend],
        )
      ).rows.map((r) => r.track_id);
    expect(await owner("track_audio_files")).toEqual([id("o-a1")]);
    expect(await owner("track_fingerprints")).toEqual([id("o-a1"), id("w-a2")]);
    expect(await owner("track_embeddings", "AND embedding_type = 'audio_vibe'")).toEqual([
      id("o-a1"),
    ]);
    expect(await owner("track_embeddings", "AND embedding_type = 'identity'")).toEqual([
      id("w-a1"),
    ]);
    expect(
      (
        await dbQuery<{ track_id: string; rating: number; who: string }>(
          `SELECT track_id, rating, CASE WHEN user_id = $2 THEN 'u1' ELSE 'u2' END AS who
             FROM track_ratings WHERE friend_id = $1 ORDER BY track_id, who`,
          [friend, user1],
        )
      ).rows,
    ).toEqual([
      { track_id: id("o-a1"), rating: 5, who: "u1" },
      { track_id: id("o-a1"), rating: 4, who: "u2" },
      { track_id: id("w-b1"), rating: 2, who: "u1" },
    ]);
    expect(
      await count(`SELECT count(*) AS n FROM track_genres WHERE friend_id = $1 AND track_id = $2`, [
        friend,
        id("o-a1"),
      ]),
    ).toBe(2);
    expect(await owner("track_genres")).toEqual([id("o-a1"), id("o-a1")]);
    expect(
      (
        await dbQuery(
          `SELECT track_id, lyrics FROM track_lyrics WHERE friend_id = $1 ORDER BY track_id`,
          [friend],
        )
      ).rows,
    ).toEqual([
      { track_id: id("o-a1"), lyrics: "w lyrics" },
      { track_id: id("o-a2"), lyrics: "o2 lyrics" },
    ]);
    expect(
      (
        await dbQuery(
          `SELECT p.name, pt.track_id, pt.position FROM playlist_tracks pt JOIN playlists p ON p.id = pt.playlist_id
            WHERE pt.friend_id = $1 ORDER BY p.name, pt.position`,
          [friend],
        )
      ).rows,
    ).toEqual([
      { name: id("p1"), track_id: id("o-a1"), position: 1 },
      { name: id("p2"), track_id: id("o-a1"), position: 2 },
    ]);
    expect(await owner("play_detections")).toEqual([id("o-a1")]);
    expect(await owner("spin_session_selections")).toEqual([id("o-a1")]);
    expect(
      (
        await dbQuery(
          `SELECT track_id, release_id, album_snapshot FROM track_spin_events WHERE friend_id = $1`,
          [friend],
        )
      ).rows,
    ).toEqual([{ track_id: id("o-a1"), release_id: O, album_snapshot: "W title" }]);
    expect(
      (
        await dbQuery(`SELECT track_id, release_id FROM server_player_plays WHERE friend_id = $1`, [
          friend,
        ])
      ).rows,
    ).toEqual([{ track_id: id("o-a1"), release_id: O }]);
    expect(
      (await dbQuery(`SELECT release_id FROM spin_sessions WHERE friend_id = $1`, [friend])).rows,
    ).toEqual([{ release_id: O }]);

    // The albums.
    expect(
      (
        await dbQuery(
          `SELECT release_id, ownership, album_notes, album_rating, passed_at IS NOT NULL AS passed
             FROM albums WHERE release_id = ANY($1) ORDER BY release_id`,
          [[W, O]],
        )
      ).rows,
    ).toEqual([
      {
        release_id: O,
        ownership: "owned",
        album_notes: "want note",
        album_rating: 4,
        passed: false,
      },
      { release_id: W, ownership: "passed", album_notes: "", album_rating: 0, passed: true },
    ]);
    expect(
      (
        await dbQuery(
          `SELECT o.release_id, o.kind, array_agg(g.genre_id ORDER BY g.genre_id) AS genres
             FROM album_taxonomy_overrides o
             LEFT JOIN album_taxonomy_override_genres g USING (release_id, friend_id, kind)
            WHERE o.friend_id = $1 AND o.release_id = ANY($2)
            GROUP BY 1, 2 ORDER BY 1, 2`,
          [friend, [W, O]],
        )
      ).rows,
    ).toEqual([
      { release_id: O, kind: "genres", genres: [genre1] },
      { release_id: O, kind: "styles", genres: [genre1] },
    ]);
    expect(await count(`SELECT count(*) AS n FROM album_market WHERE release_id = $1`, [W])).toBe(
      0,
    );
    expect(await count(`SELECT count(*) AS n FROM album_bandcamp WHERE release_id = $1`, [W])).toBe(
      0,
    );
    expect(
      await count(`SELECT count(*) AS n FROM album_bandcamp_rejections WHERE release_id = $1`, [W]),
    ).toBe(0);
    // Stays: shared price history, W's own release facts and its physical copy.
    expect(
      await count(`SELECT count(*) AS n FROM release_market_snapshots WHERE release_id = $1`, [W]),
    ).toBe(1);
    expect(
      await count(`SELECT count(*) AS n FROM album_release_facts WHERE album_id = $1`, [
        wantedAlbumId,
      ]),
    ).toBe(1);
    expect(await count(`SELECT count(*) AS n FROM record_copies WHERE release_id = $1`, [W])).toBe(
      1,
    );
  });

  dbTest("a repeat changes nothing and returns the first result", async () => {
    const digest = () =>
      one<{ d: string }>(
        `SELECT md5(string_agg(x, '|' ORDER BY x)) AS d FROM (
           SELECT 't:' || track_id || coalesce(local_audio_url, '') || coalesce(notes, '') AS x FROM tracks WHERE friend_id = $1
           UNION ALL SELECT 'r:' || track_id || rating FROM track_ratings WHERE friend_id = $1
           UNION ALL SELECT 'p:' || track_id || position FROM playlist_tracks WHERE friend_id = $1
           UNION ALL SELECT 'a:' || release_id || ownership || album_notes FROM albums WHERE friend_id = $1
         ) s`,
        [friend],
      );
    const before = await digest();
    const again = await service.promote(promotionId, { pairs: [], dry_run: false });
    expect(again).toMatchObject({
      kind: "ok",
      response: {
        already_promoted: true,
        mapping: null,
        result: { wanted_album: "passed", pairs: 2 },
      },
    });
    expect(await digest()).toEqual(before);
    expect(await service.keep(promotionId)).toEqual({ kind: "promoted" });
    expect((await service.get(promotionId))!.mapping).toBeNull();
  });

  dbTest(
    "the ownership sync leaves a promoted album passed while it is still wanted on Discogs",
    async () => {
      await withDbTransaction((client) =>
        albumOwnershipRepository.syncOwnership(
          client,
          friend,
          [O],
          [{ release_id: W, date_added: null, notes: "", rating: 0 }],
        ),
      );
      expect(
        (
          await one<{ ownership: string }>(`SELECT ownership FROM albums WHERE release_id = $1`, [
            W,
          ])
        ).ownership,
      ).toBe("passed");
    },
  );
});

describe("a promotion that empties the wanted album (#1387)", () => {
  dbTest("removes the wanted album and its tracks, and remembers what it was", async () => {
    const W = id("w2");
    const O = id("o2");
    const wantedAlbumId = await addAlbum(W, friend, "wanted", "9300");
    await addAlbum(O, friend, "owned", "9300");
    await addTrack(W, id("w2-1"), "A1", "Alpha", { local_audio_url: "/app/audio/w2-1.m4a" });
    await addTrack(W, id("w2-2"), "A2", "Beta");
    await addTrack(O, id("o2-1"), "1", "Beta");
    await addTrack(O, id("o2-2"), "2", "Alpha");
    await addTrack(O, id("o2-3"), "3", "Gamma (Bonus)");
    await dbQuery(
      `INSERT INTO track_embeddings (track_id, friend_id, embedding_type, model, dims, embedding, source_hash)
       VALUES ($1, $2, 'identity', 'm', 3, $3, 'h')`,
      [id("w2-2"), friend, vector],
    );
    await service.detectAfterImport(id("lib"));
    const [pending] = await service.list({ friend_id: friend, status: "pending", release_id: W });

    const outcome = await service.promote(pending.id, { pairs: [], dry_run: false });
    expect(
      outcome.kind === "ok" &&
        outcome.response.mapping!.pairs.map((p) => [p.from.track_id, p.to.track_id, p.method]),
    ).toEqual([
      [id("w2-1"), id("o2-2"), "title"],
      [id("w2-2"), id("o2-1"), "title"],
    ]);
    expect(outcome.kind === "ok" && outcome.response.result?.wanted_album).toBe("removed");
    expect(outcome.kind === "ok" && outcome.response.promotion.wanted).toMatchObject({
      release_id: W,
      title: `Title ${W}`,
      ownership: null,
    });
    expect(await count(`SELECT count(*) AS n FROM albums WHERE release_id = $1`, [W])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM tracks WHERE release_id = $1`, [W])).toBe(0);
    expect(
      await count(`SELECT count(*) AS n FROM track_embeddings WHERE track_id LIKE $1`, [
        `${id("w2-")}%`,
      ]),
    ).toBe(0);
    expect(
      await count(`SELECT count(*) AS n FROM album_release_facts WHERE album_id = $1`, [
        wantedAlbumId,
      ]),
    ).toBe(0);
    expect(
      (
        await one<{ local_audio_url: string }>(
          `SELECT local_audio_url FROM tracks WHERE track_id = $1`,
          [id("o2-2")],
        )
      ).local_audio_url,
    ).toBe("/app/audio/w2-1.m4a");

    // Still readable, and a repeat is a no-op.
    const detail = (await service.get(pending.id))!;
    expect(detail.promotion.wanted.title).toBe(`Title ${W}`);
    expect(detail.wanted_tracks).toEqual([]);
    expect(
      await service.list({ friend_id: friend, status: "promoted", release_id: W }),
    ).toHaveLength(1);
    expect(await service.promote(pending.id, { pairs: [], dry_run: false })).toMatchObject({
      kind: "ok",
      response: { already_promoted: true },
    });
  });

  dbTest("refuses a pending promotion whose owned album was sold", async () => {
    await addAlbum(id("w3"), friend, "wanted", "9400");
    await addAlbum(id("o3"), friend, "owned", "9400");
    await service.detectAfterImport(id("lib"));
    const [pending] = await service.list({
      friend_id: friend,
      status: "pending",
      release_id: id("w3"),
    });
    await dbQuery(`UPDATE albums SET ownership = 'passed' WHERE release_id = $1`, [id("o3")]);
    expect(
      await service.list({ friend_id: friend, status: "pending", release_id: id("w3") }),
    ).toEqual([]);
    expect(await service.promote(pending.id, { pairs: [], dry_run: false })).toEqual({
      kind: "stale",
    });
  });
});
