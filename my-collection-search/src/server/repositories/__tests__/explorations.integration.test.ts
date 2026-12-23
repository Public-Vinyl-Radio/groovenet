/**
 * The exploration log against a real Postgres (#1437): the table's checks,
 * the batch insert, the three reads (with topics grouped case-insensitively),
 * the dismissed lookup the Discogs exploration results use, and the wantlist
 * hook's write. Also reports the on-disk size per row, which the PR quotes.
 * Run with `just db-test explorations`; CI runs it too.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { explorationRepository } from "../explorationRepository";
import {
  defaultExplorationDeps,
  explorationDismissedLookup,
  explorationSubjects,
  explorationTopics,
  listExplorations,
  logExplorationSafely,
  logExplorations,
  type ExplorationDeps,
} from "@/server/services/explorationService";

const enabled = process.env.RUN_DB_TESTS === "1";
const dbTest = it.skipIf(!enabled);

// Ids far above anything Discogs has, so a shared database is safe.
const BASE = 9_143_700_000;
let profile = "";
let other = "";
let friend = 0;

const deps = (): ExplorationDeps => ({
  ...defaultExplorationDeps,
  ownerFriendId: async () => friend,
  ownerProfileId: async () => profile,
});

async function cleanup() {
  await dbQuery("DELETE FROM users WHERE name LIKE 'exp1437-%'");
  await dbQuery("DELETE FROM friends WHERE username LIKE 'exp1437-%'");
}

beforeAll(async () => {
  if (!enabled) return;
  await cleanup();
  const { rows } = await dbQuery<{ id: string }>(
    `INSERT INTO users (name, is_owner) VALUES ('exp1437-a', false), ('exp1437-b', false)
     RETURNING id`,
  );
  [profile, other] = rows.map((r) => r.id);
  const f = await dbQuery<{ id: number }>(
    "INSERT INTO friends (username) VALUES ('exp1437-library') RETURNING id",
  );
  friend = f.rows[0].id;
});

afterAll(async () => {
  if (!enabled) return;
  await cleanup();
  await dbPool.end();
});

describe("exploration_events (#1437)", () => {
  dbTest("refuses an action without a subject, unknown kinds and a blank topic", async () => {
    const insert = (kind: string, cols: string, values: unknown[]) =>
      dbQuery(
        `INSERT INTO exploration_events (profile_id, source, kind${cols}) VALUES ($1, 'cli', $2${values
          .map((_, i) => `, $${i + 3}`)
          .join("")})`,
        [profile, kind, ...values],
      );
    await expect(insert("passed", "", [])).rejects.toThrow(/exploration_events_subject/);
    await expect(insert("liked", ", discogs_master_id", [1])).rejects.toThrow(/check/);
    await expect(insert("shown", ", discogs_master_id, topic", [1, "  "])).rejects.toThrow(/check/);
    await expect(insert("shown", ", discogs_master_id", [0])).rejects.toThrow(/check/);
    await expect(insert("note", ", evidence", ['"text"'])).rejects.toThrow(/check/);
    await insert("note", ", evidence", ['{"note":"fine"}']);
  });

  dbTest("logs a batch, and lists it newest first with each filter", async () => {
    const logged = await logExplorations(
      profile,
      [
        { kind: "shown", topic: "Afrobeat", discogs_master_id: BASE + 1, evidence: { score: 0.9 } },
        { kind: "shown", topic: "afrobeat ", discogs_master_id: BASE + 2 },
        { kind: "passed", topic: "AFROBEAT", discogs_master_id: BASE + 2, source: "mcp" },
        { kind: "viewed", topic: "Jazz", discogs_release_id: BASE + 3, discogs_label_id: BASE + 4 },
      ],
      "genre_explore",
      deps(),
    );
    expect(logged).toBe(4);
    await logExplorations(other, [{ kind: "shown", discogs_master_id: BASE + 1 }], "cli", deps());

    const all = await listExplorations(profile, {}, deps());
    expect(all.length).toBe(5); // the note from the check test too
    expect(all.every((e) => e.profile_id === profile)).toBe(true);
    const afro = await listExplorations(profile, { topic: "AfroBeat" }, deps());
    expect(afro.map((e) => e.kind)).toEqual(["passed", "shown", "shown"]);
    expect(afro[2]).toMatchObject({
      friend_id: friend,
      source: "genre_explore",
      discogs_master_id: BASE + 1,
      evidence: { score: 0.9 },
    });
    expect(afro[0].source).toBe("mcp");
    expect(await listExplorations(profile, { kind: ["viewed"] }, deps())).toEqual([
      expect.objectContaining({ discogs_label_id: BASE + 4, discogs_release_id: BASE + 3 }),
    ]);
    expect(await listExplorations(profile, { limit: 1 }, deps())).toHaveLength(1);
    expect(
      await listExplorations(
        profile,
        { since: new Date(Date.now() + 60_000).toISOString() },
        deps(),
      ),
    ).toEqual([]);
  });

  dbTest("summarises topics case-insensitively under the latest spelling", async () => {
    const topics = await explorationTopics(profile, deps());
    expect(topics.map((t) => t.topic).sort()).toEqual(["AFROBEAT", "Jazz"]);
    expect(topics.find((t) => t.topic === "AFROBEAT")).toMatchObject({
      counts: { shown: 2, passed: 1 },
      total: 3,
    });
    expect(await explorationTopics(other, deps())).toEqual([]);
  });

  dbTest("answers the latest state per subject, and the dismissed lookup", async () => {
    const states = await explorationSubjects(
      profile,
      [`master:${BASE + 1}`, `master:${BASE + 2}`, `label:${BASE + 4}`, `artist:${BASE + 9}`],
      deps(),
    );
    expect(states.map((s) => [s.subject, s.last_action, s.dismissed])).toEqual([
      [`master:${BASE + 1}`, null, false],
      [`master:${BASE + 2}`, "passed", true],
      [`label:${BASE + 4}`, null, false],
    ]);
    const lookup = explorationDismissedLookup(deps());
    expect(
      await lookup(
        [
          { kind: "master", id: BASE + 1 },
          { kind: "master", id: BASE + 2 },
        ],
        friend,
      ),
    ).toEqual(new Set([`master:${BASE + 2}`]));

    // A later want overrides the pass.
    await logExplorations(
      profile,
      [{ kind: "wanted", discogs_master_id: BASE + 2 }],
      "cli",
      deps(),
    );
    expect(await lookup([{ kind: "master", id: BASE + 2 }], friend)).toEqual(new Set());
  });

  dbTest("logs a wantlist event safely, with our release id", async () => {
    expect(
      await logExplorationSafely(
        { kind: "wanted", topic: "Afrobeat", discogs_release_id: BASE + 5 },
        { source: "album_page", releaseId: String(BASE + 5) },
        deps(),
      ),
    ).toBe(true);
    const [event] = await listExplorations(profile, { kind: ["wanted"], limit: 1 }, deps());
    expect(event).toMatchObject({ release_id: String(BASE + 5), source: "album_page" });
    // A profile that does not exist fails the foreign key, and is reported, not thrown.
    const quiet: ExplorationDeps = { ...deps(), logError: () => {} };
    expect(
      await logExplorationSafely(
        { kind: "wanted", discogs_release_id: BASE + 5 },
        { profileId: "00000000-0000-0000-0000-000000000000", source: "cli" },
        quiet,
      ),
    ).toBe(false);
  });

  dbTest("keeps rows when the library goes, and drops them with the profile", async () => {
    const temp = await dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ('exp1437-temp') RETURNING id",
    );
    const tempId = temp.rows[0].id;
    await logExplorations(other, [{ kind: "viewed", discogs_artist_id: BASE + 7 }], "cli", {
      ...deps(),
      ownerFriendId: async () => tempId,
    });
    await dbQuery("DELETE FROM friends WHERE id = $1", [tempId]);
    const kept = await listExplorations(other, { kind: ["viewed"] }, deps());
    expect(kept).toEqual([
      expect.objectContaining({ discogs_artist_id: BASE + 7, friend_id: null }),
    ]);

    await dbQuery("DELETE FROM users WHERE id = $1", [other]);
    expect(await listExplorations(other, {}, deps())).toEqual([]);
  });

  dbTest("reports the size of a typical shown row with its indexes", async () => {
    const n = 2000;
    const events = Array.from({ length: n }, (_, i) => ({
      kind: "shown" as const,
      topic: "Size check",
      discogs_master_id: BASE + 1000 + i,
      discogs_release_id: BASE + 5000 + i,
      evidence: {
        score: 0.734,
        parts: { genre: 0.4, label: 0.2, community: 0.134 },
        reason: "Same label as two records you own",
      },
    }));
    for (let i = 0; i < n; i += 500) {
      await explorationRepository.insert(
        events.slice(i, i + 500).map((e) => ({
          profile_id: profile,
          friend_id: friend,
          topic: e.topic,
          source: "genre_explore",
          kind: e.kind,
          discogs_master_id: e.discogs_master_id,
          discogs_release_id: e.discogs_release_id,
          discogs_artist_id: null,
          discogs_label_id: null,
          release_id: null,
          evidence: e.evidence,
        })),
      );
    }
    await dbQuery("VACUUM ANALYZE exploration_events");
    const { rows } = await dbQuery<{ row_bytes: number; total: string; rows: number }>(
      `SELECT avg(pg_column_size(e.*))::int AS row_bytes,
         pg_total_relation_size('exploration_events') AS total,
         (SELECT count(*)::int FROM exploration_events) AS rows
       FROM exploration_events e WHERE topic = 'Size check'`,
    );
    const perRow = Number(rows[0].total) / rows[0].rows;
    console.info(
      `[#1437] shown row: ${rows[0].row_bytes} B tuple, ~${Math.round(perRow)} B with indexes ` +
        `(${rows[0].rows} rows, ${rows[0].total} B total)`,
    );
    expect(rows[0].row_bytes).toBeLessThan(400);
  });
});
