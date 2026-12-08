// @vitest-environment jsdom
import React from "react";
import { CommandPaletteProvider } from "@/providers/CommandPaletteProvider";
import { PaletteScopeControls } from "@/test/PaletteScopeControls";
import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders, setViewportWidth } from "@/test/renderWithProviders";
import type { Playlist, Track } from "@/types/track";

const tracks = [{ track_id: "t1", friend_id: 1, title: "A", artist: "B" }] as Track[];

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  fetchPlaylists: vi.fn(),
  deletePlaylist: vi.fn(),
  appendToQueue: vi.fn(),
  replacePlaylist: vi.fn(),
  fetchTracksByIds: vi.fn(),
  exportPlaylistToPDF: vi.fn().mockResolvedValue(undefined),
  toast: vi.fn(),
  createSet: vi.fn(),
}));

const playlists = [
  {
    id: 5,
    name: "Late Night",
    tracks: [{}, {}],
    total_duration_seconds: 3900,
    created_at: "2026-01-01T00:00:00Z",
  },
] as unknown as Playlist[];

const providerState = vi.hoisted(() => ({
  playlists: null as unknown[] | null,
  loading: false,
  loadingId: null as number | null,
}));

const urlState = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(urlState.search),
}));
vi.mock("@/providers/PlaylistsProvider", () => ({
  usePlaylists: () => ({
    playlists: providerState.playlists ?? playlists,
    playlistsLoading: providerState.loading,
    loadingPlaylists: providerState.loadingId == null ? null : { id: providerState.loadingId },
    fetchPlaylists: mocks.fetchPlaylists,
  }),
}));
vi.mock("@/providers/PlaybackTargetProvider", () => ({
  usePlaybackPlayer: () => ({
    replacePlaylist: mocks.replacePlaylist,
    appendToQueue: mocks.appendToQueue,
  }),
}));
vi.mock("@/hooks/useFriendsQuery", () => ({ useFriendsQuery: () => ({ friends: [] }) }));
vi.mock("@/hooks/useDeletePlaylistMutation", () => ({
  useDeletePlaylistMutation: () => ({ mutateAsync: mocks.deletePlaylist, isPending: false }),
}));
vi.mock("@/services/internalApi/tracks", () => ({ fetchTracksByIds: mocks.fetchTracksByIds }));
vi.mock("@/services/internalApi/playlists", () => ({
  createSetForPlaylist: mocks.createSet,
  importPlaylist: vi.fn(),
}));
vi.mock("@/lib/exportPlaylistPdf", () => ({ exportPlaylistToPDF: mocks.exportPlaylistToPDF }));
vi.mock("@/components/ui/toaster", () => ({
  Toaster: () => null,
  toaster: { create: mocks.toast },
}));
vi.mock("@/components/FriendSelectDialog", () => ({ default: () => null }));

import PlaylistManager from "./PlaylistManager";

afterEach(() => {
  vi.clearAllMocks();
  mocks.createSet.mockReset();
  providerState.playlists = null;
  providerState.loading = false;
  providerState.loadingId = null;
  urlState.search = "";
  localStorage.clear();
});

/** The header ⋯ menu (#1419); desktop and phone render the same entries. */
async function openHeaderMenu(user: { click: (el: Element) => Promise<void> }) {
  await user.click(screen.getAllByRole("button", { name: "Playlists actions", hidden: true })[0]);
}

async function openRowModal() {
  const rendered = renderWithProviders(<PlaylistManager />);
  await rendered.user.click(
    screen.getAllByRole("button", { name: "Playlist actions", hidden: true })[0],
  );
  await screen.findByRole("button", { name: "Play now" });
  return rendered;
}

