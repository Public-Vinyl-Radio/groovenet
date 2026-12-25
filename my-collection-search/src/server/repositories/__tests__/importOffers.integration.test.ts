/**
 * The import offers against a real Postgres (#1679): the table's checks, the
 * once-only insert, the lookups matching uses (owned and live tracks only) and
 * the guarded status transition. Run with `just db-test importOffers`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { importOfferRepository } from "../importOfferRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const suite = describe.skipIf(!enabled);

const USER = "imp1679-user";
let friend = 0;

async function cleanup() {
  await dbQuery("DELETE FROM import_offers WHERE provider = 'imp1679'");
  await dbQuery("DELETE FROM tracks WHERE username = $1", [USER]);
  await dbQuery("DELETE FROM albums WHERE release_id LIKE 'imp1679-%'");
  await dbQuery("DELETE FROM friends WHERE username = $1", [USER]);
}

async function track(
  id: string,
  release: string,
  title: string,
  over: Record<string, unknown> = {},
) {
  await dbQuery(
    `INSERT INTO tracks (track_id, title, artist, album, position, duration_seconds, release_id, isrc,
       local_audio_url, deleted_at, username, friend_id)
     VALUES ($1, $2, $3, 'The Album', $4, 200, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      title,
      "The Band",
      over.position ?? "A1",
      release,
      over.isrc ?? null,
      over.audio ?? null,
      over.deleted ?? null,
      USER,
      friend,
    ],
  );
}

async function album(release: string, ownership: string) {
  await dbQuery(
    `INSERT INTO albums (release_id, friend_id, title, artist, ownership)
     VALUES ($1, $2, 'The Album', 'The Band', $3)`,
    [release, friend, ownership],
  );
}

const offer = (sha: string, over: Record<string, unknown> = {}) => ({
  provider: "imp1679",
  friend_id: friend,
  sha256: sha.padEnd(64, "0"),
  file_path: "a.flac",
  size_bytes: 10,
  duration_seconds: 200,
  format: "flac",
  tags: { title: "Song" },
  status: "review" as const,
  match_method: null,
  reason: "no_match",
  track_id: null,
  candidates: [],
  ...over,
});

suite("import offers (real Postgres)", () => {
  beforeAll(async () => {
    await cleanup();
    const { rows } = await dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ($1) RETURNING id",
      [USER],
    );
    friend = rows[0].id;
    await album("imp1679-own", "owned");
    await album("imp1679-want", "wanted");
    await track("imp1679-own-1", "imp1679-own", "Song One", { isrc: "USIMP0000001" });
    await track("imp1679-own-2", "imp1679-own", "Song Two", { position: "A2", audio: "x.flac" });
    await track("imp1679-own-3", "imp1679-own", "Gone", { position: "A3", deleted: new Date() });
    await track("imp1679-want-1", "imp1679-want", "Song One");
  });
  afterAll(async () => {
    await cleanup();
    await dbPool.end();
  });

  it("finds owned, live tracks of a release, with whether they have audio", async () => {
    const tracks = await importOfferRepository.tracksOfRelease(friend, "imp1679-own");
    expect(tracks.map((t) => [t.track_id, t.has_audio])).toEqual([
      ["imp1679-own-1", false],
      ["imp1679-own-2", true],
    ]);
    expect(await importOfferRepository.tracksOfRelease(friend, "imp1679-want")).toEqual([]);
  });

  it("finds by ISRC without regard to case, by album title and by track title", async () => {
    expect(
      (await importOfferRepository.tracksByIsrc(friend, "usimp0000001")).map((t) => t.track_id),
    ).toEqual(["imp1679-own-1"]);
    expect(
      (await importOfferRepository.tracksOfAlbum(friend, "thealbum")).map((t) => t.track_id),
    ).toEqual(["imp1679-own-1", "imp1679-own-2"]);
    expect(
      (await importOfferRepository.tracksByTitle(friend, "songone")).map((t) => t.track_id),
    ).toEqual(["imp1679-own-1"]);
  });

  it("finds a track the owner picked, but not a deleted one", async () => {
    expect((await importOfferRepository.findTrack(friend, "imp1679-own-2"))?.title).toBe(
      "Song Two",
    );
    expect(await importOfferRepository.findTrack(friend, "imp1679-own-3")).toBeNull();
  });

  it("offers a file once", async () => {
    expect(await importOfferRepository.insertIfNew(offer("a1"))).toMatchObject({
      status: "review",
      policy: "fill",
    });
    expect(await importOfferRepository.insertIfNew(offer("a1"))).toBeNull();
  });

  it("rejects an invalid hash", async () => {
    await expect(importOfferRepository.insertIfNew(offer("zz".repeat(32)))).rejects.toThrow();
  });

  it("moves an offer on only from the state it expects", async () => {
    const row = (await importOfferRepository.insertIfNew(offer("b2")))!;
    expect(
      await importOfferRepository.transition(row.id, ["review"], "accepted", {
        track_id: "imp1679-own-1",
        policy: "replace",
        match_method: "manual",
      }),
    ).toBe(true);
    expect(await importOfferRepository.transition(row.id, ["review"], "skipped")).toBe(false);
    expect(await importOfferRepository.get(row.id)).toMatchObject({
      status: "accepted",
      track_id: "imp1679-own-1",
      policy: "replace",
      match_method: "manual",
    });
    expect((await importOfferRepository.listAccepted("imp1679")).map((r) => r.id)).toEqual([
      row.id,
    ]);
    await importOfferRepository.transition(row.id, ["accepted"], "failed", { error: "bad" });
    expect(await importOfferRepository.get(row.id)).toMatchObject({
      status: "failed",
      error: "bad",
    });
  });

  it("lists by status and counts", async () => {
    const listed = await importOfferRepository.list(["review"], 10);
    expect(listed.some((r) => r.provider === "imp1679" && r.status === "review")).toBe(true);
    const counts = await importOfferRepository.counts();
    expect(counts.review).toBeGreaterThanOrEqual(1);
  });
});
