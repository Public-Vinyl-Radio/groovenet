import { dbQuery } from "@/lib/serverDb";

/** `provider_settings`: one provider's values for one library (#1677, design §3.6). */
export const providerSettingsRepository = {
  async get(providerId: string, friendId: number): Promise<Record<string, unknown> | null> {
    const { rows } = await dbQuery<{ values: Record<string, unknown> }>(
      "SELECT values FROM provider_settings WHERE provider_id = $1 AND friend_id = $2",
      [providerId, friendId],
    );
    return rows[0]?.values ?? null;
  },

  /** Replaces the stored values; the caller sends the whole set. */
  async put(providerId: string, friendId: number, values: Record<string, unknown>): Promise<void> {
    await dbQuery(
      `INSERT INTO provider_settings (provider_id, friend_id, values)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (provider_id, friend_id)
       DO UPDATE SET values = EXCLUDED.values, updated_at = now()`,
      [providerId, friendId, JSON.stringify(values)],
    );
  },
};
