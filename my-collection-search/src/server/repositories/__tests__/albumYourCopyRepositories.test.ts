import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  dbPool: {},
  withDbTransaction: vi.fn(),
}));

import { PlaylistRepository } from "../playlistRepository";
import { RecordActionRepository } from "../recordActionRepository";
import { SpinSessionRepository } from "../spinSessionRepository";

beforeEach(() => dbQuery.mockReset());

describe("playlists for an album (#1332)", () => {
  it("filters through the shared visibility rule, as the viewer, and counts tracks once", async () => {
    dbQuery.mockResolvedValue({ rows: [{ id: 1, name: "A" }] });
    const rows = await new PlaylistRepository().listPlaylistsForAlbum(6, "rel", "viewer");
    expect(rows).toEqual([{ id: 1, name: "A" }]);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(params).toEqual([6, "rel", "viewer"]);
    expect(sql).toContain("(p.visibility = 'household' OR p.owner_id = $3)");
    expect(sql).toContain("SELECT DISTINCT playlist_id, track_id, friend_id FROM playlist_tracks");
  });
});

describe("spin summary for an album (#1332)", () => {
  it("counts the library's sessions of the release", async () => {
    dbQuery.mockResolvedValue({ rows: [{ count: 3, first_played_at: "a", last_played_at: "b" }] });
    expect(await new SpinSessionRepository().summarizeForAlbum(6, "rel")).toEqual({
      count: 3,
      first_played_at: "a",
      last_played_at: "b",
    });
    expect(dbQuery.mock.calls[0][1]).toEqual([6, "rel"]);
  });
});

describe("care summary for an album (#1332)", () => {
  it("summarises live actions on live copies only", async () => {
    dbQuery.mockResolvedValue({ rows: [{ copy_id: 1, action_type: "cleaned", count: 2 }] });
    const rows = await new RecordActionRepository().summarizeByCopy(6, "rel");
    expect(rows).toHaveLength(1);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(params).toEqual([6, "rel"]);
    expect(sql).toContain("c.deleted_at IS NULL AND a.voided_at IS NULL");
  });
});