describe("PlaylistManager row actions (#751)", () => {
  it("summarises the playlist in the modal strip", async () => {
    await openRowModal();
    expect(screen.getAllByText(/2 tracks · 1h 5m/).length).toBeGreaterThan(0);
  });

  it("enqueues the playlist's tracks", async () => {
    mocks.fetchTracksByIds.mockResolvedValue(tracks);
    const { user } = await openRowModal();
    await user.click(screen.getByRole("button", { name: "Enqueue" }));
    await waitFor(() => expect(mocks.appendToQueue).toHaveBeenCalledWith(tracks));
  });

  it("exports a PDF named after the playlist", async () => {
    mocks.fetchTracksByIds.mockResolvedValue(tracks);
    const { user } = await openRowModal();
    await user.click(screen.getByRole("button", { name: "Export PDF" }));
    await waitFor(() =>
      expect(mocks.exportPlaylistToPDF).toHaveBeenCalledWith(
        expect.objectContaining({
          playlist: tracks,
          playlistName: "Late Night",
          totalPlaytimeFormatted: "1h 5m",
          filename: expect.stringMatching(/^late-night-\d{4}-\d{2}-\d{2}_.*\.pdf$/),
        }),
      ),
    );
  });

  it("asks to confirm, then deletes", async () => {
    mocks.deletePlaylist.mockResolvedValue(undefined);
    const { user } = await openRowModal();
    await user.click(screen.getByRole("button", { name: "Delete playlist" }));

    const dialog = await screen.findByRole("alertdialog");
    expect(mocks.deletePlaylist).not.toHaveBeenCalled();
    await user.click(
      screen.getAllByRole("button", { name: "Delete playlist" }).find((b) => dialog.contains(b))!,
    );

    await waitFor(() => expect(mocks.deletePlaylist).toHaveBeenCalledWith(5));
    expect(mocks.toast).toHaveBeenCalledWith({ title: "Playlist deleted.", type: "success" });
    expect(mocks.fetchPlaylists).toHaveBeenCalled();
  });

  it("keeps the prompt open and reports a failed delete", async () => {
    mocks.deletePlaylist.mockRejectedValue(new Error("nope"));
    const { user } = await openRowModal();
    await user.click(screen.getByRole("button", { name: "Delete playlist" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      screen.getAllByRole("button", { name: "Delete playlist" }).find((b) => dialog.contains(b))!,
    );

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Failed to delete playlist.",
        type: "error",
      }),
    );
    expect(screen.getByRole("alertdialog")).toBeTruthy();
    expect(mocks.fetchPlaylists).not.toHaveBeenCalled();
  });

  it("cancelling the prompt deletes nothing", async () => {
    const { user } = await openRowModal();
    await user.click(screen.getByRole("button", { name: "Delete playlist" }));
    await screen.findByRole("alertdialog");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(mocks.deletePlaylist).not.toHaveBeenCalled();
  });
});

