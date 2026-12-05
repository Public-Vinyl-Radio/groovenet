import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { LibrarySettingsRepository } from "../librarySettingsRepository";

describe("LibrarySettingsRepository (#1384)", () => {
  beforeEach(() => vi.resetAllMocks());
  const repo = new LibrarySettingsRepository();

  it("reads a library's settings, defaulting a missing row to off", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ friend_id: 3, import_wantlist: false }] });
    expect(await repo.get(3)).toEqual({ friend_id: 3, import_wantlist: false });
    expect(dbQuery.mock.calls[0][0]).toContain("COALESCE(s.import_wantlist, false)");
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.get(99)).toBeNull();
  });

  it("says whether a username's import reads the wantlist", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ import_wantlist: true }] });
    expect(await repo.isWantlistImportEnabled("dj")).toBe(true);
    expect(dbQuery.mock.calls[0][1]).toEqual(["dj"]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.isWantlistImportEnabled("other")).toBe(false);
  });

  it("upserts a change, and is null for an unknown library", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ friend_id: 3, import_wantlist: true }] });
    expect(await repo.update(3, { import_wantlist: true })).toEqual({
      friend_id: 3,
      import_wantlist: true,
    });
    expect(dbQuery.mock.calls[0][0]).toContain("ON CONFLICT (friend_id)");
    expect(dbQuery.mock.calls[0][1]).toEqual([3, true]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.update(99, { import_wantlist: false })).toBeNull();
  });

  it("reads back without writing when nothing changes", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ friend_id: 3, import_wantlist: false }] });
    expect(await repo.update(3, {})).toEqual({ friend_id: 3, import_wantlist: false });
    expect(dbQuery.mock.calls[0][0]).not.toContain("INSERT");
  });
});
