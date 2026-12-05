// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";

const api = vi.hoisted(() => ({
  listRecordCopies: vi.fn(),
  createRecordCopy: vi.fn(),
  updateRecordCopy: vi.fn(),
  updateDefaultRecordCopy: vi.fn(),
  deleteRecordCopy: vi.fn(),
  listRecordActions: vi.fn(),
  createRecordAction: vi.fn(),
  voidRecordAction: vi.fn(),
  listRecordCare: vi.fn(),
  getRecordCareSummary: vi.fn(),
  getRecordCareQueue: vi.fn(),
  getRecordCareProgress: vi.fn(),
  listRecordCareStacks: vi.fn(),
  pullRecordCareStack: vi.fn(),
  discardRecordCareStack: vi.fn(),
  replaceRecordCareStackItem: vi.fn(),
  replaceRecordCareStackItems: vi.fn(),
  listRecordCareLog: vi.fn(),
  logRecordCareSession: vi.fn(),
  voidRecordCareSession: vi.fn(),
}));
vi.mock("@/services/internalApi/recordCare", () => api);

import {
  useOpenRecordCareStackQuery,
  useRecordActionsQuery,
  useRecordCareLogQuery,
  useRecordCareMutations,
  useRecordCareProgressQuery,
  useRecordCareQuery,
  useRecordCareQueueQuery,
  useRecordCareSessionMutations,
  useRecordCareStackMutations,
  useRecordCareSummaryQuery,
  useRecordCopiesQuery,
} from "./useRecordCareQuery";
import type { RecordCopyListItem } from "@/services/internalApi/recordCare";

const copy: RecordCopyListItem = {
  id: 3,
  friend_id: 7,
  release_id: "rel",
  is_default: true,
  label: null,
  notes: null,
  inner_sleeve_type: null,
  last_cleaned_at: null,
  deleted_at: null,
  created_at: null,
  updated_at: null,
};

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { wrapper, invalidate, client };
}

beforeEach(() => vi.resetAllMocks());

describe("useRecordCopiesQuery", () => {
  it("returns the copies and the overdue threshold", async () => {
    api.listRecordCopies.mockResolvedValue({ items: [copy], overdue_days: 365 });
    const { wrapper } = setup();

    const { result } = renderHook(() => useRecordCopiesQuery({ friend_id: 7, release_id: "rel" }), {
      wrapper,
    });

    await waitFor(() => expect(result.current.copies).toEqual([copy]));
    expect(result.current.overdueDays).toBe(365);
    expect(api.listRecordCopies).toHaveBeenCalledWith({ friend_id: 7, release_id: "rel" });
  });

  it("is empty until loaded, and waits while disabled", () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () => useRecordCopiesQuery({ friend_id: 7, release_id: "rel" }, { enabled: false }),
      { wrapper },
    );
    expect(result.current.copies).toEqual([]);
    expect(result.current.overdueDays).toBeUndefined();
    expect(api.listRecordCopies).not.toHaveBeenCalled();
  });
});

describe("useRecordActionsQuery", () => {
  it("fetches a real copy's history", async () => {
    api.listRecordActions.mockResolvedValue({ items: [{ id: 11 }], limit: 100, offset: 0 });
    const { wrapper } = setup();

    const { result } = renderHook(() => useRecordActionsQuery(3, { friend_id: 7 }), { wrapper });

    await waitFor(() => expect(result.current.actions).toEqual([{ id: 11 }]));
    expect(api.listRecordActions).toHaveBeenCalledWith(3, { friend_id: 7, limit: 100 });
  });

  it("fetches nothing for an implicit copy", () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useRecordActionsQuery(null, { friend_id: 7 }), { wrapper });
    expect(result.current.actions).toEqual([]);
    expect(api.listRecordActions).not.toHaveBeenCalled();
  });
});

