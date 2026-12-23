// Per-file databases for the integration project (#1636). DATABASE_URL names a
// migrated database; it becomes the template and every test file clones it, which
// takes tens of milliseconds, against a re-run of every migration.
import { Client } from "pg";

export const TEMPLATE_ENV = "INTEGRATION_TEMPLATE_URL";

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

export default async function setup() {
  if (process.env.RUN_DB_TESTS !== "1") return;
  const source = process.env.DATABASE_URL;
  if (!source) throw new Error("RUN_DB_TESTS=1 needs DATABASE_URL, a migrated disposable Postgres");

  const template = `${new URL(source).pathname.slice(1)}_template`;
  const admin = new Client({ connectionString: withDatabase(source, "postgres") });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`);
    // The source must have no other connections while it is copied.
    await admin.query(
      `CREATE DATABASE "${template}" TEMPLATE "${new URL(source).pathname.slice(1)}"`,
    );
  } finally {
    await admin.end();
  }
  process.env[TEMPLATE_ENV] = withDatabase(source, template);

  return async () => {
    const closing = new Client({ connectionString: withDatabase(source, "postgres") });
    await closing.connect();
    try {
      await closing.query(`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`);
    } finally {
      await closing.end();
    }
  };
}
