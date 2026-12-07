import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { AlbumOwnershipRepository, type WantlistEntry } from "../albumOwnershipRepository";

const want = (release_id: string, extra: Partial<WantlistEntry> = {}): WantlistEntry => ({
  release_id,
  date_added: "2026-03-14T09:30:00-07:00",
  notes: "",
  rating: 0,
  ...extra,
});

/** The statements run against real Postgres in albumOwnership.integration.test.ts. */
describe("AlbumOwnershipRepository.syncOwnership (#1384)", () => {
  const query = vi.fn();
  const db = { query };
  beforeEach(() => query.mockReset());

  it("promotes, wants, passes and copies notes in that order, counting each", async () => {
    query
      .mockResolvedValueOnce({ rowCount: 1, rows: [] })
      .mockResolvedValueOnce({ rows: [{ became_wanted: true }, { became_wanted: false }] })
      .mockResolvedValueOnce({ rowCount: 2, rows: [] })
      .mockResolvedValueOnce({
        rows: [
          { notes_changed: true, rating_changed: false },
          { notes_changed: false, rating_changed: true },
        ],
      });

    const counts = await new AlbumOwnershipRepository().syncOwnership(
      db,
      6,
      ["1", "2"],
      [want("2"), want("10", { notes: "try it", rating: 4 }), want("11", { date_added: null })],
    );

    expect(counts).toEqual({ wanted: 1, promoted: 1, passed: 2, notes: 1, ratings: 1 });
    const [promote, wanted, passed, notes] = query.mock.calls;
    expect(promote[0]).toContain("SET ownership = 'owned'");
    expect(promote[1]).toEqual([6, ["1", "2"]]);
    // The release in both is the collection's: only want-only releases are wanted.
    expect(wanted[1]).toEqual([6, ["10", "11"], ["2026-03-14T09:30:00-07:00", null]]);
    expect(passed[0]).toContain("ownership = 'wanted'");
    expect(passed[1]).toEqual([6, ["1", "2", "2", "10", "11"]]);
    expect(notes[1]).toEqual([6, ["10", "11"], ["try it", ""], [4, 0]]);
  });

  it("reads null row counts as nothing changed", async () => {
    query.mockResolvedValue({ rowCount: null, rows: [] });
    expect(await new AlbumOwnershipRepository().syncOwnership(db, 6, [], [])).toEqual({
      wanted: 0,
      promoted: 0,
      passed: 0,
      notes: 0,
      ratings: 0,
    });
  });
});

describe("AlbumOwnershipRepository.listNotOwnedReleaseIds", () => {
  beforeEach(() => dbQuery.mockReset());

  it("lists the wanted and passed albums among the releases", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ release_id: "2" }] });
    expect(await new AlbumOwnershipRepository().listNotOwnedReleaseIds(6, ["1", "2"])).toEqual([
      "2",
    ]);
    expect(dbQuery.mock.calls[0][0]).toContain("ownership <> 'owned'");
  });

  it("asks nothing for no releases", async () => {
    expect(await new AlbumOwnershipRepository().listNotOwnedReleaseIds(6, [])).toEqual([]);
    expect(dbQuery).not.toHaveBeenCalled();
  });
});

describe("AlbumOwnershipRepository wantlist writes (#1416)", () => {
  beforeEach(() => dbQuery.mockReset());

  it("reads an album's ownership, or null without a row", async () => {
    const repo = new AlbumOwnershipRepository();
    dbQuery.mockResolvedValueOnce({ rows: [{ ownership: "passed" }] });
    expect(await repo.getOwnership(6, "9")).toBe("passed");
    expect(dbQuery.mock.calls[0][1]).toEqual([6, "9"]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await repo.getOwnership(6, "9")).toBeNull();
  });

  it("marks wanted with the sync's columns, and never an owned album", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 1 });
    const repo = new AlbumOwnershipRepository();
    expect(await repo.markWanted(6, "9", { wantedAt: "2026-12-06T10:00:00Z", notes: "n" })).toBe(
      true,
    );
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("ownership = 'wanted'");
    expect(sql).toContain("passed_at = NULL");
    expect(sql).toContain("ownership <> 'owned'");
    expect(params).toEqual([6, "9", "2026-12-06T10:00:00Z", "n"]);
    dbQuery.mockResolvedValueOnce({ rowCount: null });
    expect(await repo.markWanted(6, "9", { wantedAt: null, notes: "" })).toBe(false);
  });

  it("marks only a wanted album passed", async () => {
    const repo = new AlbumOwnershipRepository();
    dbQuery.mockResolvedValueOnce({ rowCount: 1 });
    expect(await repo.markPassed(6, "9")).toBe(true);
    expect(dbQuery.mock.calls[0][0]).toContain("AND ownership = 'wanted'");
    dbQuery.mockResolvedValueOnce({ rowCount: 0 });
    expect(await repo.markPassed(6, "9")).toBe(false);
    dbQuery.mockResolvedValueOnce({});
    expect(await repo.markPassed(6, "9")).toBe(false);
  });
});
