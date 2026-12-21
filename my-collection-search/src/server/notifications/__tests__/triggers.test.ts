import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ dbQuery: vi.fn() }));
vi.mock("@/lib/serverDb", () => db);

import {
  DOWNLOAD_FAILED_WINDOW_HOURS,
  albumForTrack,
  type AlbumRef,
  alreadyQueued,
  downloadFailureReason,
  isPriceHit,
  notifyDownloadEnded,
  notifyWantlistPrice,
  profileForLibrary,
  type DownloadJobEnd,
  type PriceHit,
} from "../triggers";

const album: AlbumRef = {
  id: 7,
  release_id: "r-100",
  title: "Blue Lines",
  artist: "Massive Attack",
};

function fakes(over: { queued?: boolean; profile?: string | null; album?: AlbumRef | null } = {}) {
  return {
    enqueue: vi.fn().mockResolvedValue({ id: "n1", created: true }),
    profileForLibrary: vi
      .fn()
      .mockResolvedValue(over.profile === undefined ? "user-1" : over.profile),
    alreadyQueued: vi.fn().mockResolvedValue(over.queued ?? false),
    albumForTrack: vi.fn().mockResolvedValue(over.album === undefined ? album : over.album),
  };
}

const failed = (over: Partial<DownloadJobEnd> = {}): DownloadJobEnd => ({
  status: "failed",
  track_id: "t1",
  friend_id: 3,
  error: "Apple Music: not available in region\nTraceback…",
  ...over,
});

beforeEach(() => vi.resetAllMocks());

describe("downloadFailureReason()", () => {
  it("is the first line of a terminal failure's error", () => {
    expect(downloadFailureReason(failed())).toBe("Apple Music: not available in region");
  });
  it("is generic when a failure has no error text", () => {
    expect(downloadFailureReason(failed({ error: undefined }))).toBe("Download failed");
  });
  it("shortens a very long reason", () => {
    expect(downloadFailureReason(failed({ error: "x".repeat(500) }))!.length).toBe(160);
  });
  it("names a failed analysis on a completed download, with or without detail", () => {
    const done = (result: DownloadJobEnd["result"], analysis_error?: string) =>
      ({ status: "completed", track_id: "t", friend_id: 1, result, analysis_error }) as const;
    expect(downloadFailureReason(done({ analysis_status: "failed" }))).toBe(
      "Essentia analysis failed",
    );
    expect(
      downloadFailureReason(done({ analysis_status: "failed", analysis_error: "timeout" })),
    ).toBe("Essentia analysis failed: timeout");
    expect(downloadFailureReason(done({ analysis_status: "failed" }, "from job"))).toBe(
      "Essentia analysis failed: from job",
    );
  });
  it("is null for a download that completed and analysed fine", () => {
    expect(
      downloadFailureReason({
        status: "completed",
        track_id: "t",
        friend_id: 1,
        result: { analysis_status: "ok" },
      }),
    ).toBeNull();
  });
});

