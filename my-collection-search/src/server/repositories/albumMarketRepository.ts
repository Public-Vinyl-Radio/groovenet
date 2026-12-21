/**
 * Discogs marketplace data for wanted albums (#1396, epic #1383).
 *
 * `release_market_snapshots` is append-only history, one row per Discogs
 * release per refresh run. `album_market` holds the evaluated summary for one
 * wanted album, rewritten each run, which lists and price sorting read.
 */
import type { PoolClient } from "pg";
import { dbQuery, withDbTransaction } from "@/lib/serverDb";

/** A refresh claimed longer ago than this is a crashed run, and may be claimed again. */
export const REFRESH_CLAIM_MINUTES = 15;
/** After a failed run the album waits this long before the job retries it. */
export const FAILURE_RETRY_HOURS = 6;
/** Snapshots kept per release (the latest is always kept) and for how long. */
export const SNAPSHOT_KEEP = 12;
export const SNAPSHOT_MAX_AGE_DAYS = 90;

export type SnapshotInput = {
  release_id: string;
  master_id: string | null;
  num_for_sale: number;
  lowest_price: number | null;
  currency: string | null;
  suggested_prices: Record<string, { value: number; currency: string }> | null;
  year: number | null;
  label: string | null;
  country: string | null;
  format: string | null;
};

export type SnapshotRow = SnapshotInput & { id: string; fetched_at: Date };

/** What a refresh learned about one wanted album. */
export type MarketSummaryInput = {
  master_id: string | null;
  this_num_for_sale: number;
  this_lowest_price: number | null;
  this_currency: string | null;
  suggested_vg_plus: number | null;
  suggested_currency: string | null;
  other: {
    release_id: string;
    year: number | null;
    label: string | null;
    country: string | null;
    format: string | null;
    num_for_sale: number;
    lowest_price: number | null;
    currency: string | null;
  } | null;
  repress_available: boolean;
  deal: boolean;
  pressings_checked: number;
};

type SummaryDbRow = {
  release_id: string;
  friend_id: number;
  master_id: string | null;
  this_num_for_sale: number | null;
  this_lowest_price: string | null;
  this_currency: string | null;
  suggested_vg_plus: string | null;
  suggested_currency: string | null;
  other_release_id: string | null;
  other_year: number | null;
  other_label: string | null;
  other_country: string | null;
  other_format: string | null;
  other_num_for_sale: number | null;
  other_lowest_price: string | null;
  other_currency: string | null;
  repress_available: boolean;
  deal: boolean;
  pressings_checked: number;
  checked_at: Date | null;
  refreshing_at: Date | null;
  last_error: string | null;
};

export type MarketSummaryRow = {
  release_id: string;
  friend_id: number;
  master_id: string | null;
  this_num_for_sale: number | null;
  this_lowest_price: number | null;
  this_currency: string | null;
  suggested_vg_plus: number | null;
  suggested_currency: string | null;
  other: {
    release_id: string;
    year: number | null;
    label: string | null;
    country: string | null;
    format: string | null;
    num_for_sale: number;
    lowest_price: number | null;
    currency: string | null;
  } | null;
  repress_available: boolean;
  deal: boolean;
  pressings_checked: number;
  checked_at: Date | null;
  refreshing: boolean;
  last_error: string | null;
};

/** A wanted album waiting for a refresh, with what the job needs to look it up. */
export type MarketTarget = {
  release_id: string;
  friend_id: number;
  master_id: string | null;
  /** For the price banner (#1578). */
  title?: string | null;
  artist?: string | null;
};

const num = (value: string | number | null): number | null =>
  value == null ? null : Number(value);

const toSummary = (row: SummaryDbRow & { refreshing: boolean }): MarketSummaryRow => ({
  release_id: row.release_id,
  friend_id: row.friend_id,
  master_id: row.master_id,
  this_num_for_sale: row.this_num_for_sale,
  this_lowest_price: num(row.this_lowest_price),
  this_currency: row.this_currency,
  suggested_vg_plus: num(row.suggested_vg_plus),
  suggested_currency: row.suggested_currency,
  other: row.other_release_id
    ? {
        release_id: row.other_release_id,
        year: row.other_year,
        label: row.other_label,
        country: row.other_country,
        format: row.other_format,
        num_for_sale: row.other_num_for_sale ?? 0,
        lowest_price: num(row.other_lowest_price),
        currency: row.other_currency,
      }
    : null,
  repress_available: row.repress_available,
  deal: row.deal,
  pressings_checked: row.pressings_checked,
  checked_at: row.checked_at,
  refreshing: row.refreshing,
  last_error: row.last_error,
});

type Queryable = Pick<PoolClient, "query">;

export class AlbumMarketRepository {
  /** The wanted album a refresh would look up, with its master; null when it isn't wanted. */
  async getWantedTarget(releaseId: string, friendId: number): Promise<MarketTarget | null> {
    const { rows } = await dbQuery<MarketTarget>(
      `SELECT a.release_id, a.friend_id, f.master_id::text AS master_id, a.title, a.artist
       FROM albums a
       LEFT JOIN album_release_facts f ON f.album_id = a.id
       WHERE a.release_id = $1 AND a.friend_id = $2 AND a.ownership = 'wanted'`,
      [releaseId, friendId],
    );
    return rows[0] ?? null;
  }

