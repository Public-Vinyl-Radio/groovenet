// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  fetchLibraries: vi.fn(),
  lookupDiscogsUser: vi.fn(),
  updateLibrarySettings: vi.fn(),
}));
vi.mock("@/services/internalApi/friends", () => ({
  fetchLibraries: api.fetchLibraries,
  updateLibrarySettings: api.updateLibrarySettings,
}));
vi.mock("@/services/internalApi/discogs", () => ({ lookupDiscogsUser: api.lookupDiscogsUser }));

import { useDiscogsUserLookup, useLibrariesQuery, useUpdateLibrarySettings } from "./useLibraries";
import { queryKeys } from "@/lib/queryKeys";

function wrapper(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  return Wrapper;
}

beforeEach(() => vi.resetAllMocks());

describe("useLibrariesQuery", () => {
  it("loads the libraries", async () => {
    const body = { results: [], account_username: "owner", discogs_token_set: true };
    api.fetchLibraries.mockResolvedValue(body);
    const { result } = renderHook(() => useLibrariesQuery(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data).toEqual(body));
  });
});

describe("useDiscogsUserLookup", () => {
  it("does nothing until a username is submitted", () => {
    const { result } = renderHook(() => useDiscogsUserLookup(null), { wrapper: wrapper() });
    expect(result.current.fetchStatus).toBe("idle");
    expect(api.lookupDiscogsUser).not.toHaveBeenCalled();
  });

  it("looks the submitted username up once, and again only on request", async () => {
    api.lookupDiscogsUser.mockResolvedValue({ username: "dj", found: true, release_count: 3 });
    const { result } = renderHook(() => useDiscogsUserLookup("dj"), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.data?.found).toBe(true));
    expect(api.lookupDiscogsUser).toHaveBeenCalledTimes(1);
    expect(api.lookupDiscogsUser).toHaveBeenCalledWith("dj");
    await act(() => result.current.refetch());
    expect(api.lookupDiscogsUser).toHaveBeenCalledTimes(2);
  });

  it("surfaces a failed lookup without retrying it", async () => {
    api.lookupDiscogsUser.mockRejectedValue(new Error("Discogs lookup failed: HTTP 429"));
    const client = new QueryClient();
    const { result } = renderHook(() => useDiscogsUserLookup("dj"), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.lookupDiscogsUser).toHaveBeenCalledTimes(1);
  });
});

describe("useUpdateLibrarySettings (#1384)", () => {
  const listed = {
    account_username: "owner",
    discogs_token_set: true,
    results: [
      { id: 1, username: "owner", import_wantlist: false },
      { id: 2, username: "friend", import_wantlist: false },
    ],
  };
  const setup = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(queryKeys.libraries(), listed);
    api.fetchLibraries.mockResolvedValue(listed);
    const hook = renderHook(() => useUpdateLibrarySettings(), { wrapper: wrapper(client) });
    const flag = (id: number) =>
      (client.getQueryData(queryKeys.libraries()) as typeof listed).results.find((l) => l.id === id)
        ?.import_wantlist;
    return { ...hook, flag };
  };

  it("saves the library's choice and moves the switch at once", async () => {
    let resolve: (v: unknown) => void = () => {};
    api.updateLibrarySettings.mockReturnValue(new Promise((r) => (resolve = r)));
    const { result, flag } = setup();
    act(() => result.current.mutate({ friendId: 2, importWantlist: true }));
    await waitFor(() => expect(flag(2)).toBe(true));
    expect(flag(1)).toBe(false);
    expect(api.updateLibrarySettings).toHaveBeenCalledWith(2, { import_wantlist: true });
    resolve({ friend_id: 2, import_wantlist: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("saves Discogs price tracking on its own, and moves only that switch (#1396)", async () => {
    api.updateLibrarySettings.mockResolvedValue({ friend_id: 2, track_market: true });
    const { result, client } = (() => {
      const c = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      c.setQueryData(queryKeys.libraries(), {
        ...listed,
        results: listed.results.map((l) => ({ ...l, track_market: false })),
      });
      api.fetchLibraries.mockReturnValue(new Promise(() => {}));
      return {
        client: c,
        ...renderHook(() => useUpdateLibrarySettings(), { wrapper: wrapper(c) }),
      };
    })();
    act(() => result.current.mutate({ friendId: 2, trackMarket: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.updateLibrarySettings).toHaveBeenCalledWith(2, { track_market: true });
    const cached = client.getQueryData(queryKeys.libraries()) as {
      results: Array<{ id: number; import_wantlist: boolean; track_market: boolean }>;
    };
    expect(cached.results.find((l) => l.id === 2)).toMatchObject({
      import_wantlist: false,
      track_market: true,
    });
    expect(cached.results.find((l) => l.id === 1)?.track_market).toBe(false);
  });

  it("saves the Bandcamp lookup on its own (#1397)", async () => {
    api.updateLibrarySettings.mockResolvedValue({ friend_id: 2, bandcamp_lookup: true });
    api.fetchLibraries.mockReturnValue(new Promise(() => {}));
    const c = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    c.setQueryData(queryKeys.libraries(), {
      ...listed,
      results: listed.results.map((l) => ({ ...l, bandcamp_lookup: false })),
    });
    const { result } = renderHook(() => useUpdateLibrarySettings(), { wrapper: wrapper(c) });
    act(() => result.current.mutate({ friendId: 2, bandcampLookup: true }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(api.updateLibrarySettings).toHaveBeenCalledWith(2, { bandcamp_lookup: true });
    const cached = c.getQueryData(queryKeys.libraries()) as {
      results: Array<{ id: number; bandcamp_lookup: boolean; track_market?: boolean }>;
    };
    expect(cached.results.find((l) => l.id === 2)?.bandcamp_lookup).toBe(true);
    expect(cached.results.find((l) => l.id === 1)?.bandcamp_lookup).toBe(false);
  });

  it("puts the switch back when the save fails", async () => {
    api.updateLibrarySettings.mockRejectedValue(new Error("nope"));
    api.fetchLibraries.mockReturnValue(new Promise(() => {}));
    const { result, flag } = setup();
    act(() => result.current.mutate({ friendId: 2, importWantlist: true }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(flag(2)).toBe(false);
  });

  it("saves with nothing cached yet, and has nothing to put back on failure", async () => {
    api.updateLibrarySettings.mockRejectedValue(new Error("nope"));
    api.fetchLibraries.mockReturnValue(new Promise(() => {}));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useUpdateLibrarySettings(), { wrapper: wrapper(client) });
    act(() => result.current.mutate({ friendId: 2, importWantlist: true }));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(api.updateLibrarySettings).toHaveBeenCalledWith(2, { import_wantlist: true });
    expect(client.getQueryData(queryKeys.libraries())).toBeUndefined();
  });
});
