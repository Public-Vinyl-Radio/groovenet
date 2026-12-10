import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { explorationRepository as repo, toEvent } from "../explorationRepository";

// The SQL itself runs against Postgres in explorations.integration.test.ts;
// these pin the parameters and the conversions around it.

beforeEach(() => {
  dbQuery.mockReset();
});

const raw = {
  id: "41",
  profile_id: "p",
  friend_id: 6,
  created_at: new Date("2026-12-09T10:00:00Z"),
  topic: "Afrobeat",
  source: "mcp" as const,
  kind: "shown" as const,
  discogs_master_id: "123",
  discogs_release_id: null,
  discogs_artist_id: "9",
  discogs_label_id: null,
  release_id: null,
  evidence: { score: 1 },
};

describe("explorationRepository (#1437)", () => {
  it("turns bigint strings and dates into numbers and ISO strings", () => {
    expect(toEvent(raw)).toEqual({
      ...raw,
      id: 41,
      created_at: "2026-12-09T10:00:00.000Z",
      discogs_master_id: 123,
      discogs_artist_id: 9,
    });
  });

  it("inserts a batch as one JSON recordset, and nothing for none", async () => {
    expect(await repo.insert([])).toBe(0);
    expect(dbQuery).not.toHaveBeenCalled();
    dbQuery.mockResolvedValue({ rowCount: 2 });
    const row = {
      profile_id: "p",
      friend_id: null,
      topic: null,
      source: "cli" as const,
      kind: "note" as const,
      discogs_master_id: null,
      discogs_release_id: null,
      discogs_artist_id: null,
      discogs_label_id: null,
      release_id: null,
      evidence: { note: "x" },
    };
    expect(await repo.insert([row, row])).toBe(2);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("jsonb_to_recordset($1::jsonb)");
    expect(JSON.parse(params[0])).toEqual([row, row]);
    dbQuery.mockResolvedValue({ rowCount: null });
    expect(await repo.insert([row])).toBe(0);
  });

  it("lists with only the filters given, newest first", async () => {
    dbQuery.mockResolvedValue({ rows: [raw] });
    expect(await repo.list("p", { limit: 50 })).toEqual([toEvent(raw)]);
    let [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("WHERE profile_id = $1\n");
    expect(sql).toContain("ORDER BY created_at DESC, id DESC");
    expect(params).toEqual(["p", 50]);

    await repo.list("p", {
      topic: "Afrobeat",
      kinds: ["passed", "wanted"],
      since: "2026-12-01T00:00:00Z",
      limit: 5,
    });
    [sql, params] = dbQuery.mock.calls[1];
    expect(sql).toContain("topic_key = lower(btrim($2))");
    expect(sql).toContain("kind = ANY($3::text[])");
    expect(sql).toContain("created_at >= $4::timestamptz");
    expect(sql).toContain("LIMIT $5");
    expect(params).toEqual(["p", "Afrobeat", ["passed", "wanted"], "2026-12-01T00:00:00Z", 5]);
  });

  it("reads topic counts for one profile", async () => {
    dbQuery.mockResolvedValue({ rows: [{ topic: "Jazz" }] });
    expect(await repo.topicKinds("p")).toEqual([{ topic: "Jazz" }]);
    expect(dbQuery.mock.calls[0][1]).toEqual(["p"]);
  });

  it("reads subject counts with one query per subject type", async () => {
    dbQuery
      .mockResolvedValueOnce({ rows: [{ id: "1", kind: "shown", topic: null, n: 2 }] })
      .mockResolvedValueOnce({ rows: [] });
    const rows = await repo.subjectKinds("p", [
      { type: "master", id: 1 },
      { type: "label", id: 7 },
      { type: "master", id: 2 },
    ]);
    expect(rows).toEqual([{ id: 1, type: "master", kind: "shown", topic: null, n: 2 }]);
    expect(dbQuery).toHaveBeenCalledTimes(2);
    expect(dbQuery.mock.calls[0][0]).toContain("discogs_master_id = ANY($2::bigint[])");
    expect(dbQuery.mock.calls[0][1]).toEqual(["p", [1, 2]]);
    expect(dbQuery.mock.calls[1][0]).toContain("discogs_label_id = ANY($2::bigint[])");
    expect(await repo.subjectKinds("p", [])).toEqual([]);
  });
});