  /**
   * Wanted albums of libraries that track the market whose summary is missing or
   * older than `intervalDays`, never-checked first, then oldest. An album that
   * failed lately, or is being refreshed now, waits.
   */
  async listDue(intervalDays: number, limit: number): Promise<MarketTarget[]> {
    const { rows } = await dbQuery<MarketTarget>(
      `SELECT a.release_id, a.friend_id, f.master_id::text AS master_id, a.title, a.artist
       FROM albums a
       JOIN library_settings s ON s.friend_id = a.friend_id AND s.track_market
       LEFT JOIN album_release_facts f ON f.album_id = a.id
       LEFT JOIN album_market m ON m.release_id = a.release_id AND m.friend_id = a.friend_id
       WHERE a.ownership = 'wanted'
         AND (m.checked_at IS NULL OR m.checked_at < now() - make_interval(days => $1))
         AND (m.failed_at IS NULL OR m.failed_at < now() - make_interval(hours => $2))
         AND (m.refreshing_at IS NULL
              OR m.refreshing_at < now() - make_interval(mins => $3))
       ORDER BY m.checked_at ASC NULLS FIRST, a.release_id, a.friend_id
       LIMIT $4`,
      [intervalDays, FAILURE_RETRY_HOURS, REFRESH_CLAIM_MINUTES, limit],
    );
    return rows;
  }

