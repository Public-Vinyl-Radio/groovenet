import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import {
  AUDIO_COLUMNS,
  LINK_COLUMNS,
  albumPromotionRepository as repo,
} from "../albumPromotionRepository";

type Queryable = Parameters<typeof repo.detectPending>[0];

beforeEach(() => vi.resetAllMocks());

const sqlOf = (mock: ReturnType<typeof vi.fn>, i: number) =>
  String(mock.mock.calls[i][0]).replace(/\s+/g, " ");

/** A transaction client answering each statement from `reply`. */
function client(reply: (sql: string) => { rows?: unknown[]; rowCount?: number | null }) {
  const query = vi.fn(async (sql: string, ...params: unknown[]) => {
    void params;
    const r = reply(sql.replace(/\s+/g, " "));
    return { rows: r.rows ?? [], rowCount: r.rowCount };
  });
  return { query } as unknown as Queryable & { query: typeof query };
}

describe("detectPending", () => {
  it("inserts pairs sharing a master, wanted × owned, never the same release", async () => {
    const db = client(() => ({ rowCount: 2 }));
    expect(await repo.detectPending(db, 6)).toBe(2);
    const sql = sqlOf(db.query, 0);
    expect(sql).toContain("ofacts.master_id = wf.master_id");
    expect(sql).toContain("w.ownership = 'wanted'");
    expect(sql).toContain("o.ownership = 'owned'");
    expect(sql).toContain("o.release_id <> w.release_id");
    expect(sql).toContain("wf.master_id IS NOT NULL");
    expect(sql).toContain("DO NOTHING");
    expect(db.query.mock.calls[0][1]).toEqual([6]);
  });

  it("reads a missing rowCount as none", async () => {
    expect(
      await repo.detectPending(
        client(() => ({ rowCount: null })),
        6,
      ),
    ).toBe(0);
  });
});

describe("reads", () => {
  it("lists by status, library and album; pending only while still actionable", async () => {
    dbQuery.mockResolvedValue({ rows: [{ id: 1 }] });
    expect(await repo.list({ status: "pending", friendId: 6, releaseId: "9" })).toEqual([
      { id: 1 },
    ]);
    expect(dbQuery.mock.calls[0][1]).toEqual(["pending", 6, "9"]);
    expect(sqlOf(dbQuery, 0)).toContain(
      "(p.status <> 'pending' OR (w.ownership = 'wanted' AND o.ownership = 'owned'))",
    );
    await repo.list({ status: "kept" });
    expect(dbQuery.mock.calls[1][1]).toEqual(["kept", null, null]);
  });

  it("gets one through the pool or a client, null when missing", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ id: 3 }] });
    expect(await repo.get(3)).toEqual({ id: 3 });
    const db = client(() => ({ rows: [] }));
    expect(await repo.get(4, db)).toBeNull();
    expect(db.query.mock.calls[0][1]).toEqual([4]);
  });

  it("locks the row and reports its status", async () => {
    expect(
      await repo.lock(
        client(() => ({ rows: [{ status: "pending" }] })),
        1,
      ),
    ).toBe("pending");
    const db = client(() => ({ rows: [] }));
    expect(await repo.lock(db, 2)).toBeNull();
    expect(sqlOf(db.query, 0)).toContain("FOR UPDATE");
  });

  it("lists live tracks in album order", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ track_id: "1-A1" }] });
    expect(await repo.listTracks(6, "1")).toEqual([{ track_id: "1-A1" }]);
    expect(sqlOf(dbQuery, 0)).toContain("deleted_at IS NULL");
    expect(dbQuery.mock.calls[0][1]).toEqual([6, "1"]);
  });
});

describe("decisions", () => {
  it("keeps only a pending promotion", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 1 });
    expect(await repo.keep(1)).toBe(true);
    expect(sqlOf(dbQuery, 0)).toContain("status = 'pending'");
    dbQuery.mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.keep(1)).toBe(false);
    dbQuery.mockResolvedValueOnce({ rowCount: null });
    expect(await repo.keep(1)).toBe(false);
  });

  it("stores the pairs, result and the wanted album as it was", async () => {
    const db = client(() => ({}));
    const album = { release_id: "1" } as never;
    const result = { wanted_album: "passed" as const, pairs: 1, moved: {} };
    await repo.markPromoted(db, 5, [{ from: "a", to: "b" }], result, album);
    expect(db.query.mock.calls[0][1]).toEqual([
      5,
      JSON.stringify([{ from: "a", to: "b" }]),
      JSON.stringify(result),
      JSON.stringify(album),
    ]);
  });
});

