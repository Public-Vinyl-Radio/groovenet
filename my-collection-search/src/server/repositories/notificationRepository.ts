import { dbQuery, withDbTransaction } from "@/lib/serverDb";

/**
 * Banner notifications (#1577): the targets a household profile's banners go
 * to, and the outbox the drainer sends from. Addresses are device tokens, so
 * callers never log them.
 */
export type NotificationChannel = "apns";

/** The APNs host a token belongs to; null when unknown (#1610). */
export type TargetEnvironment = "sandbox" | "production";

export type NotificationTargetInput = {
  apiTokenId: string;
  userId: string;
  channel: NotificationChannel;
  address: string;
  environment?: TargetEnvironment | null;
};

export type NotificationTarget = {
  id: string;
  channel: NotificationChannel;
  address: string;
  environment: TargetEnvironment | null;
};

export type NotificationInput = {
  userId: string;
  category: string;
  title: string;
  body: string;
  deepLink?: string | null;
  dedupeKey?: string | null;
};

export type ClaimedNotification = {
  id: string;
  user_id: string;
  category: string;
  title: string;
  body: string;
  deep_link: string | null;
  dedupe_key: string | null;
  attempts: number;
};

/**
 * What the drainer made of one claimed row. `sent`: at least one target has it.
 * `retry`: nothing reached a target this time. `give_up`: nothing will (no
 * targets). `dropTargetIds` are targets APNs said are gone for good.
 */
export type DeliveryResult =
  | { outcome: "sent"; dropTargetIds: string[] }
  | { outcome: "retry"; dropTargetIds: string[]; error: string }
  | { outcome: "give_up"; dropTargetIds: string[]; error: string };

export type DrainSummary = { claimed: number; sent: number; retried: number; failed: number };

/** Attempts before a row is abandoned, and the retry delay: 30 s doubling, at most an hour. */
export const MAX_ATTEMPTS = 6;
export const BASE_BACKOFF_SECONDS = 30;
export const MAX_BACKOFF_SECONDS = 3600;

export function backoffSeconds(attempts: number): number {
  return Math.min(MAX_BACKOFF_SECONDS, BASE_BACKOFF_SECONDS * 2 ** Math.max(0, attempts - 1));
}

// A revoked household token takes its device's targets out of delivery.
const LIVE_TARGETS = `
  SELECT t.id, t.channel, t.address, t.environment FROM notification_targets t
    JOIN api_tokens a ON a.id = t.api_token_id AND a.revoked_at IS NULL
   WHERE t.user_id = $1 AND t.enabled
   ORDER BY t.created_at`;

export type NotificationState = "sent" | "retrying" | "given_up";

export type NotificationStatus = {
  targets: { total: number; sandbox: number; production: number; unknown: number };
  notifications: Record<NotificationState, number>;
  recent: {
    id: string;
    category: string;
    state: NotificationState;
    attempts: number;
    last_error: string | null;
    created_at: string;
  }[];
};

const STATE_SQL = `(CASE WHEN sent_at IS NOT NULL THEN 'sent'
                         WHEN failed_at IS NOT NULL THEN 'given_up'
                         ELSE 'retrying' END)`;

