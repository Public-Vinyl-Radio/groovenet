/**
 * Care stacks and batch logs, against a real Postgres (#941).
 *
 * What a mocked driver cannot tell us: that a failure part-way through a batch
 * rolls back every action and every default copy it made, that undo rebuilds
 * the cached care state from the actions left, that stack numbers are a
 * per-friend sequence the partial unique indexes allow, that concurrent pulls
 * agree on one stack, and that the care log's UNION and array aggregates
 * type-check. Estimated care and replacing a stack's records (#1010): the
 * replacement SQL, its idempotence, and which stats an estimate reaches. Run
 * with `just db-test recordCare`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { recordCareService } from "../recordCareService";
import {
  RecordCareSessionService,
  STACK_ITEM_NOT_FOUND,
  STACK_NOT_OPEN,
} from "../recordCareSessionService";
import { recordCareQueueService } from "../recordCareQueueService";
import { recordCareQueueRepository } from "@/server/repositories/recordCareQueueRepository";

const dbTest = it.skipIf(process.env.RUN_DB_TESTS !== "1");
const service = new RecordCareSessionService();

const USERNAMES = ["record-care-stacks-a", "record-care-stacks-b"];
const RELEASES = ["stacks-r1", "stacks-r2", "stacks-r3", "stacks-r4"];
let friendA = 0;
let friendB = 0;

async function cleanup() {
  // Sessions, copies and actions cascade from the friend.
  await dbQuery(`DELETE FROM albums WHERE release_id = ANY($1::text[])`, [RELEASES]);
  await dbQuery(`DELETE FROM friends WHERE username = ANY($1::text[])`, [USERNAMES]);
}

async function resetCare(friendId: number) {
  await dbQuery(`DELETE FROM record_care_sessions WHERE friend_id = $1`, [friendId]);
  await dbQuery(`DELETE FROM record_copies WHERE friend_id = $1`, [friendId]);
}

const iso = (value: string) => new Date(value).toISOString();

beforeAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  await cleanup();
  const ids: number[] = [];
  for (const username of USERNAMES) {
    const { rows } = await dbQuery<{ id: number }>(
      `INSERT INTO friends (username) VALUES ($1) RETURNING id`,
      [username],
    );
    ids.push(rows[0].id);
    // Artist order differs from release order, so A–Z is visible.
    for (const [index, releaseId] of RELEASES.entries()) {
      await dbQuery(
        `INSERT INTO albums (release_id, friend_id, title, artist, date_added) VALUES ($1, $2, $3, $4, '2020-01-01')`,
        [releaseId, rows[0].id, `Album ${index}`, `Artist ${RELEASES.length - index}`],
      );
    }
  }
  [friendA, friendB] = ids;
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (process.env.RUN_DB_TESTS !== "1") return;
  await resetCare(friendA);
  await resetCare(friendB);
});

afterAll(async () => {
  if (process.env.RUN_DB_TESTS !== "1") return;
  await cleanup();
  await dbPool.end();
});

describe("stacks", () => {
  dbTest("pulls the A–Z backlog in queue order and returns the open stack again", async () => {
    const pulls = await Promise.all(
      Array.from({ length: 4 }, () => service.pullStack({ friend_id: friendA, size: 3 })),
    );
    expect(pulls.filter((pull) => pull.created)).toHaveLength(1);
    expect(new Set(pulls.map((pull) => pull.stack.id)).size).toBe(1);

    const { stack } = pulls[0];
    expect(stack.stack_no).toBe(1);
    expect(stack.items.map((item) => item.album_artist)).toEqual([
      "Artist 1",
      "Artist 2",
      "Artist 3",
    ]);
    expect(stack.items.every((item) => item.copy_id === null)).toBe(true);
    await expect(service.getStack(stack.id, friendA)).resolves.toEqual(stack);
    await expect(service.getStack(stack.id, friendB)).resolves.toBeNull();
  });

  dbTest("numbers stacks per friend, and a discarded stack gives its number back", async () => {
    const first = await service.pullStack({ friend_id: friendA, size: 1 });
    await service.logSession({
      friend_id: friendA,
      stack_id: first.stack.id,
      action_types: ["cleaned"],
    });
    const second = await service.pullStack({ friend_id: friendA, size: 1 });
    expect(second.stack.stack_no).toBe(2);
    // The cleaned copy has left the queue.
    expect(second.stack.items[0].release_id).not.toBe(first.stack.items[0].release_id);

    const other = await service.pullStack({ friend_id: friendB, size: 1 });
    expect(other.stack.stack_no).toBe(1);

    await expect(service.discardStack(second.stack.id, friendA)).resolves.toMatchObject({
      status: "discarded",
    });
    const third = await service.pullStack({ friend_id: friendA, size: 1, source: "cli" });
    expect(third.stack).toMatchObject({ stack_no: 2, source: "cli" });

    const open = await service.listStacks({
      friend_id: friendA,
      status: "open",
      limit: 20,
      offset: 0,
    });
    expect(open.map((stack) => stack.id)).toEqual([third.stack.id]);
  });
});

describe("batch log", () => {
  dbTest("writes one action per copy per type under one session", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });

    const result = await service.logSession({
      friend_id: friendA,
      stack_id: stack.id,
      action_types: ["sleeved", "cleaned"],
      occurred_at: "2026-10-20T19:00:00Z",
      sleeve_type: "poly-rice-paper-poly",
      details: { method: "ultrasonic" },
      notes: "Stack night",
      source: "web",
    });

    expect(result.actions).toHaveLength(4);
    expect(new Set(result.actions.map((action) => action.session_id))).toEqual(new Set([stack.id]));
    expect(result.actions.every((action) => action.source === "web")).toBe(true);
    const sleeved = result.actions.filter((action) => action.action_type === "sleeved");
    expect(sleeved.every((action) => action.details.method === undefined)).toBe(true);
    expect(result.copies).toHaveLength(2);
    expect(result.copies.every((copy) => copy.is_default)).toBe(true);
    expect(
      result.copies.every((copy) => copy.last_cleaned_at === iso("2026-10-20T19:00:00Z")),
    ).toBe(true);
    expect(result.copies.every((copy) => copy.inner_sleeve_type === "poly-rice-paper-poly")).toBe(
      true,
    );
    expect(result.session).toMatchObject({ status: "logged", stack_no: 1 });
    // The stack's items now point at the real default copies.
    expect(result.session.items.map((item) => item.copy_id).sort()).toEqual(
      result.copies.map((copy) => copy.id).sort(),
    );
  });

  dbTest("writes nothing when it fails part-way, not even the default copies", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 3 });
    const real = recordCareService.logActionInTransaction.bind(recordCareService);
    let calls = 0;
    vi.spyOn(recordCareService, "logActionInTransaction").mockImplementation(
      async (client, input) => {
        if (++calls === 3) throw new Error("disk on fire");
        return real(client, input);
      },
    );

    await expect(
      service.logSession({ friend_id: friendA, stack_id: stack.id, action_types: ["cleaned"] }),
    ).rejects.toThrow("disk on fire");

    const actions = await dbQuery(`SELECT 1 FROM record_actions WHERE friend_id = $1`, [friendA]);
    const copies = await dbQuery(`SELECT 1 FROM record_copies WHERE friend_id = $1`, [friendA]);
    expect(actions.rows).toHaveLength(0);
    expect(copies.rows).toHaveLength(0);
    await expect(service.getStack(stack.id, friendA)).resolves.toMatchObject({ status: "open" });
  });

  dbTest("logs an ad-hoc selection without a stack number", async () => {
    const result = await service.logSession({
      friend_id: friendA,
      copies: [{ release_id: RELEASES[3] }, { release_id: RELEASES[3] }],
      action_types: ["inspected"],
      source: "mcp",
    });
    expect(result.session).toMatchObject({ stack_no: null, status: "logged", source: "mcp" });
    expect(result.session.items).toHaveLength(1);
    expect(result.actions).toHaveLength(1);
  });
});

describe("undo", () => {
  dbTest("voids the session, recomputes from the remaining actions and reopens", async () => {
    // Earlier single actions the undo must fall back to.
    const before = await recordCareService.logAction({
      friend_id: friendA,
      release_id: RELEASES[3],
      action_type: "cleaned",
      occurred_at: "2026-03-01T00:00:00Z",
    });
    await recordCareService.logAction({
      friend_id: friendA,
      release_id: RELEASES[3],
      action_type: "sleeved",
      sleeve_type: "paper",
      occurred_at: "2026-03-01T00:00:00Z",
    });
    expect(before.action.source).toBe("api");

    const { stack } = await service.pullStack({
      friend_id: friendA,
      copies: [{ copy_id: before.copy.id }, { release_id: RELEASES[0] }],
    });
    await service.logSession({
      friend_id: friendA,
      stack_id: stack.id,
      action_types: ["cleaned", "sleeved"],
      sleeve_type: "poly",
      occurred_at: "2026-10-01T00:00:00Z",
    });

    const undone = await service.voidSession(stack.id, friendA);

    expect(undone?.actions).toHaveLength(4);
    expect(undone?.actions.every((action) => action.voided_at !== null)).toBe(true);
    expect(undone?.session).toMatchObject({ status: "open", logged_at: null });
    expect(undone?.session.voided_at).not.toBeNull();
    const byId = new Map(undone!.copies.map((copy) => [copy.id, copy]));
    expect(byId.get(before.copy.id)).toMatchObject({
      last_cleaned_at: iso("2026-03-01T00:00:00Z"),
      inner_sleeve_type: "paper",
    });
    const fresh = undone!.copies.find((copy) => copy.id !== before.copy.id)!;
    expect(fresh).toMatchObject({ last_cleaned_at: null, inner_sleeve_type: null });

    // History is kept, and undoing twice is refused.
    const all = await dbQuery(`SELECT 1 FROM record_actions WHERE session_id = $1`, [stack.id]);
    expect(all.rows).toHaveLength(4);
    await expect(service.voidSession(stack.id, friendA)).rejects.toThrow();

    // The care log shows the undone stack and the single actions.
    const log = await service.listLog({ friend_id: friendA, limit: 20, offset: 0 });
    expect(log.total).toBe(3);
    expect(log.items[0]).toMatchObject({
      kind: "session",
      stack_no: 1,
      action_types: ["cleaned", "sleeved"],
      record_count: 2,
      voided: true,
      sleeve_type: "poly",
    });
    expect(log.items.slice(1).map((entry) => [entry.kind, entry.action_types[0]])).toEqual([
      ["action", "sleeved"],
      ["action", "cleaned"],
    ]);

    // Logged again, it counts only the new actions.
    await service.logSession({
      friend_id: friendA,
      stack_id: stack.id,
      action_types: ["inspected"],
    });
    const relogged = await service.listLog({ friend_id: friendA, limit: 1, offset: 0 });
    expect(relogged.items[0]).toMatchObject({ action_types: ["inspected"], voided: false });
  });

  dbTest("will not reopen a stack beside another open one", async () => {
    const first = await service.pullStack({ friend_id: friendA, size: 1 });
    await service.logSession({
      friend_id: friendA,
      stack_id: first.stack.id,
      action_types: ["inspected"],
    });
    await service.pullStack({ friend_id: friendA, size: 1 });

    await expect(service.voidSession(first.stack.id, friendA)).rejects.toThrow(
      "Another stack is open",
    );
    const live = await dbQuery(
      `SELECT 1 FROM record_actions WHERE session_id = $1 AND voided_at IS NULL`,
      [first.stack.id],
    );
    expect(live.rows).toHaveLength(1);
  });
});

describe("estimated care and replacing stack records (#1010)", () => {
  const replace = async (input: Parameters<typeof service.replaceItems>[0]) => {
    const result = await service.replaceItems(input);
    if (!result) throw new Error("stack not found");
    return result;
  };
  const pending = async (friendId: number) => {
    const { rows } = await dbQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM record_actions WHERE friend_id = $1`,
      [friendId],
    );
    return rows[0].n;
  };
  const artists = (items: Array<{ album_artist: string | null }>) =>
    items.map((item) => item.album_artist);

  dbTest("marks a record done with an estimate and fills the slot from the queue", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });
    const [first] = stack.items;

    const result = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [first.id],
      reason: "done",
      action_types: ["cleaned", "sleeved"],
      occurred_at: "2025-03-17T20:00:00Z",
      occurred_at_precision: "month",
      sleeve_type: "poly",
      notes: "Before Chores",
      source: "web",
    });

    // Artist 1 left; Artist 3 is next in queue order after the two pulled.
    expect(artists(result.stack.items)).toEqual(["Artist 2", "Artist 3"]);
    expect(artists(result.replacements)).toEqual(["Artist 3"]);
    expect(result.session_id).not.toBeNull();

    const { rows: actions } = await dbQuery(
      `SELECT action_type, occurred_at, occurred_at_precision, sleeve_type, notes, source, session_id
       FROM record_actions WHERE friend_id = $1 ORDER BY action_type`,
      [friendA],
    );
    expect(actions).toHaveLength(2);
    expect(actions.map((a) => a.occurred_at_precision)).toEqual(["month", "month"]);
    expect(actions.map((a) => new Date(a.occurred_at).toISOString())).toEqual([
      "2025-03-01T12:00:00.000Z",
      "2025-03-01T12:00:00.000Z",
    ]);
    expect(new Set(actions.map((a) => a.session_id))).toEqual(new Set([result.session_id]));
    expect(actions.find((a) => a.action_type === "sleeved")).toMatchObject({
      sleeve_type: "poly",
      notes: "Before Chores",
      source: "web",
    });

    // The copy counts as cleaned and sleeved.
    const { rows: copies } = await dbQuery(
      `SELECT last_cleaned_at, inner_sleeve_type FROM record_copies WHERE friend_id = $1`,
      [friendA],
    );
    expect(copies).toHaveLength(1);
    expect(new Date(copies[0].last_cleaned_at).toISOString()).toBe("2025-03-01T12:00:00.000Z");
    expect(copies[0].inner_sleeve_type).toBe("poly");

    // The care log shows it as an estimate.
    const log = await service.listLog({ friend_id: friendA, limit: 5, offset: 0 });
    expect(log.items[0]).toMatchObject({
      kind: "session",
      session_id: result.session_id,
      stack_no: null,
      action_types: ["cleaned", "sleeved"],
      record_count: 1,
      occurred_at: "2025-03-01T12:00:00.000Z",
      occurred_at_precision: "month",
    });
  });

  dbTest("repeating a replacement changes nothing and logs nothing twice", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });
    const input = {
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [stack.items[0].id],
      reason: "done" as const,
      action_types: ["cleaned" as const],
      occurred_at: "2024-01-01T12:00:00Z",
      occurred_at_precision: "year" as const,
    };

    const once = await replace(input);
    const again = await replace(input);
    const concurrently = await Promise.all([replace(input), replace(input)]);

    expect(again).toEqual(once);
    expect(concurrently).toEqual([once, once]);
    expect(await pending(friendA)).toBe(1);
    const { rows } = await dbQuery(
      `SELECT count(*)::int AS n FROM record_care_sessions WHERE friend_id = $1 AND stack_no IS NULL`,
      [friendA],
    );
    expect(rows[0].n).toBe(1);
    expect(artists(again.stack.items)).toEqual(["Artist 2", "Artist 3"]);
  });

  dbTest("never offers what the stack held, and a skip logs nothing", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });

    const skipOne = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [stack.items[0].id],
      reason: "skipped",
    });
    expect(skipOne.session_id).toBeNull();
    expect(artists(skipOne.stack.items)).toEqual(["Artist 2", "Artist 3"]);

    // The skipped record is not offered back to this stack...
    const skipTwo = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [skipOne.stack.items[1].id],
      reason: "skipped",
    });
    expect(artists(skipTwo.stack.items)).toEqual(["Artist 2", "Artist 4"]);
    expect(await pending(friendA)).toBe(0);

    // ...and with the queue run dry the stack shrinks, then clears.
    const skipThree = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [skipTwo.stack.items[1].id],
      reason: "skipped",
    });
    expect(artists(skipThree.stack.items)).toEqual(["Artist 2"]);
    expect(skipThree.replacements).toEqual([]);
    const last = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [skipThree.stack.items[0].id],
      reason: "skipped",
    });
    expect(last.stack).toMatchObject({ status: "discarded", items: [] });

    // Skipped records are back in the queue for the next pull.
    const next = await service.pullStack({ friend_id: friendA, size: 4 });
    expect(next.stack.stack_no).toBe(1);
    expect(artists(next.stack.items)).toEqual(["Artist 1", "Artist 2", "Artist 3", "Artist 4"]);
  });

  dbTest("a bulk replacement logs one estimate for all and refills every slot", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 3 });

    const result = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [stack.items[0].id, stack.items[2].id],
      reason: "done",
      action_types: ["cleaned"],
      occurred_at: "2025-06-10T00:00:00Z",
      occurred_at_precision: "month",
    });

    expect(artists(result.stack.items)).toEqual(["Artist 2", "Artist 4"]);
    expect(result.replacements).toHaveLength(1);
    expect(await pending(friendA)).toBe(2);
    const log = await service.listLog({ friend_id: friendA, limit: 5, offset: 0 });
    expect(log.items[0]).toMatchObject({ record_count: 2, occurred_at_precision: "month" });
  });

  dbTest("refuses a stack that is not open, another friend's, or a stranger's item", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });
    const body = { stack_id: stack.id, item_ids: [stack.items[0].id], reason: "skipped" as const };

    await expect(service.replaceItems({ ...body, friend_id: friendB })).resolves.toBeNull();
    await expect(
      service.replaceItems({ ...body, friend_id: friendA, item_ids: [999999999] }),
    ).rejects.toThrow(STACK_ITEM_NOT_FOUND);

    await service.discardStack(stack.id, friendA);
    await expect(service.replaceItems({ ...body, friend_id: friendA })).rejects.toThrow(
      STACK_NOT_OPEN,
    );
  });

  dbTest("rolls back the logged care when the replacement cannot be finished", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });
    await dbQuery(`DELETE FROM albums WHERE friend_id = $1 AND release_id = $2`, [
      friendA,
      stack.items[0].release_id,
    ]);

    await expect(
      replace({
        friend_id: friendA,
        stack_id: stack.id,
        item_ids: [stack.items[0].id],
        reason: "done",
        action_types: ["cleaned"],
        occurred_at: "2025-01-01T12:00:00Z",
        occurred_at_precision: "year",
      }),
    ).rejects.toThrow();
    expect(await pending(friendA)).toBe(0);
    const { rows } = await dbQuery(
      `SELECT count(*)::int AS n FROM record_care_session_items WHERE session_id = $1 AND removed_at IS NOT NULL`,
      [stack.id],
    );
    expect(rows[0].n).toBe(0);
    await dbQuery(
      `INSERT INTO albums (release_id, friend_id, title, artist, date_added) VALUES ($1, $2, 'Album', 'Artist 9', '2020-01-01')`,
      [stack.items[0].release_id, friendA],
    );
  });

  dbTest("an estimate counts toward totals but not recent activity or pace", async () => {
    const now = new Date();
    const { stack } = await service.pullStack({ friend_id: friendA, size: 3 });
    const estimated = await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [stack.items[0].id],
      reason: "done",
      action_types: ["cleaned"],
      occurred_at: now.toISOString(),
      occurred_at_precision: "month",
    });
    expect(estimated.session_id).not.toBeNull();

    // Even an estimate of this very month is not "recent": it is backfill.
    let history = await recordCareQueueRepository.history(friendA, new Date(), "UTC");
    expect(history).toMatchObject({ total: 4, cleaned: 1, recent: 0, cleaning_days: 0 });
    expect(history.first_recent).toBeNull();
    let progress = await recordCareQueueService.progress({ friend_id: friendA });
    expect(progress.cleaned).toBe(1);
    expect(progress.this_month).toMatchObject({ records: 0, sessions: 0 });
    expect(progress.pace).toBeNull();

    // An exact log is both.
    await service.logSession({
      friend_id: friendA,
      copies: [{ release_id: stack.items[1].release_id }],
      action_types: ["cleaned"],
    });
    history = await recordCareQueueRepository.history(friendA, new Date(), "UTC");
    expect(history).toMatchObject({ total: 4, cleaned: 2, recent: 1, cleaning_days: 1 });
    progress = await recordCareQueueService.progress({ friend_id: friendA });
    expect(progress.cleaned).toBe(2);
    expect(progress.this_month).toMatchObject({ records: 1, sessions: 1 });

    // A record whose first clean is an estimate stays out of recent when cleaned exactly later.
    await service.logSession({
      friend_id: friendA,
      copies: [{ release_id: stack.items[0].release_id }],
      action_types: ["cleaned"],
    });
    history = await recordCareQueueRepository.history(friendA, new Date(), "UTC");
    expect(history).toMatchObject({ cleaned: 2, recent: 1 });
  });

  dbTest("a log estimated in the past sorts by its estimate among exact entries", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });
    await replace({
      friend_id: friendA,
      stack_id: stack.id,
      item_ids: [stack.items[0].id],
      reason: "done",
      action_types: ["cleaned"],
      occurred_at: "2025-03-01T12:00:00Z",
      occurred_at_precision: "month",
    });
    await service.logSession({
      friend_id: friendA,
      copies: [{ release_id: stack.items[1].release_id }],
      action_types: ["cleaned"],
      occurred_at: "2025-03-20T09:00:00Z",
    });
    await service.logSession({
      friend_id: friendA,
      copies: [{ release_id: RELEASES[0] }],
      action_types: ["inspected"],
      occurred_at: "2025-02-01T09:00:00Z",
    });

    const log = await service.listLog({ friend_id: friendA, limit: 10, offset: 0 });
    expect(log.items.map((entry) => [entry.occurred_at_precision, iso(entry.occurred_at)])).toEqual(
      [
        ["exact", "2025-03-20T09:00:00.000Z"],
        ["month", "2025-03-01T12:00:00.000Z"],
        ["exact", "2025-02-01T09:00:00.000Z"],
      ],
    );
  });
});

describe("one stack, one set of records (#1686)", () => {
  const logOnItsOwn = (releaseId: string) =>
    recordCareService.logAction({
      friend_id: friendA,
      release_id: releaseId,
      action_type: "cleaned",
      occurred_at: new Date().toISOString(),
    });
  const liveArtists = (stack: { items: Array<{ album_artist: string | null }> }) =>
    stack.items.map((item) => item.album_artist);
  // The queue's first four records, then a stack of the first two: the rest of
  // the library's albums sort among the fixtures, so nothing here assumes a name.
  const pullTwoOfFour = async () => {
    const probe = await service.pullStack({ friend_id: friendA, size: 4 });
    await service.discardStack(probe.stack.id, friendA);
    const { stack } = await service.pullStack({ friend_id: friendA, size: 2 });
    return { stack, next: probe.stack.items.slice(2).map((item) => item.album_artist) };
  };
  const itemCount = async (sessionId: number) =>
    (
      await dbQuery<{ n: number }>(
        `SELECT count(*)::int AS n FROM record_care_session_items WHERE session_id = $1`,
        [sessionId],
      )
    ).rows[0].n;

  dbTest("a log of some of the stack's records ticks them off and refills the slots", async () => {
    const { stack, next } = await pullTwoOfFour();
    const [first, second] = stack.items;

    const logged = await service.logSession({
      friend_id: friendA,
      // A partial selection is an ad-hoc session, not the stack's own log.
      copies: [{ release_id: first.release_id }],
      action_types: ["cleaned"],
    });

    expect(logged.session.stack_no).toBeNull();
    const after = (await service.getStack(stack.id, friendA))!;
    expect(after.status).toBe("open");
    expect(liveArtists(after)).toEqual([second.album_artist, next[0]]);
    const { rows } = await dbQuery<{ removed_reason: string; removed_session_id: number }>(
      `SELECT removed_reason, removed_session_id FROM record_care_session_items WHERE id = $1`,
      [first.id],
    );
    expect(rows[0]).toEqual({ removed_reason: "done", removed_session_id: logged.session.id });

    // Undo gives the record back and takes the refill out again.
    await service.voidSession(logged.session.id, friendA);
    const undone = (await service.getStack(stack.id, friendA))!;
    expect(liveArtists(undone)).toEqual(liveArtists(stack));
  });

  dbTest("logging every record of the stack as copies leaves it refilled, not empty", async () => {
    const { stack, next } = await pullTwoOfFour();
    await service.logSession({
      friend_id: friendA,
      copies: stack.items.map((item) => ({ release_id: item.release_id })),
      action_types: ["cleaned"],
    });
    const after = (await service.getStack(stack.id, friendA))!;
    expect(liveArtists(after)).toEqual(next);
  });

  dbTest("repairs a stack on read for care logged on its own, and only once", async () => {
    const { stack, next } = await pullTwoOfFour();
    await logOnItsOwn(stack.items[0].release_id);

    // Two processes loading the stack at once (both colours during a deploy).
    const loads = await Promise.all(
      Array.from({ length: 4 }, () => service.getStack(stack.id, friendA)),
    );

    for (const load of loads) {
      expect(liveArtists(load!)).toEqual([stack.items[1].album_artist, next[0]]);
    }
    // Two original slots and exactly one refill, however many repairs ran.
    expect(await itemCount(stack.id)).toBe(3);
    const open = await service.listStacks({
      friend_id: friendA,
      status: "open",
      limit: 20,
      offset: 0,
    });
    expect(liveArtists(open[0])).toEqual([stack.items[1].album_artist, next[0]]);
    expect(await itemCount(stack.id)).toBe(3);
  });

  dbTest("does not count cleaning that was voided, or done before the pull", async () => {
    await logOnItsOwn("stacks-r4");
    const { stack } = await service.pullStack({ friend_id: friendA, size: 3 });
    // r4 was cleaned before the pull, so the queue left it out; nothing is stale.
    const before = await itemCount(stack.id);
    await service.getStack(stack.id, friendA);
    expect(await itemCount(stack.id)).toBe(before);

    const { action } = await logOnItsOwn(stack.items[0].release_id);
    await recordCareService.voidAction(action.id, friendA);
    await service.getStack(stack.id, friendA);
    expect(await itemCount(stack.id)).toBe(before);
  });

  dbTest("clears a stack whose every record was cleaned and the queue has no more", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 100 });
    for (const item of stack.items) await logOnItsOwn(item.release_id);

    const after = (await service.getStack(stack.id, friendA))!;
    expect(after.status).toBe("discarded");
    expect(after.items).toEqual([]);
  });

  dbTest("resets: the same number, a new size, logged care untouched", async () => {
    const first = await service.pullStack({ friend_id: friendA, size: 3 });
    const done = first.stack.items[0];
    // The stack's first record is cleaned on its own, then the stack is reset.
    await service.logSession({
      friend_id: friendA,
      copies: [{ release_id: done.release_id }],
      action_types: ["cleaned"],
    });

    const reset = await service.pullStack({ friend_id: friendA, size: 2, reset: true });

    expect(reset.created).toBe(true);
    expect(reset.stack.id).not.toBe(first.stack.id);
    expect(reset.stack.stack_no).toBe(first.stack.stack_no);
    expect(reset.stack.items).toHaveLength(2);
    // The cleaned record stays out; the unfinished ones went back to the queue.
    expect(reset.stack.items.map((item) => item.release_id)).not.toContain(done.release_id);
    await expect(service.getStack(first.stack.id, friendA)).resolves.toMatchObject({
      status: "discarded",
    });
    const { rows } = await dbQuery<{ n: number }>(
      `SELECT count(*)::int AS n FROM record_actions WHERE friend_id = $1 AND voided_at IS NULL`,
      [friendA],
    );
    expect(rows[0].n).toBe(1);
  });

  dbTest("a reset with nothing to pull keeps the stack", async () => {
    const { stack } = await service.pullStack({ friend_id: friendA, size: 4 });
    // Every record cleaned straight in the database, without the repair running.
    await dbQuery(
      `INSERT INTO record_copies (friend_id, release_id, is_default)
       SELECT friend_id, release_id, true FROM albums WHERE friend_id = $1`,
      [friendA],
    );
    await dbQuery(
      `INSERT INTO record_actions (copy_id, friend_id, action_type, occurred_at)
       SELECT id, friend_id, 'cleaned', NOW() FROM record_copies WHERE friend_id = $1`,
      [friendA],
    );

    await expect(service.pullStack({ friend_id: friendA, reset: true, size: 2 })).rejects.toThrow(
      "Every record in the queue has been cleaned",
    );
    const { rows } = await dbQuery<{ status: string }>(
      `SELECT status FROM record_care_sessions WHERE id = $1`,
      [stack.id],
    );
    expect(rows[0].status).toBe("open");
  });
});
