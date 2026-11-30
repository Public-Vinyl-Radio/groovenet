import { beforeEach, describe, expect, it, vi } from "vitest";

const repos = vi.hoisted(() => ({
  album: vi.fn(),
  spins: vi.fn(),
  copies: vi.fn(),
  actions: vi.fn(),
  playlists: vi.fn(),
}));
vi.mock("@/server/repositories/albumRepository", () => ({
  albumRepository: { getAlbumByReleaseAndFriend: repos.album },
}));
vi.mock("@/server/repositories/spinSessionRepository", () => ({
  spinSessionRepository: { summarizeForAlbum: repos.spins },
}));
vi.mock("@/server/repositories/recordCopyRepository", () => ({
  recordCopyRepository: { listCopies: repos.copies },
}));
vi.mock("@/server/repositories/recordActionRepository", () => ({
  recordActionRepository: { summarizeByCopy: repos.actions },
}));
vi.mock("@/server/repositories/playlistRepository", () => ({
  playlistRepository: { listPlaylistsForAlbum: repos.playlists },
}));

import { albumYourCopySchema } from "@groovenet/contracts";
import { buildYourCopy, getAlbumYourCopy, type YourCopyInput } from "../albumYourCopyService";

const base: YourCopyInput = {
  releaseId: "1",
  friendId: 6,
  viewerId: "me",
  album: {},
  spins: { count: 0, first_played_at: null, last_played_at: null },
  copies: [],
  actions: [],
  playlists: [],
};

const copy = (id: number, patch: Record<string, unknown> = {}) =>
  ({
    id,
    label: null,
    notes: null,
    is_default: id === 1,
    ...patch,
  }) as unknown as YourCopyInput["copies"][number];

