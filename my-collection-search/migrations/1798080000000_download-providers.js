export const shorthands = undefined;

/**
 * The download provider registry (#1676, epic #1665): one row per provider that
 * has ever sent a heartbeat, so one that went away is listed as down instead of
 * vanishing, and the owner's per-provider switch has somewhere to live.
 *
 * Also lets an API token carry the `provider` scope, which allows only the
 * provider routes.
 *
 * Additive only (#1477): the previous release neither reads this table nor
 * writes a `provider` token, and the wider CHECK still accepts every scope it
 * does write. An old release meeting a `provider` token treats it as the
 * narrowest scope it knows (ingest routes only), never as a wider one.
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE download_providers (
      id text PRIMARY KEY CHECK (id ~ '^[a-z][a-z0-9-]{1,31}$'),
      name text NOT NULL,
      version text NOT NULL,
      kind text NOT NULL,
      contract integer NOT NULL,
      enabled boolean NOT NULL DEFAULT true,
      -- The manifest as sent (settings_schema included) and the health it reported.
      manifest jsonb NOT NULL,
      health jsonb NOT NULL,
      first_seen_at timestamptz NOT NULL DEFAULT now(),
      last_heartbeat_at timestamptz NOT NULL DEFAULT now()
    );
    ALTER TABLE api_tokens DROP CONSTRAINT IF EXISTS api_tokens_scope_check;
    ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_scope_check
      CHECK (scope IN ('read', 'write', 'ingest', 'provider'));
  `);
};

export const down = (pgm) => {
  pgm.sql(`
    DELETE FROM api_tokens WHERE scope = 'provider';
    ALTER TABLE api_tokens DROP CONSTRAINT IF EXISTS api_tokens_scope_check;
    ALTER TABLE api_tokens ADD CONSTRAINT api_tokens_scope_check
      CHECK (scope IN ('read', 'write', 'ingest'));
    DROP TABLE download_providers;
  `);
};