export const notificationRepository = {
  /**
   * Stores a device's address for a profile, idempotently. An address reported
   * by another device or profile moves there. `changed` is false when it was
   * already stored exactly so. An environment the app reports is kept; one it
   * doesn't report leaves what was learned (#1610).
   */
  async registerTarget(input: NotificationTargetInput): Promise<{ changed: boolean }> {
    const { rows } = await dbQuery<{ changed: boolean }>(
      `WITH upserted AS (
         INSERT INTO notification_targets (user_id, api_token_id, channel, address, environment)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (address) DO UPDATE
           SET user_id = EXCLUDED.user_id, api_token_id = EXCLUDED.api_token_id,
               channel = EXCLUDED.channel, enabled = true, updated_at = now(),
               environment = COALESCE(EXCLUDED.environment, notification_targets.environment)
           WHERE notification_targets.user_id IS DISTINCT FROM EXCLUDED.user_id
              OR notification_targets.api_token_id IS DISTINCT FROM EXCLUDED.api_token_id
              OR notification_targets.channel IS DISTINCT FROM EXCLUDED.channel
              OR NOT notification_targets.enabled
              OR (EXCLUDED.environment IS NOT NULL
                  AND notification_targets.environment IS DISTINCT FROM EXCLUDED.environment)
         RETURNING 1
       )
       SELECT EXISTS (SELECT 1 FROM upserted) AS changed`,
      [input.userId, input.apiTokenId, input.channel, input.address, input.environment ?? null],
    );
    return { changed: rows[0]?.changed ?? false };
  },

  /** Remembers which host accepted an address whose environment was unknown (#1610). */
  async setTargetEnvironment(address: string, environment: TargetEnvironment): Promise<void> {
    await dbQuery("UPDATE notification_targets SET environment = $2 WHERE address = $1", [
      address,
      environment,
    ]);
  },

  /** Deletes one device's targets: the one address given, or all of them. */
  async removeTargets(apiTokenId: string, address?: string): Promise<number> {
    const result = await dbQuery(
      `DELETE FROM notification_targets
        WHERE api_token_id = $1 AND ($2::text IS NULL OR address = $2)`,
      [apiTokenId, address ?? null],
    );
    return result.rowCount ?? 0;
  },

  /** How many live targets a profile has. */
  async countTargets(userId: string): Promise<number> {
    const { rows } = await dbQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM (${LIVE_TARGETS}) live`,
      [userId],
    );
    return rows[0]?.n ?? 0;
  },

  /**
   * Delivery state for the owner's status view (#1616): live targets by APNs
   * host, the last `days` days of notifications by state, and the latest few.
   * `last_error` holds Apple's reason, never a token.
   */
  async status(days = 7, recent = 5): Promise<NotificationStatus> {
    const [targets, counts, latest] = await Promise.all([
      dbQuery<{ environment: TargetEnvironment | null; n: number }>(
        `SELECT t.environment, count(*)::int AS n FROM notification_targets t
           JOIN api_tokens a ON a.id = t.api_token_id AND a.revoked_at IS NULL
          WHERE t.enabled GROUP BY t.environment`,
      ),
      dbQuery<{ state: NotificationState; n: number }>(
        `SELECT ${STATE_SQL} AS state, count(*)::int AS n FROM notifications
          WHERE created_at > now() - make_interval(days => $1) GROUP BY 1`,
        [days],
      ),
      dbQuery<NotificationStatus["recent"][number]>(
        `SELECT id, category, ${STATE_SQL} AS state, attempts, last_error,
                created_at::text AS created_at
           FROM notifications ORDER BY created_at DESC LIMIT $1`,
        [recent],
      ),
    ]);
    const by = (environment: TargetEnvironment | null) =>
      targets.rows.find((r) => r.environment === environment)?.n ?? 0;
    const sandbox = by("sandbox");
    const production = by("production");
    const unknown = by(null);
    const count = (state: NotificationState) => counts.rows.find((r) => r.state === state)?.n ?? 0;
    return {
      targets: { total: sandbox + production + unknown, sandbox, production, unknown },
      notifications: {
        sent: count("sent"),
        retrying: count("retrying"),
        given_up: count("given_up"),
      },
      recent: latest.rows,
    };
  },

  /** The categories a profile has chosen, each on or off. Anything absent follows the registry's default. */
  async getPreferences(userId: string): Promise<Record<string, boolean>> {
    const { rows } = await dbQuery<{ category: string; enabled: boolean }>(
      `SELECT category, enabled FROM notification_preferences WHERE user_id = $1`,
      [userId],
    );
    return Object.fromEntries(rows.map((row) => [row.category, row.enabled]));
  },

  /** Stores a profile's choices, idempotently; the last value for a category wins. */
  async setPreferences(
    userId: string,
    choices: Array<{ category: string; enabled: boolean }>,
  ): Promise<void> {
    const latest = new Map(choices.map((choice) => [choice.category, choice.enabled]));
    await dbQuery(
      `INSERT INTO notification_preferences (user_id, category, enabled)
       SELECT $1, c.category, c.enabled
         FROM unnest($2::text[], $3::boolean[]) AS c(category, enabled)
       ON CONFLICT (user_id, category)
         DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
      [userId, [...latest.keys()], [...latest.values()]],
    );
  },

  /**
   * Inserts one outbox row. With a dedupe key that already has a row waiting
   * for this profile, nothing is added and `id` is that row's.
   */
  async enqueue(input: NotificationInput): Promise<{ id: string; created: boolean }> {
    const values = [
      input.userId,
      input.category,
      input.title,
      input.body,
      input.deepLink ?? null,
      input.dedupeKey ?? null,
    ];
    const inserted = await dbQuery<{ id: string }>(
      `INSERT INTO notifications (user_id, category, title, body, deep_link, dedupe_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, dedupe_key)
         WHERE dedupe_key IS NOT NULL AND sent_at IS NULL AND failed_at IS NULL
         DO NOTHING
       RETURNING id`,
      values,
    );
    if (inserted.rows[0]) return { id: inserted.rows[0].id, created: true };
    const existing = await dbQuery<{ id: string }>(
      `SELECT id FROM notifications
        WHERE user_id = $1 AND dedupe_key = $2 AND sent_at IS NULL AND failed_at IS NULL`,
      [input.userId, input.dedupeKey ?? null],
    );
    return { id: existing.rows[0]?.id ?? "", created: false };
  },

  /**
   * Claims up to `limit` due rows and hands each to `deliver`, in one
   * transaction. FOR UPDATE SKIP LOCKED means a second drainer (the other
   * blue/green colour) passes over rows this one holds, and by the time the
   * locks go the rows are marked sent or rescheduled, so none goes out twice.
   */
  async drain(
    limit: number,
    deliver: (
      notification: ClaimedNotification,
      targets: NotificationTarget[],
    ) => Promise<DeliveryResult>,
  ): Promise<DrainSummary> {
    return withDbTransaction(async (client) => {
      const { rows } = await client.query<ClaimedNotification>(
        `SELECT id, user_id, category, title, body, deep_link, dedupe_key, attempts
           FROM notifications
          WHERE sent_at IS NULL AND failed_at IS NULL AND next_attempt_at <= now()
          ORDER BY next_attempt_at, created_at
          LIMIT $1
          FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      const summary: DrainSummary = { claimed: rows.length, sent: 0, retried: 0, failed: 0 };
      for (const row of rows) {
        const targets = (await client.query<NotificationTarget>(LIVE_TARGETS, [row.user_id])).rows;
        const result = await deliver(row, targets);
        if (result.dropTargetIds.length) {
          await client.query("DELETE FROM notification_targets WHERE id = ANY($1::uuid[])", [
            result.dropTargetIds,
          ]);
        }
        const attempts = row.attempts + 1;
        if (result.outcome === "sent") {
          await client.query(
            `UPDATE notifications SET sent_at = now(), attempts = $2, last_error = NULL WHERE id = $1`,
            [row.id, attempts],
          );
          summary.sent++;
        } else if (result.outcome === "give_up" || attempts >= MAX_ATTEMPTS) {
          await client.query(
            `UPDATE notifications SET failed_at = now(), attempts = $2, last_error = $3 WHERE id = $1`,
            [row.id, attempts, result.error],
          );
          summary.failed++;
        } else {
          await client.query(
            `UPDATE notifications
                SET attempts = $2, last_error = $3,
                    next_attempt_at = now() + make_interval(secs => $4)
              WHERE id = $1`,
            [row.id, attempts, result.error, backoffSeconds(attempts)],
          );
          summary.retried++;
        }
      }
      return summary;
    });
  },
};