describe("PlaylistManager header and toolbar (#765)", () => {
  it("shows the title and count in the shared header", () => {
    renderWithProviders(<PlaylistManager />);
    expect(screen.getByRole("heading", { level: 1, name: "Playlists" })).toBeTruthy();
    expect(screen.getByTestId("page-header-meta").textContent).toBe("1 playlist");
  });

  it("filters by a ?q= deep link, shows it as a chip, and clears it (#1419)", async () => {
    urlState.search = "q=zzz";
    const { user } = renderWithProviders(<PlaylistManager />);
    expect(screen.getByText('No playlists match "zzz"')).toBeTruthy();
    expect(screen.getByTestId("page-header-meta").textContent).toBe("0 playlists");
    await user.click(screen.getByRole("button", { name: /Remove filter Search: zzz/i }));
    expect(screen.getByTestId("page-header-meta").textContent).toBe("1 playlist");
    expect(screen.queryByRole("button", { name: /Search: zzz/i })).toBeNull();
  });

  it("clears the query with Clear all", async () => {
    urlState.search = "q=zzz";
    const { user } = renderWithProviders(<PlaylistManager />);
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.getByTestId("page-header-meta").textContent).toBe("1 playlist");
  });

  it("opens the file picker from the header ⋯ menu's Import (#1419)", async () => {
    const { user, container } = renderWithProviders(<PlaylistManager />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, "click");
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Import playlist…" }));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("remembers the Cards/List choice from the ⋯ menu's View group", async () => {
    localStorage.clear();
    const { user } = renderWithProviders(<PlaylistManager />);
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitemradio", { name: "List" }));
    expect(localStorage.getItem("playlistsViewMode")).toBe("list");
    await openHeaderMenu(user);
    expect(
      (await screen.findByRole("menuitemradio", { name: "List" })).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("shows single-column skeletons while loading in list view", () => {
    localStorage.setItem("playlistsViewMode", "list");
    providerState.loading = true;
    const { container } = renderWithProviders(<PlaylistManager />);
    expect(container.querySelectorAll(".chakra-skeleton").length).toBeGreaterThan(0);
  });

  it("omits the count while loading", () => {
    providerState.loading = true;
    renderWithProviders(<PlaylistManager />);
    expect(screen.queryByTestId("page-header-meta")).toBeNull();
  });

  it("offers Import JSON from the empty state", async () => {
    providerState.playlists = [];
    const { user, container } = renderWithProviders(<PlaylistManager />);
    const click = vi.spyOn(
      container.querySelector('input[type="file"]') as HTMLInputElement,
      "click",
    );
    await user.click(screen.getByRole("button", { name: "Import JSON" }));
    expect(click).toHaveBeenCalled();
  });

  it("renders the desktop table in list view", async () => {
    const { user } = renderWithProviders(<PlaylistManager />);
    expect(screen.queryByRole("table")).toBeNull();
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitemradio", { name: "List" }));
    expect(screen.getByRole("table", { name: "Playlists" })).toBeTruthy();
    expect(screen.queryByTestId("playlist-card")).toBeNull();
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitemradio", { name: "Grid" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByTestId("playlist-card")).toBeTruthy();
  });

  it("shows a saved LIST as compact rows on a phone", () => {
    localStorage.setItem("playlistsViewMode", "list");
    setViewportWidth(390);
    try {
      renderWithProviders(<PlaylistManager />);
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.queryByTestId("playlist-card")).toBeNull();
      const row = screen.getByTestId("playlist-phone-row");
      const link = within(row).getByRole("link", { name: "Late Night" });
      expect(link.getAttribute("href")).toBe("/playlists/5");
      expect(within(row).getByText(/2 tracks · 1h 5m/)).toBeTruthy();
      // The kebab is a sibling of the link, never inside it.
      expect(link.contains(within(row).getByRole("button", { name: "Playlist actions" }))).toBe(
        false,
      );
    } finally {
      setViewportWidth(1280);
      localStorage.clear();
    }
  });

  it("lets a phone switch between List and Grid from the header kebab", async () => {
    setViewportWidth(390);
    try {
      const { user } = renderWithProviders(<PlaylistManager />);
      expect(screen.getByTestId("playlist-card")).toBeTruthy();
      await openHeaderMenu(user);
      const list = await screen.findByRole("menuitemradio", { name: "List" });
      expect(list.getAttribute("aria-checked")).toBe("false");
      await user.click(list);
      expect(localStorage.getItem("playlistsViewMode")).toBe("list");
      expect(screen.getByTestId("playlist-phone-row")).toBeTruthy();

      await openHeaderMenu(user);
      expect(
        (await screen.findByRole("menuitemradio", { name: "List" })).getAttribute("aria-checked"),
      ).toBe("true");
      await user.click(screen.getByRole("menuitemradio", { name: "Grid" }));
      expect(screen.getByTestId("playlist-card")).toBeTruthy();
    } finally {
      setViewportWidth(1280);
      localStorage.clear();
    }
  });

  it("opens the file picker from the phone header kebab", async () => {
    setViewportWidth(390);
    try {
      const { user, container } = renderWithProviders(<PlaylistManager />);
      const click = vi.spyOn(
        container.querySelector('input[type="file"]') as HTMLInputElement,
        "click",
      );
      await openHeaderMenu(user);
      await user.click(await screen.findByRole("menuitem", { name: "Import playlist…" }));
      expect(click).toHaveBeenCalledTimes(1);
    } finally {
      setViewportWidth(1280);
    }
  });

  it("has only the search button and ⋯ in the header, and no inline search (#1419)", () => {
    renderWithProviders(
      <CommandPaletteProvider>
        <PlaylistManager />
      </CommandPaletteProvider>,
    );
    const actions = screen.getByTestId("page-header-desktop-actions");
    expect(within(actions).getAllByRole("button", { hidden: true })).toHaveLength(2);
    expect(within(actions).getByTestId("header-search-button").textContent).toContain(
      "Search playlists",
    );
    expect(
      within(actions).getByRole("button", { name: "Playlists actions", hidden: true }),
    ).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("opens a playlist from its table row and shares the card's actions", async () => {
    mocks.fetchTracksByIds.mockResolvedValue(tracks);
    const { user } = renderWithProviders(<PlaylistManager />);
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitemradio", { name: "List" }));
    await user.click(screen.getByTestId("playlist-table-row"));
    expect(mocks.push).toHaveBeenCalledWith("/playlists/5");
    await user.click(
      within(screen.getByTestId("playlist-table-row")).getAllByRole("button", {
        name: "Playlist actions",
        hidden: true,
      })[1],
    );
    await user.click(await screen.findByRole("menuitem", { name: /Enqueue/, hidden: true }));
    await waitFor(() => expect(mocks.appendToQueue).toHaveBeenCalledWith(tracks));
  });

  it("plays, and turns into a set, from the table row menu", async () => {
    mocks.fetchTracksByIds.mockResolvedValue(tracks);
    mocks.createSet.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no"));
    const { user } = renderWithProviders(<PlaylistManager />);
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitemradio", { name: "List" }));
    const kebab = () =>
      within(screen.getByTestId("playlist-table-row")).getAllByRole("button", {
        name: "Playlist actions",
        hidden: true,
      })[1];

    await user.click(kebab());
    await user.click(await screen.findByRole("menuitem", { name: /Play now/, hidden: true }));
    await waitFor(() =>
      expect(mocks.replacePlaylist).toHaveBeenCalledWith(tracks, { autoplay: true, startIndex: 0 }),
    );

    await user.click(kebab());
    await user.click(
      await screen.findByRole("menuitem", { name: /Turn into a set/, hidden: true }),
    );
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Created a set for 'Late Night'",
        type: "success",
      }),
    );
    expect(mocks.fetchPlaylists).toHaveBeenCalled();

    await user.click(kebab());
    await user.click(
      await screen.findByRole("menuitem", { name: /Turn into a set/, hidden: true }),
    );
    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({ title: "Could not create set", type: "error" }),
    );
  });

  it("marks the table row of the playlist with a pending action", async () => {
    providerState.loadingId = 5;
    const { user, container } = renderWithProviders(<PlaylistManager />);
    await openHeaderMenu(user);
    await user.click(await screen.findByRole("menuitemradio", { name: "List" }));
    expect(container.querySelector(".chakra-spinner")).toBeTruthy();
  });

  it("lays cards out top-aligned in cards view, one grid per month", () => {
    providerState.playlists = [
      { id: 1, name: "Old", tracks: [], created_at: "2026-01-05T12:00:00" },
      { id: 2, name: "New", tracks: [], created_at: "2026-08-10T12:00:00" },
    ];
    renderWithProviders(<PlaylistManager />);
    const grids = screen.getAllByTestId("month-grid");
    expect(grids).toHaveLength(2);
    grids.forEach((grid) => expect(getComputedStyle(grid).alignItems).toBe("start"));
  });
});

