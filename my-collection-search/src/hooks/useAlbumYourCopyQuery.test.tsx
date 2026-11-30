// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { isAlbumYourCopyKey, queryKeys } from "@/lib/queryKeys";

const api = vi.hoisted(() => ({ getAlbumYourCopy: vi.fn() }));
vi.mock("@/services/internalApi/albums", () => api);

import { useAlbumYourCopyQuery } from "./useAlbumYourCopyQuery";

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe("useAlbumYourCopyQuery", () => {
  it("loads the summary for one library", async () => {
    api.getAlbumYourCopy.mockResolvedValue({ release_id: "1", events: [] });
    const { result } = renderHook(() => useAlbumYourCopyQuery("1", 6), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data).toEqual({ release_id: "1", events: [] }));
    expect(api.getAlbumYourCopy).toHaveBeenCalledWith("1", 6);
  });

  it("waits for a release and a library", () => {
    api.getAlbumYourCopy.mockClear();
    renderHook(() => useAlbumYourCopyQuery("", 6), { wrapper: wrapper() });
    expect(api.getAlbumYourCopy).not.toHaveBeenCalled();
  });

  it("is the key a spin or care change invalidates, and no other album query", () => {
    expect(isAlbumYourCopyKey(queryKeys.albumYourCopy("1", 6))).toBe(true);
    expect(isAlbumYourCopyKey(queryKeys.albumAbout("1", 6))).toBe(false);
    expect(isAlbumYourCopyKey(queryKeys.albumDetail("1", 6))).toBe(false);
  });
});
