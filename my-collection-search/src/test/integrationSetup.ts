// Runs before each integration test file: clone the migrated template into a
// database of its own, point DATABASE_URL at it, and drop it afterwards (#1636).
import { randomBytes } from "node:crypto";
import { afterAll } from "vitest";
import { Client } from "pg";

if (process.env.RUN_DB_TESTS === "1") {
  const template = process.env.INTEGRATION_TEMPLATE_URL;
  if (!template) throw new Error("INTEGRATION_TEMPLATE_URL is set by integrationGlobalSetup");

  const admin = (database: string) => {
    const url = new URL(template);
    url.pathname = `/${database}`;
    return new Client({ connectionString: url.toString() });
  };
  const templateName = new URL(template).pathname.slice(1);
  const name = `it_${randomBytes(6).toString("hex")}`;

  const control = admin("postgres");
  await control.connect();
  try {
    // Concurrent clones of one template collide on its lock; retry briefly.
    for (let attempt = 0; ; attempt++) {
      try {
        await control.query(`CREATE DATABASE "${name}" TEMPLATE "${templateName}"`);
        break;
      } catch (error) {
        if (attempt >= 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 200));
      }
    }
  } finally {
    await control.end();
  }

  const url = new URL(template);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.toString();

  afterAll(async () => {
    // Close this file's pool first, or DROP has to evict its connections.
    const pool = globalThis.__mcsDbPool;
    globalThis.__mcsDbPool = undefined;
    await pool?.end().catch(() => {});
    const dropper = admin("postgres");
    await dropper.connect();
    try {
      await dropper.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } finally {
      await dropper.end();
    }
  });
}