describe("PlaylistManager month grouping (#766)", () => {
  it("groups playlists under month dividers, newest first, with counts", () => {
    providerState.playlists = [
      { id: 1, name: "Old", tracks: [], created_at: "2026-01-05T12:00:00" },
      { id: 2, name: "New", tracks: [], created_at: "2026-08-10T12:00:00" },
      {
        id: 3,
        name: "Gig",
        tracks: [],
        created_at: "2026-08-02T12:00:00",
        set: { status: "performed", collaborators: [] },
      },
    ];
    renderWithProviders(<PlaylistManager />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent)).toEqual([
      "AUG 2026",
      "JAN 2026",
    ]);
    expect(screen.getAllByTestId("month-count").map((el) => el.textContent)).toEqual([
      "2 playlists · 1 set",
      "1 playlist",
    ]);
    expect(screen.getAllByTestId("playlist-day").map((el) => el.textContent)).toEqual([
      "MON 10",
      "SUN 2",
      "MON 5",
    ]);
    expect(screen.getAllByTestId("timeline-day")[0].textContent).toBe("10MON");
  });

  it("joins the rail across a month's rows and leaves undated playlists without a day", () => {
    providerState.playlists = [
      { id: 1, name: "A", tracks: [], created_at: "2026-08-10T12:00:00" },
      { id: 2, name: "B", tracks: [], created_at: "2026-08-05T12:00:00" },
      { id: 3, name: "C", tracks: [], created_at: "2026-08-01T12:00:00" },
      { id: 4, name: "Bad", tracks: [], created_at: "not a date" },
    ];
    renderWithProviders(<PlaylistManager />);
    const tops = screen.getAllByTestId("timeline-rail").map((el) => getComputedStyle(el).top);
    expect(tops).toEqual(["18px", "-12px", "-12px", "18px"]);
    const bottoms = screen.getAllByTestId("timeline-rail").map((el) => getComputedStyle(el).bottom);
    expect(bottoms).toEqual(["-12px", "-12px", "calc(100% - 18px)", "calc(100% - 18px)"]);
    expect(screen.getAllByRole("heading", { level: 2 }).map((el) => el.textContent)).toEqual([
      "AUG 2026",
      "UNDATED",
    ]);
    expect(screen.getAllByTestId("timeline-day")[3].textContent).toBe("");
    expect(screen.getAllByTestId("playlist-day")).toHaveLength(3);
  });
});

it("filters playlists through its registered scope", async () => {
  const { user } = renderWithProviders(
    <CommandPaletteProvider>
      <PlaylistManager />
      <PaletteScopeControls query="no match" />
    </CommandPaletteProvider>,
  );
  await user.click(screen.getByText("Run scoped search"));
  expect(screen.getByText('No playlists match "no match"')).toBeTruthy();
});