describe("useRecordCareQuery", () => {
  it("returns a page of copies needing care", async () => {
    api.listRecordCare.mockResolvedValue({ items: [{ release_id: "rel" }], total: 1 });
    const { wrapper } = setup();
    const params = { friend_id: 7, status: "never_cleaned" as const, limit: 50, offset: 0 };

    const { result } = renderHook(() => useRecordCareQuery(params), { wrapper });

    await waitFor(() => expect(result.current.items).toEqual([{ release_id: "rel" }]));
    expect(api.listRecordCare).toHaveBeenCalledWith(params);
  });

  it("is empty while disabled", () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useRecordCareQuery({ friend_id: 0 }, { enabled: false }), {
      wrapper,
    });
    expect(result.current.items).toEqual([]);
  });
});

describe("useRecordCareSummaryQuery", () => {
  it("gets the counts", async () => {
    api.getRecordCareSummary.mockResolvedValue({ total: 4 });
    const { wrapper } = setup();

    const { result } = renderHook(() => useRecordCareSummaryQuery({ friend_id: 7 }), { wrapper });

    await waitFor(() => expect(result.current.data).toEqual({ total: 4 }));
  });

  it("waits while disabled", () => {
    const { wrapper } = setup();
    renderHook(() => useRecordCareSummaryQuery({ friend_id: 7 }, { enabled: false }), { wrapper });
    expect(api.getRecordCareSummary).not.toHaveBeenCalled();
  });
});

describe("useRecordCareMutations", () => {
  async function run(act: (m: ReturnType<typeof useRecordCareMutations>) => Promise<unknown>) {
    const { wrapper, invalidate } = setup();
    const { result } = renderHook(() => useRecordCareMutations(7), { wrapper });
    await act(result.current);
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.recordCareRoot() }),
    );
  }

  it("adds a copy for the friend", async () => {
    api.createRecordCopy.mockResolvedValue({});
    await run((m) => m.addCopy({ release_id: "rel", label: "Copy 2" }));
    expect(api.createRecordCopy).toHaveBeenCalledWith({
      friend_id: 7,
      release_id: "rel",
      label: "Copy 2",
    });
  });

  it("edits a real copy by id", async () => {
    api.updateRecordCopy.mockResolvedValue({});
    await run((m) => m.updateCopy(copy, { notes: "VG+" }));
    expect(api.updateRecordCopy).toHaveBeenCalledWith(3, { friend_id: 7, notes: "VG+" });
    expect(api.updateDefaultRecordCopy).not.toHaveBeenCalled();
  });

  it("edits an implicit default copy by release", async () => {
    api.updateDefaultRecordCopy.mockResolvedValue({});
    await run((m) => m.updateCopy({ ...copy, id: null }, { label: "DJ copy" }));
    expect(api.updateDefaultRecordCopy).toHaveBeenCalledWith({
      friend_id: 7,
      release_id: "rel",
      label: "DJ copy",
    });
    expect(api.updateRecordCopy).not.toHaveBeenCalled();
  });

  it("removes a copy", async () => {
    api.deleteRecordCopy.mockResolvedValue({});
    await run((m) => m.removeCopy(4));
    expect(api.deleteRecordCopy).toHaveBeenCalledWith(4, 7);
  });

  it("logs an action for the friend", async () => {
    api.createRecordAction.mockResolvedValue({});
    await run((m) => m.logAction({ copy_id: 3, action_type: "inspected" }));
    expect(api.createRecordAction).toHaveBeenCalledWith({
      friend_id: 7,
      copy_id: 3,
      action_type: "inspected",
    });
  });

  it("voids an action", async () => {
    api.voidRecordAction.mockResolvedValue({});
    await run((m) => m.voidAction(11));
    expect(api.voidRecordAction).toHaveBeenCalledWith(11, 7);
  });
});

const stack = {
  id: 12,
  friend_id: 7,
  stack_no: 2,
  source: "web" as const,
  status: "open" as const,
  created_at: "2026-11-01T10:00:00Z",
  logged_at: null,
  voided_at: null,
  items: [],
};

