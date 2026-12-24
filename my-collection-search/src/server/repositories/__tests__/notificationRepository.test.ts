import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  backoffSeconds,
  MAX_ATTEMPTS,
  MAX_BACKOFF_SECONDS,
  notificationRepository as repo,
  type ClaimedNotification,
} from "../notificationRepository";

const dbQuery = vi.hoisted(() => vi.fn());
const clientQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({
  dbQuery,
  withDbTransaction: (fn: (client: { query: typeof clientQuery }) => unknown) =>
    fn({ query: clientQuery }),
}));

const row = (over: Partial<ClaimedNotification> = {}): ClaimedNotification => ({
  id: "n1",
  user_id: "user-1",
  category: "test",
  title: "Groovenet",
  body: "hello",
  deep_link: null,
  dedupe_key: null,
  attempts: 0,
  ...over,
});
const target = {
  id: "t1",
  channel: "apns" as const,
  address: "aa".repeat(32),
  environment: null,
};

beforeEach(() => vi.resetAllMocks());

describe("backoffSeconds", () => {
  it("doubles from 30 s and stops at an hour", () => {
    expect(backoffSeconds(0)).toBe(30);
    expect(backoffSeconds(1)).toBe(30);
    expect(backoffSeconds(2)).toBe(60);
    expect(backoffSeconds(3)).toBe(120);
    expect(backoffSeconds(20)).toBe(MAX_BACKOFF_SECONDS);
  });
});

describe("targets", () => {
  it("upserts a target and says whether anything changed", async () => {
    dbQuery
      .mockResolvedValueOnce({ rows: [{ changed: true }] })
      .mockResolvedValueOnce({ rows: [] });
    const input = { apiTokenId: "d1", userId: "u1", channel: "apns" as const, address: "ab" };
    expect(await repo.registerTarget(input)).toEqual({ changed: true });
    expect(await repo.registerTarget(input)).toEqual({ changed: false });
    expect(dbQuery.mock.calls[0][0]).toContain("ON CONFLICT (address) DO UPDATE");
    expect(dbQuery.mock.calls[0][1]).toEqual(["u1", "d1", "apns", "ab", null]);
    // A report keeps what was learned when the app says nothing (#1610).
    expect(dbQuery.mock.calls[0][0]).toContain("COALESCE(EXCLUDED.environment");
    dbQuery.mockResolvedValueOnce({ rows: [{ changed: true }] });
    await repo.registerTarget({ ...input, environment: "production" });
    expect(dbQuery.mock.calls[2][1]).toEqual(["u1", "d1", "apns", "ab", "production"]);
  });

  it("remembers the environment that accepted an address", async () => {
    dbQuery.mockResolvedValueOnce({});
    await repo.setTargetEnvironment("ab", "sandbox");
    expect(dbQuery.mock.calls[0][1]).toEqual(["ab", "sandbox"]);
    expect(dbQuery.mock.calls[0][0]).toContain("UPDATE notification_targets SET environment");
  });

  it("removes one device's targets, all or one", async () => {
    dbQuery.mockResolvedValueOnce({ rowCount: 2 }).mockResolvedValueOnce({});
    expect(await repo.removeTargets("d1")).toBe(2);
    expect(await repo.removeTargets("d1", "ab")).toBe(0);
    expect(dbQuery.mock.calls[0][1]).toEqual(["d1", null]);
    expect(dbQuery.mock.calls[1][1]).toEqual(["d1", "ab"]);
  });

  it("counts live targets", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ n: 3 }] }).mockResolvedValueOnce({ rows: [] });
    expect(await repo.countTargets("u1")).toBe(3);
    expect(await repo.countTargets("u1")).toBe(0);
    expect(dbQuery.mock.calls[0][0]).toContain("a.revoked_at IS NULL");
  });
});

describe("preferences (#1579)", () => {
  it("reads a profile's choices as a map", async () => {
    dbQuery.mockResolvedValueOnce({
      rows: [
        { category: "download_failed", enabled: false },
        { category: "wantlist_price", enabled: true },
      ],
    });
    expect(await repo.getPreferences("u1")).toEqual({
      download_failed: false,
      wantlist_price: true,
    });
    expect(dbQuery.mock.calls[0][1]).toEqual(["u1"]);
  });

  it("upserts choices, the last one for a category winning", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });
    await repo.setPreferences("u1", [
      { category: "download_failed", enabled: false },
      { category: "wantlist_price", enabled: true },
      { category: "download_failed", enabled: true },
    ]);
    const [sql, values] = dbQuery.mock.calls[0];
    expect(sql).toContain("ON CONFLICT (user_id, category)");
    expect(values).toEqual(["u1", ["download_failed", "wantlist_price"], [true, true]]);
  });
});