describe("movePromotion", () => {
  const input = {
    friendId: 6,
    wantedReleaseId: "W",
    ownedReleaseId: "O",
    pairs: [
      { from: "W-A1", to: "O-A1" },
      { from: "W-A2", to: "O-A2" },
    ],
  };

  const run = async (leftovers: boolean | null, kinds: string[] = ["genre"]) => {
    const db = client((sql) => {
      if (sql.includes("AS has_leftovers")) {
        return { rows: leftovers === null ? [] : [{ has_leftovers: leftovers }] };
      }
      if (sql.includes("INSERT INTO album_taxonomy_overrides")) {
        return { rows: kinds.map((kind) => ({ kind })) };
      }
      // Every other statement touches one row, except the history moves, which report none.
      if (sql.includes("UPDATE play_detections")) return { rowCount: null };
      return { rowCount: 1 };
    });
    const result = await repo.movePromotion(db, input);
    const statements = db.query.mock.calls.map((c) => String(c[0]).replace(/\s+/g, " "));
    return { db, result, statements };
  };

  it("moves every inventory table for the mapped pairs and passes W when something is left", async () => {
    const { db, result, statements } = await run(true);
    expect(result.wanted_album).toBe("passed");
    expect(result.pairs).toBe(2);
    expect(result.moved).toEqual({
      "tracks.audio": 1,
      "tracks.fields": 1,
      track_audio_files: 1,
      track_fingerprints: 1,
      track_embeddings: 1,
      track_ratings: 1,
      track_lyrics: 1,
      track_genres: 1,
      playlist_tracks: 1,
      play_detections: 0,
      spin_session_selections: 1,
      track_spin_events: 1,
      server_player_plays: 1,
      spin_sessions: 1,
      "albums.fields": 1,
      album_taxonomy_overrides: 1,
      album_taxonomy_override_genres: 1,
    });
    // The pairs go in as two arrays; the audio flag is set only for a target without audio.
    expect(db.query.mock.calls[1][1]).toEqual([
      ["W-A1", "W-A2"],
      ["O-A1", "O-A2"],
    ]);
    expect(statements[2]).toContain("NULLIF(btrim(ot.local_audio_url), '') IS NULL");
    // The whole audio group moves together.
    const audio = statements.find((s) => s.startsWith("UPDATE tracks o SET local_audio_url"))!;
    for (const column of AUDIO_COLUMNS) expect(audio).toContain(`${column} = w.${column}`);
    const fields = statements.find((s) => s.includes("notes = CASE"))!;
    for (const column of LINK_COLUMNS) expect(fields).toContain(`${column} = COALESCE`);
    // Only audio_vibe embeddings follow the audio.
    expect(statements.find((s) => s.startsWith("UPDATE track_embeddings"))).toContain(
      "f.embedding_type = 'audio_vibe'",
    );
    expect(statements.some((s) => s.includes("SET ownership = 'passed'"))).toBe(true);
    expect(statements.some((s) => s.startsWith("DELETE FROM albums"))).toBe(false);
    // Taxonomy links move only for the kinds O took.
    const links = db.query.mock.calls.find((c) =>
      String(c[0]).includes("UPDATE album_taxonomy_override_genres"),
    )!;
    expect(links[1]).toEqual([6, "W", "O", ["genre"]]);
  });

  it("removes W, its tracks and their embeddings when nothing is left", async () => {
    const { result, statements } = await run(false, []);
    expect(result.wanted_album).toBe("removed");
    expect(result.moved.album_taxonomy_overrides).toBe(0);
    const tail = statements.slice(-3);
    expect(tail[0]).toContain("DELETE FROM track_embeddings");
    expect(tail[1]).toContain("DELETE FROM tracks");
    expect(tail[2]).toContain("DELETE FROM albums");
    expect(statements.some((s) => s.includes("SET ownership = 'passed'"))).toBe(false);
  });

  it("reads no answer from the leftover check as nothing left", async () => {
    expect((await run(null)).result.wanted_album).toBe("removed");
  });
});
