// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ getAlbumOfTheDay: vi.fn(), openAlbumOfTheDayPick: vi.fn() }));
vi.mock("@/services/internalApi/albumOfTheDay", () => api);

import { useAlbumOfTheDayQuery, useOpenAlbumOfTheDayPick } from "./useAlbumOfTheDayQuery";

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe("album of the day hooks (#1644)", () => {
  it("loads the days for the date and count asked for", async () => {
    api.getAlbumOfTheDay.mockResolvedValue({ days: [] });
    const { result } = renderHook(() => useAlbumOfTheDayQuery({ date: "2026-12-22", days: 8 }), {
      wrapper: wrapper(),
    });
    expect(result.current.picks).toBeNull();
    await waitFor(() => expect(result.current.picks).toEqual({ days: [] }));
    expect(api.getAlbumOfTheDay).toHaveBeenCalledWith({ date: "2026-12-22", days: 8 });
  });

  it("waits while disabled", () => {
    api.getAlbumOfTheDay.mockClear();
    renderHook(() => useAlbumOfTheDayQuery({}, { enabled: false }), { wrapper: wrapper() });
    expect(api.getAlbumOfTheDay).not.toHaveBeenCalled();
  });

  it("posts an open, and drops a failure", async () => {
    api.openAlbumOfTheDayPick.mockResolvedValueOnce({ opened_at: "x" });
    const { result } = renderHook(() => useOpenAlbumOfTheDayPick(), { wrapper: wrapper() });
    result.current({ date: "2026-12-23", slot: 2 });
    await waitFor(() =>
      expect(api.openAlbumOfTheDayPick).toHaveBeenCalledWith({ date: "2026-12-23", slot: 2 }),
    );
    api.openAlbumOfTheDayPick.mockRejectedValueOnce(new Error("offline"));
    result.current({ date: "2026-12-23", slot: 3 });
    await waitFor(() => expect(api.openAlbumOfTheDayPick).toHaveBeenCalledTimes(2));
  });
});
