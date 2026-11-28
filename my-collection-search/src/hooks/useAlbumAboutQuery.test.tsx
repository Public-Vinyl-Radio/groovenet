// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({ getAlbumAbout: vi.fn() }));
vi.mock("@/services/internalApi/albums", () => api);

import { useAlbumAboutQuery } from "./useAlbumAboutQuery";

const wrapper = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

describe("useAlbumAboutQuery", () => {
  it("loads the album's facts for one library", async () => {
    api.getAlbumAbout.mockResolvedValue({ release_id: "1", parsed: true });
    const { result } = renderHook(() => useAlbumAboutQuery("1", 6), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data).toEqual({ release_id: "1", parsed: true }));
    expect(api.getAlbumAbout).toHaveBeenCalledWith("1", 6);
  });

  it("waits for a release and a library", () => {
    api.getAlbumAbout.mockClear();
    renderHook(() => useAlbumAboutQuery("", 6), { wrapper: wrapper() });
    expect(api.getAlbumAbout).not.toHaveBeenCalled();
  });
});
