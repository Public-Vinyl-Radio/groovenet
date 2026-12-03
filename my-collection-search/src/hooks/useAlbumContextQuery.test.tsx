// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ getAlbumContext: vi.fn() }));
vi.mock("@/services/internalApi/albums", () => api);

import { useAlbumContextQuery } from "./useAlbumContextQuery";

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe("useAlbumContextQuery", () => {
  it("loads the album context for one library (#1371)", async () => {
    api.getAlbumContext.mockResolvedValue({ release_id: "1", parsed: true });
    const { result } = renderHook(() => useAlbumContextQuery("1", 6), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data).toEqual({ release_id: "1", parsed: true }));
    expect(api.getAlbumContext).toHaveBeenCalledWith("1", 6);
  });

  it("waits for a release and a library", () => {
    api.getAlbumContext.mockClear();
    renderHook(() => useAlbumContextQuery("", 6), { wrapper: wrapper() });
    expect(api.getAlbumContext).not.toHaveBeenCalled();
  });
});
