import { dbQuery } from "@/lib/serverDb";

export type ProviderSecretFileMeta = {
  key: string;
  filename: string;
  size_bytes: number;
  updated_at: Date;
};

export type ProviderSecretFile = { filename: string; content: Buffer; updated_at: Date };

/** `provider_secret_files`: a provider's uploaded credentials, one row per key (#1724). */
export const providerSecretFileRepository = {
  /** What is stored for a provider, without the content. */
  async list(providerId: string): Promise<ProviderSecretFileMeta[]> {
    const { rows } = await dbQuery<ProviderSecretFileMeta>(
      `SELECT key, filename, octet_length(content)::int AS size_bytes, updated_at
         FROM provider_secret_files WHERE provider_id = $1`,
      [providerId],
    );
    return rows;
  },

  async get(providerId: string, key: string): Promise<ProviderSecretFile | null> {
    const { rows } = await dbQuery<ProviderSecretFile>(
      `SELECT filename, content, updated_at
         FROM provider_secret_files WHERE provider_id = $1 AND key = $2`,
      [providerId, key],
    );
    return rows[0] ?? null;
  },

  async put(
    providerId: string,
    key: string,
    filename: string,
    content: Buffer,
  ): Promise<ProviderSecretFileMeta> {
    const { rows } = await dbQuery<ProviderSecretFileMeta>(
      `INSERT INTO provider_secret_files (provider_id, key, filename, content)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (provider_id, key)
       DO UPDATE SET filename = EXCLUDED.filename, content = EXCLUDED.content, updated_at = now()
       RETURNING key, filename, octet_length(content)::int AS size_bytes, updated_at`,
      [providerId, key, filename, content],
    );
    return rows[0];
  },

  async delete(providerId: string, key: string): Promise<void> {
    await dbQuery("DELETE FROM provider_secret_files WHERE provider_id = $1 AND key = $2", [
      providerId,
      key,
    ]);
  },
};
