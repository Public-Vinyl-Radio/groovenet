import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));
import { RecordActionRepository } from "../recordActionRepository";

const repo = new RecordActionRepository();

describe("RecordActionRepository", () => {
  beforeEach(() => vi.resetAllMocks());

  it("inserts an action with its details as JSON", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 1 }] });

    await repo.insertAction(
      { query },
      {
        copy_id: 3,
        friend_id: 7,
        action_type: "cleaned",
        occurred_at: "2026-09-30T19:00:00.000Z",
        details: { method: "ultrasonic" },
      },
    );

    expect(query.mock.calls[0][1]).toEqual([
      3,
      7,
      "cleaned",
      "2026-09-30T19:00:00.000Z",
      "exact",
      null,
      null,
      '{"method":"ultrasonic"}',
      null,
      "api",
    ]);
  });

  it("stores an estimate's precision", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 1 }] });

    await repo.insertAction(
      { query },
      {
        copy_id: 3,
        friend_id: 7,
        action_type: "cleaned",
        occurred_at: "2025-03-01T12:00:00.000Z",
        occurred_at_precision: "month",
      },
    );

    expect(query.mock.calls[0][0]).toContain("occurred_at_precision");
    expect(query.mock.calls[0][1].slice(3, 5)).toEqual(["2025-03-01T12:00:00.000Z", "month"]);
  });

  it("records the session and source when given", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 1 }] });

    await repo.insertAction(
      { query },
      {
        copy_id: 3,
        friend_id: 7,
        action_type: "inspected",
        occurred_at: "2026-09-30T19:00:00.000Z",
        session_id: 5,
        source: "cli",
      },
    );

    expect(query.mock.calls[0][0]).toContain("session_id, source");
    expect(query.mock.calls[0][1].slice(-2)).toEqual([5, "cli"]);
  });

  it("lists a session's live actions in write order", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 1 }] });

    await expect(repo.listLiveSessionActions({ query }, 5)).resolves.toEqual([{ id: 1 }]);

    expect(query.mock.calls[0][0]).toContain("session_id = $1 AND voided_at IS NULL");
    expect(query.mock.calls[0][1]).toEqual([5]);
  });

  it("lists live actions newest first by default", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });

    await repo.listActions({ copy_id: 3, friend_id: 7 });

    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("voided_at IS NULL");
    expect(sql).toContain("ORDER BY occurred_at DESC, id DESC");
    expect(params).toEqual([3, 7, 50, 0]);
  });

  it("can filter by type and include voided actions", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [] });

    await repo.listActions({
      copy_id: 3,
      friend_id: 7,
      action_type: "sleeved",
      include_voided: true,
      limit: 5,
      offset: 10,
    });

    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("action_type = $3");
    expect(sql).not.toContain("voided_at IS NULL");
    expect(params).toEqual([3, 7, "sleeved", 5, 10]);
  });

  it("keeps the first voided_at when voided twice", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 1 }] });

    await repo.voidAction({ query }, 1);

    expect(query.mock.calls[0][0]).toContain("voided_at = COALESCE(voided_at, NOW())");
  });
});

describe("RecordActionRepository.findAction", () => {
  beforeEach(() => vi.resetAllMocks());

  it("finds the friend's action, voided or not", async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(repo.findAction({ query }, 1, 7)).resolves.toEqual({ id: 1 });
    await expect(repo.findAction({ query }, 1, 8)).resolves.toBeNull();
    expect(query.mock.calls[0][0]).not.toContain("voided_at");
    expect(query.mock.calls[0][1]).toEqual([1, 7]);
  });

  it("stores empty details when none are given", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ id: 2 }] });

    await repo.insertAction(
      { query },
      {
        copy_id: 3,
        friend_id: 7,
        action_type: "repaired",
        occurred_at: "2026-09-30",
        notes: "Flattened",
      },
    );

    expect(query.mock.calls[0][1].slice(5)).toEqual(["Flattened", null, "{}", null, "api"]);
  });
});