describe("buildYourCopy", () => {
  it("is empty for a record with nothing on file", () => {
    const result = buildYourCopy(base);
    expect(result).toMatchObject({ events: [], copies: [], playlists: [], spin_count: 0 });
    expect(albumYourCopySchema.safeParse(result).success).toBe(true);
  });

  it("returns only what exists: a date added alone is one event", () => {
    const result = buildYourCopy({
      ...base,
      album: { date_added: new Date("2026-03-01T00:00:00Z") },
    });
    expect(result.events).toEqual([
      { kind: "acquired", at: "2026-03-01T00:00:00.000Z", purchase_price: null, condition: null },
    ]);
  });

  it("carries price and condition, ignoring blanks", () => {
    const result = buildYourCopy({
      ...base,
      album: { date_added: "2026-03-01T00:00:00Z", purchase_price: "19.00", condition: " Mint " },
    });
    expect(result.events[0]).toMatchObject({ purchase_price: "19.00", condition: "Mint" });
    const blank = buildYourCopy({
      ...base,
      album: { date_added: "2026-03-01T00:00:00Z", purchase_price: "", condition: "  " },
    });
    expect(blank.events[0]).toMatchObject({ purchase_price: null, condition: null });
  });

  it("skips an unreadable date", () => {
    expect(buildYourCopy({ ...base, album: { date_added: "not a date" } }).events).toEqual([]);
  });

  it("summarises hundreds of spins as first, latest and a count", () => {
    const result = buildYourCopy({
      ...base,
      spins: {
        count: 412,
        first_played_at: new Date("2026-01-05T20:00:00Z"),
        last_played_at: "2026-11-20T21:00:00Z",
      },
    });
    expect(result.spin_count).toBe(412);
    expect(result.events).toEqual([
      { kind: "first_spin", at: "2026-01-05T20:00:00.000Z" },
      { kind: "latest_spin", at: "2026-11-20T21:00:00.000Z", count: 412 },
    ]);
  });

  it("says a single spin once", () => {
    const result = buildYourCopy({
      ...base,
      spins: {
        count: 1,
        first_played_at: "2026-02-01T00:00:00Z",
        last_played_at: "2026-02-01T00:00:00Z",
      },
    });
    expect(result.events.map((e) => e.kind)).toEqual(["first_spin"]);
  });

  it("orders events oldest first across sources", () => {
    const result = buildYourCopy({
      ...base,
      album: { date_added: "2026-03-01T00:00:00Z" },
      spins: {
        count: 3,
        first_played_at: "2026-04-01T00:00:00Z",
        last_played_at: "2026-09-01T00:00:00Z",
      },
      copies: [copy(1)],
      actions: [
        {
          copy_id: 1,
          action_type: "cleaned",
          count: 4,
          first_at: "2026-02-01T00:00:00Z",
          last_at: "2026-06-01T00:00:00Z",
          sleeve_type: null,
        },
      ],
    });
    expect(result.events.map((e) => e.kind)).toEqual([
      "acquired",
      "first_spin",
      "care",
      "latest_spin",
    ]);
    // One copy: no label, and no copies list.
    expect(result.events[2]).toMatchObject({ copy_label: null, count: 4 });
    expect(result.copies).toEqual([]);
  });

  it("labels care by copy when the record has several, and lists them", () => {
    const result = buildYourCopy({
      ...base,
      copies: [copy(1), copy(2, { label: "Japan press", notes: "Obi included" }), copy(3)],
      actions: [
        {
          copy_id: 2,
          action_type: "sleeved",
          count: 1,
          first_at: "2026-05-01T00:00:00Z",
          last_at: "2026-05-01T00:00:00Z",
          sleeve_type: "poly",
        },
        {
          copy_id: 9,
          action_type: "cleaned",
          count: 1,
          first_at: "2026-05-02T00:00:00Z",
          last_at: "2026-05-02T00:00:00Z",
          sleeve_type: null,
        },
        {
          copy_id: 3,
          action_type: "cleaned",
          count: 1,
          first_at: "bad",
          last_at: "bad",
          sleeve_type: null,
        },
      ],
    });
    expect(result.copies.map((c) => c.label)).toEqual(["Default copy", "Japan press", "Copy 3"]);
    expect(result.copies[1].notes).toBe("Obi included");
    expect(result.events).toMatchObject([
      { copy_label: "Japan press", action_type: "sleeved", sleeve_type: "poly" },
      { copy_label: null, copy_id: 9 },
    ]);
  });

  it("names a playlist's owner only when it is someone else's", () => {
    const row = (id: number, owner_id: string) => ({
      id,
      name: `P${id}`,
      owner_id,
      owner_name: owner_id === "me" ? "Me" : "Scarlett",
      visibility: "household" as const,
      track_count: 2,
      play_count: 5,
    });
    const result = buildYourCopy({ ...base, playlists: [row(1, "me"), row(2, "her")] });
    expect(result.playlists.map((p) => p.owner_name)).toEqual([null, "Scarlett"]);
    expect(albumYourCopySchema.safeParse(result).success).toBe(true);
  });
});

describe("getAlbumYourCopy", () => {
  beforeEach(() => {
    repos.album.mockResolvedValue({ date_added: "2026-03-01T00:00:00Z" });
    repos.spins.mockResolvedValue(base.spins);
    repos.copies.mockResolvedValue([]);
    repos.actions.mockResolvedValue([]);
    repos.playlists.mockResolvedValue([]);
  });

  it("is null for an album the library does not have", async () => {
    repos.album.mockResolvedValue(null);
    expect(await getAlbumYourCopy("1", 6, "me")).toBeNull();
  });

  it("asks the playlists repository for the viewer's view, in one read each", async () => {
    const result = await getAlbumYourCopy("1", 6, "viewer-2");
    expect(repos.playlists).toHaveBeenCalledWith(6, "1", "viewer-2");
    expect(repos.spins).toHaveBeenCalledWith(6, "1");
    expect(repos.copies).toHaveBeenCalledWith(6, "1");
    expect(repos.actions).toHaveBeenCalledWith(6, "1");
    expect(result?.events).toHaveLength(1);
  });
});
