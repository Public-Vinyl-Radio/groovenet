import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ dbQuery: vi.fn() }));
vi.mock("@/lib/serverDb", () => db);

import { importOfferRepository } from "../importOfferRepository";

beforeEach(() => {
  db.dbQuery.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
});

const sqlOf = (call = 0) => db.dbQuery.mock.calls[call][0] as string;
const paramsOf = (call = 0) => db.dbQuery.mock.calls[call][1] as unknown[];

describe("track lookups (the real SQL runs in importOffers.integration.test.ts)", () => {
  it.each([
    [
      "tracksOfRelease",
      () => importOfferRepository.tracksOfRelease(1, "r"),
      [1, "r"],
      "t.release_id = $2",
    ],
    [
      "tracksByIsrc",
      () => importOfferRepository.tracksByIsrc(1, "usx"),
      [1, "usx"],
      "upper(t.isrc)",
    ],
    [
      "tracksOfAlbum",
      () => importOfferRepository.tracksOfAlbum(1, "alb"),
      [1, "alb"],
      "a.ownership = 'owned'",
    ],
    [
      "tracksByTitle",
      () => importOfferRepository.tracksByTitle(1, "song"),
      [1, "song"],
      "LIMIT 50",
    ],
  ])("%s asks for owned, live tracks of one library", async (_name, call, params, fragment) => {
    db.dbQuery.mockResolvedValue({ rows: [{ track_id: "t" }] });
    expect(await call()).toEqual([{ track_id: "t" }]);
    expect(paramsOf()).toEqual(params);
    expect(sqlOf()).toContain(fragment);
    expect(sqlOf()).toContain("t.deleted_at IS NULL");
  });

  it("findTrack returns the row or null", async () => {
    expect(await importOfferRepository.findTrack(1, "t")).toBeNull();
    db.dbQuery.mockResolvedValue({ rows: [{ track_id: "t" }] });
    expect(await importOfferRepository.findTrack(1, "t")).toEqual({ track_id: "t" });
  });
});

describe("offers", () => {
  const offer = {
    provider: "watch-folder",
    friend_id: 1,
    sha256: "a".repeat(64),
    file_path: "a.flac",
    size_bytes: 1,
    duration_seconds: 2,
    format: "flac",
    tags: { title: "x" },
    status: "review" as const,
    match_method: null,
    reason: "no_match",
    track_id: null,
    candidates: [],
  };

  it("inserts once: the row, or null when the hash was offered before", async () => {
    db.dbQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    expect(await importOfferRepository.insertIfNew(offer)).toEqual({ id: 1 });
    expect(sqlOf()).toContain("ON CONFLICT (provider, friend_id, sha256) DO NOTHING");
    expect(paramsOf()[7]).toBe(JSON.stringify({ title: "x" }));
    expect(await importOfferRepository.insertIfNew(offer)).toBeNull();
  });

  it("gets one, lists accepted and by status, and counts", async () => {
    expect(await importOfferRepository.get(1)).toBeNull();
    db.dbQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    expect(await importOfferRepository.get(1)).toEqual({ id: 1 });
    db.dbQuery.mockResolvedValueOnce({ rows: [{ id: 2 }] });
    expect(await importOfferRepository.listAccepted("watch-folder")).toEqual([{ id: 2 }]);
    db.dbQuery.mockResolvedValueOnce({ rows: [{ id: 3 }] });
    expect(await importOfferRepository.list(["review"], 5)).toEqual([{ id: 3 }]);
    db.dbQuery.mockResolvedValueOnce({
      rows: [
        { status: "review", count: "2" },
        { status: "attached", count: "5" },
      ],
    });
    expect(await importOfferRepository.counts()).toEqual({ review: 2, attached: 5 });
  });

  it("transitions only from the expected states", async () => {
    expect(await importOfferRepository.transition(1, ["review"], "skipped")).toBe(false);
    db.dbQuery.mockResolvedValue({ rows: [], rowCount: 1 });
    expect(
      await importOfferRepository.transition(1, ["review"], "accepted", {
        track_id: "t",
        policy: "replace",
        match_method: "manual",
        error: null,
      }),
    ).toBe(true);
    expect(paramsOf(1)).toEqual([1, ["review"], "accepted", "t", "replace", "manual", null]);
    expect(sqlOf(1)).toContain("status = ANY($2::text[])");
  });
});
