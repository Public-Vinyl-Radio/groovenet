// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { Playlist } from "@/types/track";

const household = vi.hoisted(() => vi.fn());
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: household }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const playlists = [
  { id: 1, name: "Mine shared", owner_id: "me", owner_name: "Adam", visibility: "household" },
  { id: 2, name: "Mine private", owner_id: "me", owner_name: "Adam", visibility: "private" },
  { id: 3, name: "Sam's mix", owner_id: "sam", owner_name: "Sam", visibility: "household" },
].map((p) => ({ ...p, tracks: [], created_at: "2026-01-01T00:00:00Z" })) as unknown as Playlist[];
vi.mock("@/providers/PlaylistsProvider", () => ({
  usePlaylists: () => ({
    playlists,
    playlistsLoading: false,
    loadingPlaylists: null,
    fetchPlaylists: vi.fn(),
  }),
}));
vi.mock("@/providers/PlaybackTargetProvider", () => ({
  usePlaybackPlayer: () => ({ replacePlaylist: vi.fn(), appendToQueue: vi.fn() }),
}));
vi.mock("@/hooks/useFriendsQuery", () => ({ useFriendsQuery: () => ({ friends: [] }) }));
vi.mock("@/hooks/useDeletePlaylistMutation", () => ({
  useDeletePlaylistMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/components/ui/toaster", () => ({ Toaster: () => null, toaster: { create: vi.fn() } }));
vi.mock("@/components/FriendSelectDialog", () => ({ default: () => null }));

import PlaylistManager from "./PlaylistManager";

const users = [
  { id: "me", name: "Adam", is_owner: true },
  { id: "sam", name: "Sam", is_owner: false },
];
const names = () =>
  ["Mine shared", "Mine private", "Sam's mix"].filter((n) => screen.queryAllByText(n).length > 0);

afterEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

type User = { click: (el: Element) => Promise<void> };
/** Choose in the header ⋯ menu's Show group (#1419). */
async function show(user: User, name: string) {
  await user.click(screen.getAllByRole("button", { name: "Playlists actions", hidden: true })[0]);
  await user.click(await screen.findByRole("menuitemradio", { name }));
}

describe("PlaylistManager owner filter (#1284, #1419)", () => {
  it("filters by All, Mine and another profile from the ⋯ menu, and tags the owner", async () => {
    household.mockReturnValue({ data: { users, current: { id: "me" }, selected: true } });
    const { user } = renderWithProviders(<PlaylistManager />);
    expect(names()).toEqual(["Mine shared", "Mine private", "Sam's mix"]);
    expect(screen.getAllByTestId("playlist-owner-tag")[0].textContent).toBe("Sam");
    expect(screen.getAllByTestId("playlist-private-tag").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /Owner:/ })).toBeNull();

    await user.click(screen.getAllByRole("button", { name: "Playlists actions", hidden: true })[0]);
    const group = await screen.findByRole("group", { name: "Show" });
    expect(group.textContent).toContain("All");
    expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent?.trim())).toEqual([
      "List",
      "Grid",
      "All",
      "Mine",
      "Sam",
    ]);
    await user.click(screen.getByRole("menuitemradio", { name: "Mine" }));
    expect(names()).toEqual(["Mine shared", "Mine private"]);
    expect(screen.getByRole("button", { name: /Remove filter Owner: Mine/i })).toBeTruthy();

    await show(user, "Sam");
    expect(names()).toEqual(["Sam's mix"]);

    await show(user, "All");
    expect(names()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: /Owner:/ })).toBeNull();
  });

  it("clears the owner from its chip", async () => {
    household.mockReturnValue({ data: { users, current: { id: "me" } } });
    const { user } = renderWithProviders(<PlaylistManager />);
    await show(user, "Sam");
    await user.click(screen.getByRole("button", { name: /Remove filter Owner: Sam/i }));
    expect(names()).toHaveLength(3);
  });

  it("says so when a profile has no playlists", async () => {
    household.mockReturnValue({
      data: { users: [...users, { id: "kim", name: "Kim" }], current: { id: "me" } },
    });
    const { user } = renderWithProviders(<PlaylistManager />);
    await show(user, "Kim");
    expect(screen.getByText("No playlists here yet")).toBeTruthy();
  });

  it("offers no filter and no tags to a single-profile household", async () => {
    household.mockReturnValue({ data: { users: users.slice(0, 1), current: { id: "me" } } });
    const { user } = renderWithProviders(<PlaylistManager />);
    await user.click(screen.getAllByRole("button", { name: "Playlists actions", hidden: true })[0]);
    await screen.findAllByRole("menuitemradio");
    expect(screen.queryByRole("group", { name: "Show" })).toBeNull();
    expect(screen.queryByTestId("playlist-owner-tag")).toBeNull();
    expect(screen.queryByTestId("playlist-private-tag")).toBeNull();
  });
});