describe("useRecordCareQueueQuery", () => {
  it("asks for the backlog page length", async () => {
    api.getRecordCareQueue.mockResolvedValue({ backlog: { items: [] } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRecordCareQueueQuery({ friend_id: 7, limit: 20 }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toEqual({ backlog: { items: [] } }));
    expect(api.getRecordCareQueue).toHaveBeenCalledWith({ friend_id: 7, limit: 20 });
  });

  it("waits while disabled", () => {
    const { wrapper } = setup();
    renderHook(() => useRecordCareQueueQuery({ friend_id: 7, limit: 20 }, { enabled: false }), {
      wrapper,
    });
    expect(api.getRecordCareQueue).not.toHaveBeenCalled();
  });
});

describe("useRecordCareProgressQuery", () => {
  it("gets the progress", async () => {
    api.getRecordCareProgress.mockResolvedValue({ cleaned: 10 });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRecordCareProgressQuery({ friend_id: 7 }), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ cleaned: 10 }));
  });

  it("waits while disabled", () => {
    const { wrapper } = setup();
    renderHook(() => useRecordCareProgressQuery({ friend_id: 7 }, { enabled: false }), {
      wrapper,
    });
    expect(api.getRecordCareProgress).not.toHaveBeenCalled();
  });
});

describe("useOpenRecordCareStackQuery", () => {
  it("returns the open stack", async () => {
    api.listRecordCareStacks.mockResolvedValue({ items: [stack], limit: 1, offset: 0 });
    const { wrapper } = setup();
    const { result } = renderHook(() => useOpenRecordCareStackQuery({ friend_id: 7 }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.data).toEqual(stack));
    expect(api.listRecordCareStacks).toHaveBeenCalledWith({
      friend_id: 7,
      status: "open",
      limit: 1,
    });
  });

  it("is null when no stack is open", async () => {
    api.listRecordCareStacks.mockResolvedValue({ items: [], limit: 1, offset: 0 });
    const { wrapper } = setup();
    const { result } = renderHook(() => useOpenRecordCareStackQuery({ friend_id: 7 }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it("waits while disabled", () => {
    const { wrapper } = setup();
    renderHook(() => useOpenRecordCareStackQuery({ friend_id: 7 }, { enabled: false }), {
      wrapper,
    });
    expect(api.listRecordCareStacks).not.toHaveBeenCalled();
  });
});

describe("useRecordCareStackMutations", () => {
  const openKey = queryKeys.recordCareOpenStack({ friend_id: 7 });

  it("pulls a stack, caches it and refreshes the queue", async () => {
    api.pullRecordCareStack.mockResolvedValue({ stack, created: true });
    const { wrapper, invalidate, client } = setup();
    const { result } = renderHook(() => useRecordCareStackMutations(7), { wrapper });

    await result.current.pullStack(10);

    expect(api.pullRecordCareStack).toHaveBeenCalledWith({ friend_id: 7, size: 10 });
    expect(client.getQueryData(openKey)).toEqual(stack);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.recordCareRoot() });
  });

  it("discards a stack and clears the cache", async () => {
    api.discardRecordCareStack.mockResolvedValue({ stack, success: true });
    const { wrapper, invalidate, client } = setup();
    client.setQueryData(openKey, stack);
    const { result } = renderHook(() => useRecordCareStackMutations(7), { wrapper });

    await result.current.discardStack(12);

    expect(api.discardRecordCareStack).toHaveBeenCalledWith(12, 7);
    expect(client.getQueryData(openKey)).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.recordCareRoot() });
  });
});

describe("replacing a stack's records (#1010)", () => {
  const openKey = queryKeys.recordCareOpenStack({ friend_id: 7 });
  const refilled = { ...stack, items: [] };

  it("takes one out, caches the refilled stack and refreshes the queue", async () => {
    api.replaceRecordCareStackItem.mockResolvedValue({
      stack: refilled,
      replacements: [],
      session_id: 8,
    });
    const { wrapper, invalidate, client } = setup();
    const { result } = renderHook(() => useRecordCareStackMutations(7), { wrapper });

    await result.current.replaceItem({ stackId: 12, itemId: 21, body: { reason: "skipped" } });

    expect(api.replaceRecordCareStackItem).toHaveBeenCalledWith(12, 21, {
      friend_id: 7,
      reason: "skipped",
    });
    expect(client.getQueryData(openKey)).toEqual(refilled);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.recordCareRoot() });
  });

  it("takes several out, and clears the cache when the stack emptied", async () => {
    api.replaceRecordCareStackItems.mockResolvedValue({
      stack: { ...stack, status: "discarded" },
      replacements: [],
      session_id: null,
    });
    const { wrapper, client } = setup();
    client.setQueryData(openKey, stack);
    const { result } = renderHook(() => useRecordCareStackMutations(7), { wrapper });

    await result.current.replaceItems({
      stackId: 12,
      body: { reason: "skipped", item_ids: [21, 22] },
    });

    expect(api.replaceRecordCareStackItems).toHaveBeenCalledWith(12, {
      friend_id: 7,
      reason: "skipped",
      item_ids: [21, 22],
    });
    expect(client.getQueryData(openKey)).toBeNull();
  });
});

