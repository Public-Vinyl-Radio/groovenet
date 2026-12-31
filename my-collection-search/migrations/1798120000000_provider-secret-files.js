/**
 * Secret files a download provider declares in its settings schema (#1724): a cookie
 * export, say. The owner uploads one in Settings; the provider fetches it over its own
 * token (`GET /api/providers/{id}/files/{key}`). One row per provider and key, for the
 * whole install: a credential belongs to an account, not to a library.
 *
 * Expand-only (#1477): a new table that the previous release neither reads nor writes.
 * The gamdl cookie file on the shared `cookie_data` volume is untouched, so the previous
 * release and a provider that still reads it keep working.
 *
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE provider_secret_files (
      provider_id text NOT NULL CHECK (provider_id ~ '^[a-z][a-z0-9-]{1,31}$'),
      key text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_-]{0,31}$'),
      filename text NOT NULL,
      content bytea NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (provider_id, key)
    );
  `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
  pgm.sql(`DROP TABLE provider_secret_files;`);
};
