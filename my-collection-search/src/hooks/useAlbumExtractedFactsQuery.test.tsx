// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ getAlbumExtractedFacts: vi.fn() }));
vi.mock("@/services/internalApi/albums", () => api);

import { useAlbumExtractedFactsQuery } from "./useAlbumExtractedFactsQuery";

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe("useAlbumExtractedFactsQuery", () => {
  it("loads one library's album facts (#1334)", async () => {
    api.getAlbumExtractedFacts.mockResolvedValue({ release_id: "1", facts: [] });
    const { result } = renderHook(() => useAlbumExtractedFactsQuery("1", 6), {
      wrapper: wrapper(),
    });
    await waitFor(() => expect(result.current.data).toEqual({ release_id: "1", facts: [] }));
    expect(api.getAlbumExtractedFacts).toHaveBeenCalledWith("1", 6);
  });

  it("waits for a release and a library", () => {
    api.getAlbumExtractedFacts.mockClear();
    renderHook(() => useAlbumExtractedFactsQuery("", 6), { wrapper: wrapper() });
    expect(api.getAlbumExtractedFacts).not.toHaveBeenCalled();
  });
});