  /** Claim an album for a refresh; false when one is already running (and not stale). */
  async claimRefresh(releaseId: string, friendId: number): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `INSERT INTO album_market (release_id, friend_id, refreshing_at)
       VALUES ($1, $2, now())
       ON CONFLICT (friend_id, release_id) DO UPDATE SET refreshing_at = now()
       WHERE album_market.refreshing_at IS NULL
          OR album_market.refreshing_at < now() - make_interval(mins => $3)`,
      [releaseId, friendId, REFRESH_CLAIM_MINUTES],
    );
    return (rowCount ?? 0) > 0;
  }

  /** The run failed: release the claim and remember why. Keeps the last good summary. */
  async markFailed(releaseId: string, friendId: number, error: string): Promise<void> {
    await dbQuery(
      `UPDATE album_market
       SET refreshing_at = NULL, failed_at = now(), last_error = $3
       WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId, error.slice(0, 500)],
    );
  }

  /** A run that stopped without a result (the setting went off): release the claim only. */
  async releaseClaim(releaseId: string, friendId: number): Promise<void> {
    await dbQuery(
      `UPDATE album_market SET refreshing_at = NULL WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
  }

  /**
   * Store a finished run: one snapshot per pressing, the album's summary, and
   * retention, in one transaction so a half-written run never shows.
   */
  async saveRun(
    releaseId: string,
    friendId: number,
    snapshots: readonly SnapshotInput[],
    summary: MarketSummaryInput,
  ): Promise<void> {
    await withDbTransaction(async (client) => {
      for (const snapshot of snapshots) await this.insertSnapshot(client, snapshot);
      await this.upsertSummary(client, releaseId, friendId, summary);
      await this.pruneSnapshots(
        client,
        snapshots.map((snapshot) => snapshot.release_id),
      );
    });
  }

  private async insertSnapshot(client: Queryable, s: SnapshotInput): Promise<void> {
    await client.query(
      `INSERT INTO release_market_snapshots
         (release_id, master_id, num_for_sale, lowest_price, currency, suggested_prices,
          year, label, country, format)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        s.release_id,
        s.master_id,
        s.num_for_sale,
        s.lowest_price,
        s.currency,
        s.suggested_prices ? JSON.stringify(s.suggested_prices) : null,
        s.year,
        s.label,
        s.country,
        s.format,
      ],
    );
  }

  private async upsertSummary(
    client: Queryable,
    releaseId: string,
    friendId: number,
    s: MarketSummaryInput,
  ): Promise<void> {
    await client.query(
      `INSERT INTO album_market
         (release_id, friend_id, master_id, this_num_for_sale, this_lowest_price, this_currency,
          suggested_vg_plus, suggested_currency, other_release_id, other_year, other_label,
          other_country, other_format, other_num_for_sale, other_lowest_price, other_currency,
          repress_available, deal, pressings_checked, checked_at, refreshing_at, failed_at,
          last_error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
               $17, $18, $19, now(), NULL, NULL, NULL)
       ON CONFLICT (friend_id, release_id) DO UPDATE SET
         master_id = EXCLUDED.master_id,
         this_num_for_sale = EXCLUDED.this_num_for_sale,
         this_lowest_price = EXCLUDED.this_lowest_price,
         this_currency = EXCLUDED.this_currency,
         suggested_vg_plus = EXCLUDED.suggested_vg_plus,
         suggested_currency = EXCLUDED.suggested_currency,
         other_release_id = EXCLUDED.other_release_id,
         other_year = EXCLUDED.other_year,
         other_label = EXCLUDED.other_label,
         other_country = EXCLUDED.other_country,
         other_format = EXCLUDED.other_format,
         other_num_for_sale = EXCLUDED.other_num_for_sale,
         other_lowest_price = EXCLUDED.other_lowest_price,
         other_currency = EXCLUDED.other_currency,
         repress_available = EXCLUDED.repress_available,
         deal = EXCLUDED.deal,
         pressings_checked = EXCLUDED.pressings_checked,
         checked_at = now(),
         refreshing_at = NULL,
         failed_at = NULL,
         last_error = NULL`,
      [
        releaseId,
        friendId,
        s.master_id,
        s.this_num_for_sale,
        s.this_lowest_price,
        s.this_currency,
        s.suggested_vg_plus,
        s.suggested_currency,
        s.other?.release_id ?? null,
        s.other?.year ?? null,
        s.other?.label ?? null,
        s.other?.country ?? null,
        s.other?.format ?? null,
        s.other?.num_for_sale ?? null,
        s.other?.lowest_price ?? null,
        s.other?.currency ?? null,
        s.repress_available,
        s.deal,
        s.pressings_checked,
      ],
    );
  }

  /**
   * Retention for the given releases: only the newest `SNAPSHOT_KEEP` snapshots
   * and nothing older than `SNAPSHOT_MAX_AGE_DAYS`, but always the latest.
   */
  private async pruneSnapshots(client: Queryable, releaseIds: readonly string[]): Promise<void> {
    if (releaseIds.length === 0) return;
    await client.query(
      `DELETE FROM release_market_snapshots s
       USING (
         SELECT id, fetched_at,
                row_number() OVER (PARTITION BY release_id ORDER BY fetched_at DESC, id DESC) AS rn
         FROM release_market_snapshots
         WHERE release_id = ANY($1::text[])
       ) r
       WHERE s.id = r.id
         AND r.rn > 1
         AND (r.rn > $2 OR r.fetched_at < now() - make_interval(days => $3))`,
      [releaseIds, SNAPSHOT_KEEP, SNAPSHOT_MAX_AGE_DAYS],
    );
  }

  /** The album's evaluated summary; null before the first claim or run. */
  async getSummary(releaseId: string, friendId: number): Promise<MarketSummaryRow | null> {
    const { rows } = await dbQuery<SummaryDbRow & { refreshing: boolean }>(
      `SELECT m.*, (m.refreshing_at IS NOT NULL
                    AND m.refreshing_at >= now() - make_interval(mins => $3)) AS refreshing
       FROM album_market m
       WHERE m.release_id = $1 AND m.friend_id = $2`,
      [releaseId, friendId, REFRESH_CLAIM_MINUTES],
    );
    return rows[0] ? toSummary(rows[0]) : null;
  }

  /** The album's ownership; null when there is no such album. */
  async getOwnership(releaseId: string, friendId: number): Promise<string | null> {
    const { rows } = await dbQuery<{ ownership: string }>(
      `SELECT ownership FROM albums WHERE release_id = $1 AND friend_id = $2`,
      [releaseId, friendId],
    );
    return rows[0]?.ownership ?? null;
  }

  /** Summaries of already-checked albums in libraries that track the market, keyed `release_id:friend_id`, for list badges. */
  async getSummaries(
    refs: ReadonlyArray<{ release_id: string; friend_id: number }>,
  ): Promise<Map<string, MarketSummaryRow>> {
    const out = new Map<string, MarketSummaryRow>();
    if (refs.length === 0) return out;
    const { rows } = await dbQuery<SummaryDbRow & { refreshing: boolean }>(
      `SELECT m.*, false AS refreshing
       FROM album_market m
       JOIN unnest($1::text[], $2::int[]) AS r(release_id, friend_id)
         ON r.release_id = m.release_id AND r.friend_id = m.friend_id
       JOIN library_settings s ON s.friend_id = m.friend_id AND s.track_market
       WHERE m.checked_at IS NOT NULL`,
      [refs.map((r) => r.release_id), refs.map((r) => r.friend_id)],
    );
    for (const row of rows) out.set(`${row.release_id}:${row.friend_id}`, toSummary(row));
    return out;
  }

  /** A release's snapshots, newest first. */
  async listSnapshots(releaseId: string): Promise<SnapshotRow[]> {
    const { rows } = await dbQuery<
      Omit<SnapshotRow, "lowest_price" | "master_id"> & {
        lowest_price: string | null;
        master_id: string | null;
      }
    >(
      `SELECT id::text, release_id, master_id::text AS master_id, num_for_sale, lowest_price,
              currency, suggested_prices, year, label, country, format, fetched_at
       FROM release_market_snapshots
       WHERE release_id = $1
       ORDER BY fetched_at DESC, id DESC`,
      [releaseId],
    );
    return rows.map((row) => ({ ...row, lowest_price: num(row.lowest_price) }));
  }
}

export const albumMarketRepository = new AlbumMarketRepository();