describe("useRecordCareLogQuery", () => {
  it("asks for the log length so far", async () => {
    api.listRecordCareLog.mockResolvedValue({ items: [], total: 0, limit: 8, offset: 0 });
    const { wrapper } = setup();
    const { result } = renderHook(() => useRecordCareLogQuery({ friend_id: 7, limit: 8 }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.listRecordCareLog).toHaveBeenCalledWith({ friend_id: 7, limit: 8 });
  });

  it("waits while disabled", () => {
    const { wrapper } = setup();
    renderHook(() => useRecordCareLogQuery({ friend_id: 7, limit: 8 }, { enabled: false }), {
      wrapper,
    });
    expect(api.listRecordCareLog).not.toHaveBeenCalled();
  });
});

describe("useRecordCareSessionMutations", () => {
  const openKey = queryKeys.recordCareOpenStack({ friend_id: 7 });
  const logged = { ...stack, status: "logged" as const, logged_at: "2026-11-01T11:00:00Z" };
  const adHoc = { ...logged, stack_no: null };

  it("logs a stack, clears the open stack and refreshes the root", async () => {
    api.logRecordCareSession.mockResolvedValue({ session: logged, actions: [], copies: [] });
    const { wrapper, invalidate, client } = setup();
    client.setQueryData(openKey, stack);
    const { result } = renderHook(() => useRecordCareSessionMutations(7), { wrapper });

    await result.current.logSession({ stack_id: stack.id, action_types: ["cleaned"] });

    expect(api.logRecordCareSession).toHaveBeenCalledWith({
      friend_id: 7,
      stack_id: stack.id,
      action_types: ["cleaned"],
    });
    expect(client.getQueryData(openKey)).toBeNull();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.recordCareRoot() });
  });

  it("leaves an open stack alone when logging an ad-hoc selection", async () => {
    api.logRecordCareSession.mockResolvedValue({ session: adHoc, actions: [], copies: [] });
    const { wrapper, client } = setup();
    client.setQueryData(openKey, stack);
    const { result } = renderHook(() => useRecordCareSessionMutations(7), { wrapper });

    await result.current.logSession({ copies: [{ copy_id: 3 }], action_types: ["inspected"] });

    expect(client.getQueryData(openKey)).toEqual(stack);
  });

  it("undoes a stack's log and caches the reopened stack", async () => {
    api.voidRecordCareSession.mockResolvedValue({
      session: stack,
      actions: [],
      copies: [],
      success: true,
    });
    const { wrapper, invalidate, client } = setup();
    const { result } = renderHook(() => useRecordCareSessionMutations(7), { wrapper });

    await result.current.voidSession(stack.id);

    expect(api.voidRecordCareSession).toHaveBeenCalledWith(stack.id, 7);
    expect(client.getQueryData(openKey)).toEqual(stack);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.recordCareRoot() });
  });

  it("undoes an ad-hoc log without touching the open stack", async () => {
    api.voidRecordCareSession.mockResolvedValue({
      session: { ...adHoc, voided_at: "2026-11-01T11:05:00Z" },
      actions: [],
      copies: [],
      success: true,
    });
    const { wrapper, client } = setup();
    const { result } = renderHook(() => useRecordCareSessionMutations(7), { wrapper });

    await result.current.voidSession(9);

    expect(client.getQueryData(openKey)).toBeUndefined();
  });
});
