import { dbQuery } from "@/lib/serverDb";

/** A `download_providers` row: the registry's memory of a provider (#1676). */
export type DownloadProviderRow = {
  id: string;
  name: string;
  version: string;
  kind: string;
  contract: number;
  enabled: boolean;
  manifest: Record<string, unknown>;
  health: Record<string, unknown>;
  first_seen_at: Date;
  last_heartbeat_at: Date;
};

export type DownloadProviderUpsert = Pick<
  DownloadProviderRow,
  "id" | "name" | "version" | "kind" | "contract" | "manifest" | "health"
>;

const COLUMNS =
  "id, name, version, kind, contract, enabled, manifest, health, first_seen_at, last_heartbeat_at";

export const downloadProviderRepository = {
  /**
   * A heartbeat. First sight inserts; later ones refresh everything the provider
   * says about itself and keep `enabled` and `first_seen_at`, which are the app's.
   */
  async upsertHeartbeat(row: DownloadProviderUpsert): Promise<DownloadProviderRow> {
    const { rows } = await dbQuery<DownloadProviderRow>(
      `INSERT INTO download_providers (id, name, version, kind, contract, manifest, health)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         version = EXCLUDED.version,
         kind = EXCLUDED.kind,
         contract = EXCLUDED.contract,
         manifest = EXCLUDED.manifest,
         health = EXCLUDED.health,
         last_heartbeat_at = now()
       RETURNING ${COLUMNS}`,
      [
        row.id,
        row.name,
        row.version,
        row.kind,
        row.contract,
        JSON.stringify(row.manifest),
        JSON.stringify(row.health),
      ],
    );
    return rows[0];
  },

  async list(): Promise<DownloadProviderRow[]> {
    const { rows } = await dbQuery<DownloadProviderRow>(
      `SELECT ${COLUMNS} FROM download_providers ORDER BY id`,
    );
    return rows;
  },

  async get(id: string): Promise<DownloadProviderRow | null> {
    const { rows } = await dbQuery<DownloadProviderRow>(
      `SELECT ${COLUMNS} FROM download_providers WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  },
};
