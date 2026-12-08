// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const state = vi.hoisted(() => ({
  owner: true,
  libraries: undefined as
    undefined | { account_username: string | null; discogs_token_set: boolean },
  importer: {
    running: false,
    progress: null as string | null,
    failure: null as string | null,
    start: vi.fn(),
  },
  username: undefined as unknown,
  toast: vi.fn(),
}));
vi.mock("@/providers/HouseholdProvider", () => ({
  useHousehold: () => ({ data: { current: { is_owner: state.owner } } }),
}));
vi.mock("@/hooks/useLibraries", () => ({ useLibrariesQuery: () => ({ data: state.libraries }) }));
vi.mock("@/hooks/useDiscogsImport", () => ({
  useDiscogsImport: (username: unknown) => {
    state.username = username;
    return state.importer;
  },
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: state.toast } }));

import { useHomeSync } from "./useHomeSync";

beforeEach(() => {
  state.owner = true;
  state.libraries = { account_username: "alice", discogs_token_set: true };
  state.importer = { running: false, progress: null, failure: null, start: vi.fn() };
  state.toast.mockReset();
});

describe("useHomeSync", () => {
  it("is hidden from a non-owner profile", () => {
    state.owner = false;
    expect(renderHook(() => useHomeSync()).result.current).toEqual({ state: "hidden" });
  });

  it("is hidden until the libraries load", () => {
    state.libraries = undefined;
    expect(renderHook(() => useHomeSync()).result.current).toEqual({ state: "hidden" });
  });

  it("syncs the server account, and nothing else", () => {
    const { result } = renderHook(() => useHomeSync());
    expect(state.username).toBe("alice");
    expect(result.current.state).toBe("ready");
    if (result.current.state === "ready") result.current.start();
    expect(state.importer.start).toHaveBeenCalledWith("alice");
  });

  it("is unavailable, with the reason, without a token or a username", () => {
    state.libraries = { account_username: null, discogs_token_set: false };
    expect(renderHook(() => useHomeSync()).result.current).toEqual({
      state: "unavailable",
      reason: "Needs a Discogs token and a Discogs username",
    });
    state.libraries = { account_username: "alice", discogs_token_set: false };
    expect(renderHook(() => useHomeSync()).result.current).toMatchObject({
      reason: "Needs a Discogs token",
    });
  });

  it("reports the running import with its progress", () => {
    state.importer = { ...state.importer, running: true, progress: "10 of 20" };
    expect(renderHook(() => useHomeSync()).result.current).toEqual({
      state: "syncing",
      progress: "10 of 20",
    });
  });

  it("toasts with Resume when a running import fails, and Resume restarts it", () => {
    state.importer = { ...state.importer, running: true };
    const { rerender } = renderHook(() => useHomeSync());
    expect(state.toast).not.toHaveBeenCalled();
    state.importer = { ...state.importer, running: false, failure: "Rate limited" };
    rerender();
    expect(state.toast).toHaveBeenCalledTimes(1);
    const toast = state.toast.mock.calls[0][0];
    expect(toast).toMatchObject({ type: "error", description: "Rate limited" });
    toast.action.onClick();
    expect(state.importer.start).toHaveBeenCalledWith("alice");
  });

  it("resumes the server account when no username is known", () => {
    state.libraries = { account_username: null, discogs_token_set: true };
    state.importer = { ...state.importer, running: true };
    const { rerender } = renderHook(() => useHomeSync());
    state.importer = { ...state.importer, running: false, failure: "Stopped" };
    rerender();
    state.toast.mock.calls[0][0].action.onClick();
    expect(state.importer.start).toHaveBeenCalledWith(undefined);
  });

  it("does not toast a failure left over from an earlier visit", () => {
    state.importer = { ...state.importer, failure: "Old failure" };
    renderHook(() => useHomeSync());
    expect(state.toast).not.toHaveBeenCalled();
  });
});
