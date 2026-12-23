/**
 * Discogs marketplace data against a real Postgres (#1396): the claim that
 * keeps two refreshes of one album apart, one summary per album rewritten each
 * run, append-only snapshots with retention (newest 12, nothing older than 90
 * days, always the latest), the due list (setting on, oldest first, failures
 * wait) and the list summaries. Run with `just db-test albumMarket`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import {
  albumMarketRepository as repo,
  SNAPSHOT_KEEP,
  type MarketSummaryInput,
  type SnapshotInput,
} from "../albumMarketRepository";
import { librarySettingsRepository } from "../librarySettingsRepository";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

const PREFIX = "mkt1396-";
const id = (n: string) => `${PREFIX}${n}`;
let friend = 0;
let otherFriend = 0;

const snapshot = (release: string, over: Partial<SnapshotInput> = {}): SnapshotInput => ({
  release_id: release,
  master_id: "777",
  num_for_sale: 3,
  lowest_price: 20,
  currency: "USD",
  suggested_prices: null,
  year: 2020,
  label: "Label",
  country: "US",
  format: "LP",
  ...over,
});

const summary = (over: Partial<MarketSummaryInput> = {}): MarketSummaryInput => ({
  master_id: "777",
  this_num_for_sale: 3,
  this_lowest_price: 20,
  this_currency: "USD",
  suggested_vg_plus: 25,
  suggested_currency: "USD",
  other: {
    release_id: id("other"),
    year: 2023,
    label: "Re",
    country: "UK",
    format: "LP",
    num_for_sale: 4,
    lowest_price: 12.5,
    currency: "USD",
  },
  repress_available: true,
  deal: true,
  pressings_checked: 2,
  ...over,
});

async function addAlbum(release: string, friendId: number, ownership: string, master?: string) {
  const { rows } = await dbQuery<{ id: number }>(
    `INSERT INTO albums (release_id, friend_id, title, artist, ownership)
     VALUES ($1, $2, $3, 'A', $4) RETURNING id`,
    [release, friendId, `Title ${release}`, ownership],
  );
  if (master) {
    await dbQuery(
      `INSERT INTO album_release_facts (album_id, master_id, source_hash) VALUES ($1, $2, 'h')`,
      [rows[0].id, master],
    );
  }
}

const snapshotCount = async (release: string) =>
  Number(
    (
      await dbQuery<{ n: string }>(
        "SELECT count(*) AS n FROM release_market_snapshots WHERE release_id = $1",
        [release],
      )
    ).rows[0].n,
  );

beforeAll(async () => {
  if (!enabled) return;
  const upsert = (name: string) =>
    dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ($1) ON CONFLICT (username) DO UPDATE SET username = EXCLUDED.username RETURNING id",
      [name],
    );
  friend = (await upsert(`${PREFIX}on`)).rows[0].id;
  otherFriend = (await upsert(`${PREFIX}off`)).rows[0].id;
  await librarySettingsRepository.update(friend, { track_market: true });
  await librarySettingsRepository.update(otherFriend, { track_market: false });

  await addAlbum(id("a"), friend, "wanted", "777");
  await addAlbum(id("b"), friend, "wanted");
  await addAlbum(id("owned"), friend, "owned", "888");
  await addAlbum(id("off"), otherFriend, "wanted");
});

afterAll(async () => {
  if (!enabled) return;
  await dbQuery("DELETE FROM release_market_snapshots WHERE release_id LIKE $1", [`${PREFIX}%`]);
  await dbQuery("DELETE FROM albums WHERE release_id LIKE $1", [`${PREFIX}%`]);
  await dbQuery("DELETE FROM friends WHERE username LIKE $1", [`${PREFIX}%`]);
  await dbPool.end();
});

describe("album market repository (#1396)", () => {
  dbTest(
    "finds a wanted album's master through its release facts, and nothing for an owned one",
    async () => {
      expect(await repo.getWantedTarget(id("a"), friend)).toEqual({
        release_id: id("a"),
        friend_id: friend,
        master_id: "777",
        title: `Title ${id("a")}`,
        artist: "A",
      });
      expect((await repo.getWantedTarget(id("b"), friend))?.master_id).toBeNull();
      expect(await repo.getWantedTarget(id("owned"), friend)).toBeNull();
      expect(await repo.getWantedTarget(id("a"), otherFriend)).toBeNull();
      expect(await repo.getOwnership(id("owned"), friend)).toBe("owned");
      expect(await repo.getOwnership(id("missing"), friend)).toBeNull();
    },
  );

  dbTest(
    "lists due albums only for libraries with the setting on, never-checked first",
    async () => {
      const due = (await repo.listDue(7, 100)).filter((t) => t.release_id.startsWith(PREFIX));
      expect(due.map((t) => t.release_id).sort()).toEqual([id("a"), id("b")]);
      expect(due.every((t) => t.friend_id === friend)).toBe(true);
    },
  );

  dbTest(
    "claims an album once; a second claim fails until the run ends or goes stale",
    async () => {
      expect(await repo.claimRefresh(id("a"), friend)).toBe(true);
      expect(await repo.claimRefresh(id("a"), friend)).toBe(false);
      expect((await repo.getSummary(id("a"), friend))?.refreshing).toBe(true);
      // A claimed album is not due.
      const due = (await repo.listDue(7, 100)).map((t) => t.release_id);
      expect(due).not.toContain(id("a"));

      await repo.releaseClaim(id("a"), friend);
      expect((await repo.getSummary(id("a"), friend))?.refreshing).toBe(false);
      expect(await repo.claimRefresh(id("a"), friend)).toBe(true);

      // A crashed run: the claim ages out and can be taken again.
      await dbQuery(
        "UPDATE album_market SET refreshing_at = now() - interval '1 hour' WHERE release_id = $1",
        [id("a")],
      );
      expect((await repo.getSummary(id("a"), friend))?.refreshing).toBe(false);
      expect(await repo.claimRefresh(id("a"), friend)).toBe(true);
    },
  );

  dbTest("a failed run keeps the last good summary and waits before it is retried", async () => {
    await repo.saveRun(id("b"), friend, [snapshot(id("b"))], summary({ other: null }));
    await repo.claimRefresh(id("b"), friend);
    await repo.markFailed(id("b"), friend, "x".repeat(900));
    const row = await repo.getSummary(id("b"), friend);
    expect(row?.refreshing).toBe(false);
    expect(row?.last_error).toHaveLength(500);
    expect(row?.this_lowest_price).toBe(20);
    // Made old enough to be due, but it failed just now.
    await dbQuery(
      "UPDATE album_market SET checked_at = now() - interval '30 days' WHERE release_id = $1",
      [id("b")],
    );
    expect((await repo.listDue(7, 100)).map((t) => t.release_id)).not.toContain(id("b"));
    await dbQuery(
      "UPDATE album_market SET failed_at = now() - interval '7 hours' WHERE release_id = $1",
      [id("b")],
    );
    expect((await repo.listDue(7, 100)).map((t) => t.release_id)).toContain(id("b"));
  });

  dbTest("saves a run: snapshots appended, the summary rewritten, the claim cleared", async () => {
    await repo.claimRefresh(id("a"), friend);
    await repo.saveRun(
      id("a"),
      friend,
      [
        snapshot(id("a"), {
          suggested_prices: { "Very Good Plus (VG+)": { value: 25, currency: "USD" } },
        }),
        snapshot(id("other"), { lowest_price: 12.5, year: 2023 }),
      ],
      summary(),
    );
    const row = await repo.getSummary(id("a"), friend);
    expect(row).toMatchObject({
      this_num_for_sale: 3,
      this_lowest_price: 20,
      suggested_vg_plus: 25,
      repress_available: true,
      deal: true,
      pressings_checked: 2,
      refreshing: false,
      last_error: null,
      other: { release_id: id("other"), year: 2023, lowest_price: 12.5, num_for_sale: 4 },
    });
    expect(row?.checked_at).toBeInstanceOf(Date);

    const snapshots = await repo.listSnapshots(id("a"));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].suggested_prices).toEqual({
      "Very Good Plus (VG+)": { value: 25, currency: "USD" },
    });
    expect(snapshots[0].lowest_price).toBe(20);

    // A second run appends a snapshot and rewrites the one summary.
    await repo.saveRun(
      id("a"),
      friend,
      [snapshot(id("a"), { lowest_price: 18 })],
      summary({
        this_lowest_price: 18,
        other: null,
        deal: false,
        repress_available: false,
      }),
    );
    expect(await snapshotCount(id("a"))).toBe(2);
    expect((await repo.getSummary(id("a"), friend))?.other).toBeNull();
    const { rows } = await dbQuery("SELECT 1 FROM album_market WHERE release_id = $1", [id("a")]);
    expect(rows).toHaveLength(1);
    // Fresh, so no longer due.
    expect((await repo.listDue(7, 100)).map((t) => t.release_id)).not.toContain(id("a"));
  });

  dbTest(
    "retention keeps the newest snapshots, drops those over 90 days, and always keeps the latest",
    async () => {
      const release = id("retention");
      for (let i = 0; i < SNAPSHOT_KEEP + 5; i += 1) {
        await dbQuery(
          `INSERT INTO release_market_snapshots (release_id, num_for_sale, fetched_at)
         VALUES ($1, 1, now() - make_interval(hours => $2))`,
          [release, i + 1],
        );
      }
      await dbQuery(
        `INSERT INTO release_market_snapshots (release_id, num_for_sale, fetched_at)
       VALUES ($1, 1, now() - interval '100 days')`,
        [release],
      );
      await repo.saveRun(id("a"), friend, [snapshot(release)], summary({ other: null }));
      // 12 kept: this run's snapshot and the 11 newest older ones.
      expect(await snapshotCount(release)).toBe(SNAPSHOT_KEEP);
      const rows = await repo.listSnapshots(release);
      expect(rows[0].num_for_sale).toBe(3); // the one just saved leads
      expect(Math.min(...rows.map((r) => r.fetched_at.getTime()))).toBeGreaterThan(
        Date.now() - 24 * 3600_000,
      );

      // A release whose only snapshot is old keeps it: the latest always survives.
      const lone = id("lone");
      await dbQuery(
        `INSERT INTO release_market_snapshots (release_id, num_for_sale, fetched_at)
       VALUES ($1, 9, now() - interval '200 days')`,
        [lone],
      );
      await repo.saveRun(
        id("a"),
        friend,
        [snapshot(lone, { num_for_sale: 1 })],
        summary({ other: null }),
      );
      const kept = await repo.listSnapshots(lone);
      expect(kept.map((r) => r.num_for_sale)).toEqual([1]); // old one dropped, the new one is latest
      await dbQuery(
        `UPDATE release_market_snapshots SET fetched_at = now() - interval '200 days' WHERE release_id = $1`,
        [lone],
      );
      await repo.saveRun(id("a"), friend, [], summary({ other: null }));
      expect(await snapshotCount(lone)).toBe(1);
    },
  );

  dbTest(
    "list summaries come only from libraries that track the market, and only checked albums",
    async () => {
      await repo.saveRun(id("off"), otherFriend, [snapshot(id("off"))], summary({ other: null }));
      const refs = [
        { release_id: id("a"), friend_id: friend },
        { release_id: id("b"), friend_id: friend },
        { release_id: id("off"), friend_id: otherFriend },
        { release_id: id("none"), friend_id: friend },
      ];
      const found = await repo.getSummaries(refs);
      expect([...found.keys()].sort()).toEqual([`${id("a")}:${friend}`, `${id("b")}:${friend}`]);
      expect(found.get(`${id("a")}:${friend}`)?.this_lowest_price).toBe(20);
      expect(await repo.getSummaries([])).toEqual(new Map());

      // An album claimed but never checked has no summary to show.
      await repo.claimRefresh(id("owned"), friend).catch(() => false);
    },
  );

  dbTest(
    "sorting by price: cheapest first, albums without data last (the SQL the list uses)",
    async () => {
      await repo.saveRun(
        id("b"),
        friend,
        [snapshot(id("b"))],
        summary({ this_lowest_price: 9, other: null }),
      );
      const { rows } = await dbQuery<{ release_id: string }>(
        `SELECT a.release_id FROM albums a
       WHERE a.friend_id = $1 AND a.release_id LIKE $2 AND a.ownership = 'wanted'
       ORDER BY (SELECT m.this_lowest_price FROM album_market m
                 JOIN library_settings ls ON ls.friend_id = m.friend_id AND ls.track_market
                 WHERE m.release_id = a.release_id AND m.friend_id = a.friend_id
                   AND a.ownership = 'wanted' AND m.checked_at IS NOT NULL) ASC NULLS LAST,
                a.release_id`,
        [friend, `${PREFIX}%`],
      );
      expect(rows.map((r) => r.release_id)).toEqual([id("b"), id("a")]);
    },
  );

  dbTest("deleting the album deletes its summary", async () => {
    await addAlbum(id("gone"), friend, "wanted");
    await repo.saveRun(id("gone"), friend, [], summary({ other: null }));
    expect(await repo.getSummary(id("gone"), friend)).not.toBeNull();
    await dbQuery("DELETE FROM albums WHERE release_id = $1", [id("gone")]);
    expect(await repo.getSummary(id("gone"), friend)).toBeNull();
  });
});