describe("notifyDownloadEnded() (#1578)", () => {
  it("queues one banner for a terminal failure: album title, reason, album link, album key", async () => {
    const deps = fakes();
    await expect(notifyDownloadEnded(failed(), deps)).resolves.toBe(true);
    expect(deps.profileForLibrary).toHaveBeenCalledWith(3);
    expect(deps.alreadyQueued).toHaveBeenCalledWith(
      "user-1",
      "download_failed:7",
      DOWNLOAD_FAILED_WINDOW_HOURS,
    );
    expect(deps.enqueue).toHaveBeenCalledWith({
      userId: "user-1",
      category: "download_failed",
      title: "Massive Attack – Blue Lines",
      body: "Apple Music: not available in region",
      deepLink: "groovenet://albums/r-100?friend_id=3",
      dedupeKey: "download_failed:7",
    });
  });

  it("titles an album without an artist by its name alone, and encodes the release id", async () => {
    const deps = fakes({ album: { ...album, artist: null, release_id: "a/b" } });
    await notifyDownloadEnded(failed(), deps);
    expect(deps.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Blue Lines",
        deepLink: "groovenet://albums/a%2Fb?friend_id=3",
      }),
    );
  });

  it("sends nothing for a download that succeeded, including one retried to success", async () => {
    const deps = fakes();
    const ok: DownloadJobEnd = { status: "completed", track_id: "t1", friend_id: 3, result: {} };
    await expect(notifyDownloadEnded(ok, deps)).resolves.toBe(false);
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.albumForTrack).not.toHaveBeenCalled();
  });

  it("sends one banner for a multi-track album: later tracks find the first one", async () => {
    const deps = fakes({ queued: true });
    await expect(notifyDownloadEnded(failed({ track_id: "t2" }), deps)).resolves.toBe(false);
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("reports false when the outbox already holds a waiting row with the key", async () => {
    const deps = fakes();
    deps.enqueue.mockResolvedValue({ id: "n1", created: false });
    await expect(notifyDownloadEnded(failed(), deps)).resolves.toBe(false);
  });

  it("sends nothing for a track with no album, or a library with no profile", async () => {
    const noAlbum = fakes({ album: null });
    await expect(notifyDownloadEnded(failed(), noAlbum)).resolves.toBe(false);
    const noProfile = fakes({ profile: null });
    await expect(notifyDownloadEnded(failed(), noProfile)).resolves.toBe(false);
    expect(noAlbum.enqueue).not.toHaveBeenCalled();
    expect(noProfile.enqueue).not.toHaveBeenCalled();
  });

  it("banners the analysis failure of a completed download", async () => {
    const deps = fakes();
    await notifyDownloadEnded(
      { status: "completed", track_id: "t1", friend_id: 3, result: { analysis_status: "failed" } },
      deps,
    );
    expect(deps.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ body: "Essentia analysis failed" }),
    );
  });

  it("uses the real outbox, lookups and profile resolver by default", async () => {
    db.dbQuery
      .mockResolvedValueOnce({ rows: [album] }) // albumForTrack
      .mockResolvedValueOnce({ rows: [{ id: "user-9" }] }) // profileForLibrary
      .mockResolvedValueOnce({ rows: [] }) // alreadyQueued
      .mockResolvedValueOnce({ rows: [] }) // preferences: none chosen
      .mockResolvedValueOnce({ rows: [{ id: "n" }] }); // enqueue insert
    await expect(notifyDownloadEnded(failed())).resolves.toBe(true);
    const insert = db.dbQuery.mock.calls[4];
    expect(insert[0]).toContain("INSERT INTO notifications");
    expect(insert[1][0]).toBe("user-9");
  });
});

const hit = (over: Partial<PriceHit> = {}): PriceHit => ({
  releaseId: "100",
  friendId: 3,
  title: "Blue Lines",
  artist: "Massive Attack",
  lowestPrice: 20,
  numForSale: 3,
  currency: "USD",
  target: { value: 25, currency: "USD" },
  ...over,
});

describe("isPriceHit()", () => {
  it.each([
    ["under the target", { lowestPrice: 24.99 }, true],
    ["exactly at the target", { lowestPrice: 25 }, true],
    ["over the target", { lowestPrice: 25.01 }, false],
    ["with no target price at all", { target: null }, false],
    ["with nothing for sale", { numForSale: 0 }, false],
    ["with no lowest price", { lowestPrice: null }, false],
    ["in another currency", { currency: "EUR" }, false],
  ])("is %s", (_label, over, expected) => {
    expect(isPriceHit(hit(over))).toBe(expected);
  });
});

