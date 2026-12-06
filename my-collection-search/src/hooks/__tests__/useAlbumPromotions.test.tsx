// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";

const api = vi.hoisted(() => ({
  listAlbumPromotions: vi.fn(),
  getAlbumPromotion: vi.fn(),
  promoteAlbumPromotion: vi.fn(),
  keepAlbumPromotion: vi.fn(),
}));
vi.mock("@/services/internalApi/albums", () => api);

import {
  useAlbumPromotionQuery,
  useAlbumPromotionsQuery,
  useKeepAlbumPromotion,
  usePromoteAlbum,
} from "../useAlbumPromotions";

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, invalidate, Wrapper };
}

beforeEach(() => vi.clearAllMocks());

describe("useAlbumPromotionsQuery", () => {
  it("waits for a library, then lists its pending promotions", async () => {
    api.listAlbumPromotions.mockResolvedValue([{ id: 1 }]);
    const { Wrapper, client } = wrapper();
    const { result, rerender } = renderHook(({ id }) => useAlbumPromotionsQuery(id, "W"), {
      wrapper: Wrapper,
      initialProps: { id: null as number | null },
    });
    expect(result.current.fetchStatus).toBe("idle");
    rerender({ id: 6 });
    await waitFor(() => expect(result.current.data).toEqual([{ id: 1 }]));
    expect(api.listAlbumPromotions).toHaveBeenCalledWith(6, "W");
    expect(client.getQueryData(queryKeys.albumPromotions(6, "W"))).toEqual([{ id: 1 }]);
  });
});

describe("useAlbumPromotionQuery", () => {
  it("fetches only with an id", async () => {
    api.getAlbumPromotion.mockResolvedValue({ promotion: { id: 2 } });
    const { Wrapper } = wrapper();
    const { result, rerender } = renderHook(({ id }) => useAlbumPromotionQuery(id), {
      wrapper: Wrapper,
      initialProps: { id: null as number | null },
    });
    expect(result.current.fetchStatus).toBe("idle");
    rerender({ id: 2 });
    await waitFor(() => expect(result.current.data).toEqual({ promotion: { id: 2 } }));
    expect(api.getAlbumPromotion).toHaveBeenCalledWith(2);
  });
});

describe("decisions", () => {
  it("a promote refreshes the notices and every album and track view", async () => {
    api.promoteAlbumPromotion.mockResolvedValue({});
    const { Wrapper, invalidate } = wrapper();
    const { result } = renderHook(() => usePromoteAlbum(), { wrapper: Wrapper });
    await act(() => result.current.mutateAsync({ id: 1, pairs: [{ from: "a", to: null }] }));
    expect(api.promoteAlbumPromotion).toHaveBeenCalledWith(1, [{ from: "a", to: null }]);
    const keys = invalidate.mock.calls.map((c) => c[0]?.queryKey);
    expect(keys).toEqual([
      queryKeys.albumPromotionsRoot(),
      queryKeys.albumsRoot(),
      ["album"],
      ["tracks"],
    ]);
  });

  it("keep both refreshes only the notices", async () => {
    api.keepAlbumPromotion.mockResolvedValue({});
    const { Wrapper, invalidate } = wrapper();
    const { result } = renderHook(() => useKeepAlbumPromotion(), { wrapper: Wrapper });
    await act(() => result.current.mutateAsync(3));
    expect(api.keepAlbumPromotion).toHaveBeenCalledWith(3);
    expect(invalidate.mock.calls.map((c) => c[0]?.queryKey)).toEqual([
      queryKeys.albumPromotionsRoot(),
    ]);
  });
});
