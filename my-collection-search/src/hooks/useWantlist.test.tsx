// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ addToWantlist: vi.fn(), removeFromWantlist: vi.fn() }));
vi.mock("@/services/internalApi/wantlist", () => api);

import { useAddToWantlist, useRemoveFromWantlist, useWantOtherPressing } from "./useWantlist";

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (c: QueryClient) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={c}>{children}</QueryClientProvider>;
  };

beforeEach(() => vi.resetAllMocks());

describe("wantlist hooks (#1416)", () => {
  it("adds, then reads albums, Home and that release again", async () => {
    const c = client();
    const spy = vi.spyOn(c, "invalidateQueries");
    api.addToWantlist.mockResolvedValue({ outcome: "added" });
    const { result } = renderHook(() => useAddToWantlist(), { wrapper: wrap(c) });
    await act(() => result.current.mutateAsync({ releaseId: "9", notes: "n" }));
    expect(api.addToWantlist).toHaveBeenCalledWith("9", "n");
    expect(spy.mock.calls.map(([f]) => f?.queryKey)).toEqual([
      ["albums"],
      ["home"],
      ["album", "9"],
    ]);
  });

  it("reads again even when the add fails", async () => {
    const c = client();
    const spy = vi.spyOn(c, "invalidateQueries");
    api.addToWantlist.mockRejectedValue(new Error("no"));
    const { result } = renderHook(() => useAddToWantlist(), { wrapper: wrap(c) });
    await act(() => result.current.mutateAsync({ releaseId: "9" }).catch(() => {}));
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it("removes", async () => {
    api.removeFromWantlist.mockResolvedValue({ outcome: "removed" });
    const { result } = renderHook(() => useRemoveFromWantlist(), { wrapper: wrap(client()) });
    await act(() => result.current.mutateAsync({ releaseId: "9" }));
    expect(api.removeFromWantlist).toHaveBeenCalledWith("9");
  });

  it("wants another pressing, removing the current want only when asked and only after the add", async () => {
    const c = client();
    const spy = vi.spyOn(c, "invalidateQueries");
    const order: string[] = [];
    api.addToWantlist.mockImplementation(async () => {
      order.push("add");
      return { outcome: "added" };
    });
    api.removeFromWantlist.mockImplementation(async () => {
      order.push("remove");
      return { outcome: "removed" };
    });
    const { result } = renderHook(() => useWantOtherPressing(), { wrapper: wrap(c) });
    await act(() =>
      result.current.mutateAsync({ releaseId: "2", currentReleaseId: "1", removeCurrent: false }),
    );
    expect(order).toEqual(["add"]);
    await act(() =>
      result.current.mutateAsync({ releaseId: "2", currentReleaseId: "1", removeCurrent: true }),
    );
    expect(order).toEqual(["add", "add", "remove"]);
    expect(api.removeFromWantlist).toHaveBeenCalledWith("1");
    await waitFor(() =>
      expect(spy.mock.calls.some(([f]) => f?.queryKey?.join() === "album,1")).toBe(true),
    );
  });

  it("keeps the current want when the add fails", async () => {
    api.addToWantlist.mockRejectedValue(new Error("no"));
    const { result } = renderHook(() => useWantOtherPressing(), { wrapper: wrap(client()) });
    await act(() =>
      result.current
        .mutateAsync({ releaseId: "2", currentReleaseId: "1", removeCurrent: true })
        .catch(() => {}),
    );
    expect(api.removeFromWantlist).not.toHaveBeenCalled();
  });
});