describe("notifyWantlistPrice() (#1578)", () => {
  it("queues a banner at or under the target with price, VG+ target and copies, keyed by release and price", async () => {
    const deps = fakes();
    await expect(notifyWantlistPrice(hit({ lowestPrice: 25 }), deps)).resolves.toBe(true);
    expect(deps.alreadyQueued).toHaveBeenCalledWith("user-1", "wantlist_price:100:25.00USD", null);
    expect(deps.enqueue).toHaveBeenCalledWith({
      userId: "user-1",
      category: "wantlist_price",
      title: "Massive Attack – Blue Lines",
      body: "Lowest $25.00 on Discogs, at or under the $25.00 VG+ price (3 copies for sale)",
      deepLink: "groovenet://albums/100?friend_id=3",
      dedupeKey: "wantlist_price:100:25.00USD",
    });
  });

  it("says one copy, and titles an album without an artist by its name", async () => {
    const deps = fakes();
    await notifyWantlistPrice(hit({ numForSale: 1, artist: null }), deps);
    expect(deps.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Blue Lines",
        body: expect.stringContaining("(1 copy for sale)"),
      }),
    );
  });

  it.each([
    ["over the target", { lowestPrice: 26 }],
    ["without a target", { target: null }],
  ])("queues nothing %s", async (_label, over) => {
    const deps = fakes();
    await expect(notifyWantlistPrice(hit(over), deps)).resolves.toBe(false);
    expect(deps.enqueue).not.toHaveBeenCalled();
    expect(deps.profileForLibrary).not.toHaveBeenCalled();
  });

  it("queues nothing on a repeat refresh that finds the same price, even once the banner was sent", async () => {
    const deps = fakes({ queued: true });
    await expect(notifyWantlistPrice(hit(), deps)).resolves.toBe(false);
    expect(deps.enqueue).not.toHaveBeenCalled();
  });

  it("keys a new, lower price separately, so it banners again", async () => {
    const deps = fakes();
    await notifyWantlistPrice(hit({ lowestPrice: 20 }), deps);
    await notifyWantlistPrice(hit({ lowestPrice: 18 }), deps);
    expect(deps.enqueue.mock.calls.map((c) => c[0].dedupeKey)).toEqual([
      "wantlist_price:100:20.00USD",
      "wantlist_price:100:18.00USD",
    ]);
  });

  it("goes to the library's profile, and nowhere when there is none", async () => {
    const deps = fakes({ profile: "user-2" });
    await notifyWantlistPrice(hit({ friendId: 9 }), deps);
    expect(deps.profileForLibrary).toHaveBeenCalledWith(9);
    expect(deps.enqueue).toHaveBeenCalledWith(expect.objectContaining({ userId: "user-2" }));
    const none = fakes({ profile: null });
    await expect(notifyWantlistPrice(hit(), none)).resolves.toBe(false);
  });

  it("reports false when the outbox already holds the waiting row", async () => {
    const deps = fakes();
    deps.enqueue.mockResolvedValue({ id: "n1", created: false });
    await expect(notifyWantlistPrice(hit(), deps)).resolves.toBe(false);
  });

  it("uses the real outbox and resolver by default", async () => {
    db.dbQuery
      .mockResolvedValueOnce({ rows: [{ id: "user-9" }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] }) // preferences
      .mockResolvedValueOnce({ rows: [{ id: "n" }] });
    await expect(notifyWantlistPrice(hit())).resolves.toBe(true);
  });
});

describe("lookups", () => {
  it("profileForLibrary prefers the profile of the library's Discogs user, then the owner, else null", async () => {
    db.dbQuery.mockResolvedValueOnce({ rows: [{ id: "u1" }] });
    await expect(profileForLibrary(3)).resolves.toBe("u1");
    expect(db.dbQuery.mock.calls[0][1]).toEqual([3]);
    db.dbQuery.mockResolvedValueOnce({ rows: [] });
    await expect(profileForLibrary(3)).resolves.toBeNull();
  });

  it("alreadyQueued asks for any row with the key, within a window or ever", async () => {
    db.dbQuery.mockResolvedValueOnce({ rows: [{}] }).mockResolvedValueOnce({ rows: [] });
    await expect(alreadyQueued("u", "k", 6)).resolves.toBe(true);
    await expect(alreadyQueued("u", "k", null)).resolves.toBe(false);
    expect(db.dbQuery.mock.calls.map((c) => c[1])).toEqual([
      ["u", "k", 6],
      ["u", "k", null],
    ]);
  });

  it("albumForTrack returns the track's album or null", async () => {
    db.dbQuery.mockResolvedValueOnce({ rows: [album] }).mockResolvedValueOnce({ rows: [] });
    await expect(albumForTrack("t", 3)).resolves.toEqual(album);
    await expect(albumForTrack("t", 3)).resolves.toBeNull();
  });
});
