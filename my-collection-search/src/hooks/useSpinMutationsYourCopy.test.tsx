// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryKeys } from "@/lib/queryKeys";

const api = vi.hoisted(() => ({ createSpin: vi.fn(), updateSpin: vi.fn(), deleteSpin: vi.fn() }));
vi.mock("@/services/internalApi/spins", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));

import { useSpinMutations } from "./useSpinsQuery";

// A logged, edited or deleted spin changes "Your copy" (#1332): the spin count and dates.
describe("useSpinMutations and Your copy", () => {
  it("refreshes the album's Your copy after every spin change", async () => {
    api.createSpin.mockResolvedValue({});
    api.updateSpin.mockResolvedValue({});
    api.deleteSpin.mockResolvedValue({});
    const client = new QueryClient();
    client.setQueryData(queryKeys.albumYourCopy("1", 6), { events: [] });
    client.setQueryData(queryKeys.albumAbout("1", 6), { parsed: true });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useSpinMutations(6), { wrapper });

    for (const run of [
      () => result.current.createSpin({} as never),
      () => result.current.updateSpin(1, {} as never),
      () => result.current.deleteSpin(1),
    ]) {
      client.setQueryData(queryKeys.albumYourCopy("1", 6), { events: [] });
      await act(async () => {
        await run();
      });
      expect(client.getQueryState(queryKeys.albumYourCopy("1", 6))?.isInvalidated).toBe(true);
      expect(client.getQueryState(queryKeys.albumAbout("1", 6))?.isInvalidated).toBe(false);
    }
  });
});
