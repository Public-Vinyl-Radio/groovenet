// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  getAlbumMarket: vi.fn(),
  refreshAlbumMarket: vi.fn(),
  refreshAlbumBandcamp: vi.fn(),
  decideAlbumBandcamp: vi.fn(),
}));
vi.mock("@/services/internalApi/albums", () => api);

import {
  MARKET_POLL_MS,
  useAlbumMarketQuery,
  useDecideAlbumBandcamp,
  useRefreshAlbumBandcamp,
  useRefreshAlbumMarket,
} from "./useAlbumMarket";
import { queryKeys } from "@/lib/queryKeys";

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (c: QueryClient) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={c}>{children}</QueryClientProvider>;
  };

beforeEach(() => vi.resetAllMocks());

describe("useAlbumMarketQuery (#1396)", () => {
  it("loads the panel data for a wanted album", async () => {
    api.getAlbumMarket.mockResolvedValue({ refreshing: false, bandcamp: { refreshing: false } });
    const { result } = renderHook(() => useAlbumMarketQuery("100", 1), { wrapper: wrap(client()) });
    await waitFor(() =>
      expect(result.current.data).toEqual({ refreshing: false, bandcamp: { refreshing: false } }),
    );
    expect(api.getAlbumMarket).toHaveBeenCalledWith("100", 1);
  });

  it("does not load for another ownership, or without ids", () => {
    renderHook(() => useAlbumMarketQuery("100", 1, false), { wrapper: wrap(client()) });
    renderHook(() => useAlbumMarketQuery("", 1), { wrapper: wrap(client()) });
    renderHook(() => useAlbumMarketQuery("100", 0), { wrapper: wrap(client()) });
    expect(api.getAlbumMarket).not.toHaveBeenCalled();
  });

  it("polls while a refresh runs and stops when it is done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.getAlbumMarket
        .mockResolvedValueOnce({ refreshing: true, bandcamp: { refreshing: false } })
        .mockResolvedValue({ refreshing: false, bandcamp: { refreshing: false } });
      const { result } = renderHook(() => useAlbumMarketQuery("100", 1), {
        wrapper: wrap(client()),
      });
      await waitFor(() => expect(result.current.data?.refreshing).toBe(true));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MARKET_POLL_MS + 50);
      });
      await waitFor(() => expect(result.current.data?.refreshing).toBe(false));
      const calls = api.getAlbumMarket.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(MARKET_POLL_MS * 3);
      });
      expect(api.getAlbumMarket).toHaveBeenCalledTimes(calls);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("useRefreshAlbumMarket (#1396)", () => {
  it("asks for a refresh and reads the panel again", async () => {
    api.refreshAlbumMarket.mockResolvedValue({ status: "queued" });
    const c = client();
    const invalidate = vi.spyOn(c, "invalidateQueries");
    const { result } = renderHook(() => useRefreshAlbumMarket("100", 1), { wrapper: wrap(c) });
    await act(() => result.current.mutateAsync());
    expect(api.refreshAlbumMarket).toHaveBeenCalledWith("100", 1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.albumMarket("100", 1) });
  });
});

describe("Bandcamp mutations (#1397)", () => {
  it("looks up now and reads the panel again", async () => {
    api.refreshAlbumBandcamp.mockResolvedValue({ status: "queued" });
    const c = client();
    const invalidate = vi.spyOn(c, "invalidateQueries");
    const { result } = renderHook(() => useRefreshAlbumBandcamp("100", 1), { wrapper: wrap(c) });
    await act(() => result.current.mutateAsync());
    expect(api.refreshAlbumBandcamp).toHaveBeenCalledWith("100", 1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.albumMarket("100", 1) });
  });

  it("saves a decision, then reads the panel and the album lists again", async () => {
    api.decideAlbumBandcamp.mockResolvedValue({});
    const c = client();
    const invalidate = vi.spyOn(c, "invalidateQueries");
    const { result } = renderHook(() => useDecideAlbumBandcamp("100", 1), { wrapper: wrap(c) });
    await act(() => result.current.mutateAsync("confirm"));
    expect(api.decideAlbumBandcamp).toHaveBeenCalledWith("100", 1, "confirm");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.albumMarket("100", 1) });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["albums"] });
  });
});