describe("enqueue", () => {
  it("inserts a row with nulls for what is missing", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ id: "n1" }] });
    expect(await repo.enqueue({ userId: "u1", category: "test", title: "T", body: "B" })).toEqual({
      id: "n1",
      created: true,
    });
    expect(dbQuery.mock.calls[0][1]).toEqual(["u1", "test", "T", "B", null, null]);
    expect(dbQuery).toHaveBeenCalledTimes(1);
  });

  it("returns the waiting row for a repeated dedupe key", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ id: "n0" }] });
    const input = {
      userId: "u1",
      category: "test",
      title: "T",
      body: "B",
      deepLink: "groovenet://home",
      dedupeKey: "k",
    };
    expect(await repo.enqueue(input)).toEqual({ id: "n0", created: false });
    expect(dbQuery.mock.calls[1][1]).toEqual(["u1", "k"]);
    // The waiting row went in the meantime: no id, still not created.
    dbQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    expect(await repo.enqueue({ ...input, dedupeKey: undefined })).toEqual({
      id: "",
      created: false,
    });
  });
});

describe("drain", () => {
  /** Answers the claim with `rows`, the targets query with `targets`, and everything else with {}. */
  function db(rows: ClaimedNotification[], targets = [target]) {
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("FOR UPDATE SKIP LOCKED")) return { rows };
      if (sql.includes("FROM notification_targets t")) return { rows: targets };
      return { rows: [], rowCount: 1 };
    });
  }
  const updates = () =>
    clientQuery.mock.calls.filter(([sql]) => String(sql).startsWith("UPDATE notifications"));

  it("claims with SKIP LOCKED and marks a delivered row sent", async () => {
    db([row()]);
    const deliver = vi.fn().mockResolvedValue({ outcome: "sent", dropTargetIds: [] });
    expect(await repo.drain(5, deliver)).toEqual({ claimed: 1, sent: 1, retried: 0, failed: 0 });
    expect(clientQuery.mock.calls[0][1]).toEqual([5]);
    expect(deliver).toHaveBeenCalledWith(row(), [target]);
    const [sql, values] = updates()[0];
    expect(sql).toContain("sent_at = now()");
    expect(values).toEqual(["n1", 1]);
  });

  it("drops dead targets and reschedules a failure with backoff", async () => {
    db([row({ attempts: 2 })]);
    const deliver = vi
      .fn()
      .mockResolvedValue({ outcome: "retry", dropTargetIds: ["t9"], error: "1 target(s) failed" });
    expect(await repo.drain(5, deliver)).toEqual({ claimed: 1, sent: 0, retried: 1, failed: 0 });
    const drop = clientQuery.mock.calls.find(([sql]) => String(sql).startsWith("DELETE"));
    expect(drop?.[1]).toEqual([["t9"]]);
    const [sql, values] = updates()[0];
    expect(sql).toContain("next_attempt_at = now() + make_interval");
    expect(values).toEqual(["n1", 3, "1 target(s) failed", backoffSeconds(3)]);
  });

  it("gives up when told to, and after the last attempt", async () => {
    db([row({ id: "a" }), row({ id: "b", attempts: MAX_ATTEMPTS - 1 })]);
    const deliver = vi
      .fn()
      .mockResolvedValueOnce({ outcome: "give_up", dropTargetIds: [], error: "No targets" })
      .mockResolvedValueOnce({ outcome: "retry", dropTargetIds: [], error: "boom" });
    expect(await repo.drain(5, deliver)).toEqual({ claimed: 2, sent: 0, retried: 0, failed: 2 });
    const [first, second] = updates();
    expect(first[0]).toContain("failed_at = now()");
    expect(first[1]).toEqual(["a", 1, "No targets"]);
    expect(second[1]).toEqual(["b", MAX_ATTEMPTS, "boom"]);
  });

  it("does nothing when no row is due", async () => {
    db([]);
    const deliver = vi.fn();
    expect(await repo.drain(5, deliver)).toEqual({ claimed: 0, sent: 0, retried: 0, failed: 0 });
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe("status (#1616)", () => {
  it("folds targets and notification states into counts, with the latest rows", async () => {
    const latest = {
      id: "n1",
      category: "test",
      state: "given_up",
      attempts: 6,
      last_error: "6 target(s) failed: 403 InvalidProviderToken",
      created_at: "2026-12-24 10:00:00+00",
    };
    dbQuery
      .mockResolvedValueOnce({
        rows: [
          { environment: "sandbox", n: 2 },
          { environment: null, n: 1 },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { state: "sent", n: 5 },
          { state: "given_up", n: 1 },
        ],
      })
      .mockResolvedValueOnce({ rows: [latest] });
    expect(await repo.status(7, 5)).toEqual({
      targets: { total: 3, sandbox: 2, production: 0, unknown: 1 },
      notifications: { sent: 5, retrying: 0, given_up: 1 },
      recent: [latest],
    });
    expect(dbQuery.mock.calls[1][1]).toEqual([7]);
    expect(dbQuery.mock.calls[2][1]).toEqual([5]);
    expect(dbQuery.mock.calls[0][0]).not.toContain("address");
  });
});
