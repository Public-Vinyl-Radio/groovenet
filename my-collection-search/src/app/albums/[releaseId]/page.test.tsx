// @vitest-environment jsdom
import React from "react";
import { CommandPaletteProvider } from "@/providers/CommandPaletteProvider";
import { PaletteScopeControls } from "@/test/PaletteScopeControls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders, setViewportWidth } from "@/test/renderWithProviders";
import { queryKeys } from "@/lib/queryKeys";

// Only the record-care wiring is under test; everything else is stubbed.
const routerPush = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useParams: () => ({ releaseId: "rel" }),
  useSearchParams: () => new URLSearchParams("friend_id=7"),
  useRouter: () => ({ push: routerPush }),
}));
const pageState = vi.hoisted(() => ({
  albumHydrated: true,
  tracksHydrated: true,
  error: null as Error | null,
}));
const updateAlbum = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useAlbumsQuery", () => ({
  useAlbumDetailQuery: () => ({ error: pageState.error }),
  useUpdateAlbumMutation: () => ({ mutate: updateAlbum, mutateAsync: vi.fn() }),
}));
const openForTracks = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/useAddToPlaylistDialog", () => ({
  useAddToPlaylistDialog: () => ({
    openForTracks,
    playlistDialog: <div data-testid="playlist-dialog" />,
    nameDialog: null,
  }),
}));
const spins = vi.hoisted(() => ({
  current: { data: undefined, spins: [] } as { data: unknown; spins: unknown[] },
}));
vi.mock("@/hooks/useAlbumSpins", () => ({
  ALBUM_SPINS_PAGE: 8,
  useAlbumSpins: () => spins.current,
}));
const yourCopy = vi.hoisted(() => ({ current: { data: undefined } as { data: unknown } }));
vi.mock("@/hooks/useAlbumYourCopyQuery", () => ({ useAlbumYourCopyQuery: () => yourCopy.current }));
vi.mock("@/components/album-detail/YourCopy", () => ({ default: () => null }));
vi.mock("@/components/TrackActionsMenu", () => ({
  default: (props: { track: { title: string } }) => (
    <button aria-label={`Actions for ${props.track.title}`}>menu</button>
  ),
}));
const album = vi.hoisted(() => ({
  current: {
    release_id: "rel",
    friend_id: 7,
    title: "Blue Lines",
    artist: "Massive Attack",
    track_count: 0,
  } as Record<string, unknown>,
}));
vi.mock("@/hooks/useAlbum", () => ({
  useAlbum: () => album.current,
  useAlbumHydrated: () => pageState.albumHydrated,
}));
const albumTracks = vi.hoisted(() => ({ current: [] as unknown[] }));
vi.mock("@/hooks/useTrack", () => ({
  useTracksByRelease: () => albumTracks.current,
  useTracksByReleaseHydrated: () => pageState.tracksHydrated,
}));
const appendToQueue = vi.hoisted(() => vi.fn());
const replacePlaylist = vi.hoisted(() => vi.fn());
vi.mock("@/providers/PlaybackTargetProvider", () => ({
  usePlaybackPlayer: () => ({ replacePlaylist, appendToQueue }),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: toast } }));
const queueDownloads = vi.hoisted(() => vi.fn());
const enrichQueue = vi.hoisted(() => vi.fn());
vi.mock("@/stores/enrichmentStore", () => ({
  useEnrichmentStore: (select: (state: { setQueue: typeof enrichQueue }) => unknown) =>
    select({ setQueue: enrichQueue }),
}));
const fetchRawRelease = vi.hoisted(() => vi.fn(() => new Promise(() => {})));
vi.mock("@/services/internalApi/albums", () => ({
  fetchAlbumDiscogsRawRelease: fetchRawRelease,
  queueAlbumDownloads: queueDownloads,
}));
vi.mock("@/components/spins/AlbumSpinPanel", () => ({ default: () => null }));
vi.mock("@/components/records/AlbumRecordCarePanel", () => ({
  default: (props: { releaseId: string; friendId: number }) => (
    <section aria-label="Copies & care">
      {props.releaseId}:{props.friendId}
    </section>
  ),
}));
vi.mock("@/components/records/RecordActionDialog", () => ({
  default: (props: { open: boolean; releaseId: string; onOpenChange: (open: boolean) => void }) =>
    props.open ? (
      <div role="dialog" aria-label="Log care">
        <button onClick={() => props.onOpenChange(false)}>Close care</button>
      </div>
    ) : null,
}));

vi.mock("@/components/AlbumArtworkDialog", () => ({
  default: (props: { open: boolean; releaseId: string; onOpenChange: (open: boolean) => void }) =>
    props.open ? (
      <div role="dialog" aria-label="Cover art">
        <button onClick={() => props.onOpenChange(false)}>Close art</button>
      </div>
    ) : null,
}));

vi.mock("@/components/DeleteAlbumDialog", () => ({
  default: (props: {
    open: boolean;
    releaseId: string;
    onClose: () => void;
    onDeleted: () => void;
    notify: (opts: { title: string; type: string }) => void;
  }) =>
    props.open ? (
      <div role="dialog" aria-label="Delete album">
        <button onClick={() => props.onClose()}>Close delete</button>
        <button
          onClick={() => {
            props.notify({ title: "Album deleted.", type: "success" });
            props.onDeleted();
          }}
        >
          Confirm delete
        </button>
      </div>
    ) : null,
}));

import AlbumDetailPage from "./page";

afterEach(() => vi.clearAllMocks());

describe("album page record care", () => {
  it("shows the copies panel and logs care from the album menu", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);

    expect((await screen.findByRole("region", { name: "Copies & care" })).textContent).toBe(
      "rel:7",
    );

    await user.click(screen.getAllByRole("button", { name: "Album actions", hidden: true })[0]);
    await user.click(await screen.findByRole("button", { name: /Log care/i }));
    expect(await screen.findByRole("dialog", { name: "Log care" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Close care" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Log care" })).toBeNull());
  });
});

describe("album page genre badges", () => {
  const base = {
    release_id: "rel",
    friend_id: 7,
    title: "Blue Lines",
    artist: "Massive Attack",
    track_count: 0,
  };
  const taxonomy = [
    {
      id: "e",
      name: "Electronic",
      slug: "electronic",
      parent_id: null,
      source: "discogs",
      track_count: 0,
      album_count: 0,
      aliases: ["trip-hop"],
      children: [],
    },
  ];

  afterEach(() => {
    album.current = base;
  });

  it("links Discogs genres and styles the taxonomy knows to album search", async () => {
    album.current = { ...base, genres: ["Electronic"], styles: ["Trip Hop", "Trip-Hop"] };
    const { queryClient } = renderWithProviders(<AlbumDetailPage />);
    queryClient.setQueryData(queryKeys.genreTree(), taxonomy);

    const link = await screen.findByRole("link", {
      name: "Open Electronic",
      hidden: true,
    });
    expect(link.getAttribute("href")).toBe("/genres/electronic");
    expect(
      (await screen.findByRole("link", { name: "Open Trip-Hop", hidden: true })).getAttribute(
        "href",
      ),
    ).toBe("/genres/electronic");
    expect(screen.getByText("Trip Hop").closest("a")).toBeNull();
  });

  it("shows styles alone when the album has no Discogs genres", async () => {
    album.current = { ...base, genres: [], styles: ["Dub"] };
    renderWithProviders(<AlbumDetailPage />);

    expect(await screen.findByText("Dub")).toBeTruthy();
  });
});

describe("album page cover art (#494)", () => {
  it("opens the artwork dialog from the album menu and from the cover itself", async () => {
    album.current = {
      release_id: "rel",
      friend_id: 7,
      title: "Blue Lines",
      artist: "Massive Attack",
      track_count: 0,
      album_thumbnail: "https://i.discogs.com/a.jpg",
      audio_file_album_art_url: "/uploads/album-covers/apple.jpg",
    };
    const { user } = renderWithProviders(<AlbumDetailPage />);

    const cover = await screen.findByRole("button", { name: "Change cover art" });
    expect((cover.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe(
      "/uploads/album-covers/apple.jpg",
    );

    await user.click(screen.getAllByRole("button", { name: "Album actions", hidden: true })[0]);
    await user.click(await screen.findByRole("button", { name: /Cover art/i }));
    expect(await screen.findByRole("dialog", { name: "Cover art" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close art" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Cover art" })).toBeNull());

    await user.click(cover);
    expect(await screen.findByRole("dialog", { name: "Cover art" })).toBeTruthy();
  });
});

describe("album page delete (#511)", () => {
  it("opens the delete dialog from the album menu and can be dismissed without deleting", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);

    await user.click(screen.getAllByRole("button", { name: "Album actions", hidden: true })[0]);
    await user.click(await screen.findByRole("button", { name: /Delete album/i }));
    expect(await screen.findByRole("dialog", { name: "Delete album" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Close delete" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete album" })).toBeNull());
    expect(routerPush).not.toHaveBeenCalled();
  });

  it("navigates to the albums list once the album is deleted", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);

    await user.click(screen.getAllByRole("button", { name: "Album actions", hidden: true })[0]);
    await user.click(await screen.findByRole("button", { name: /Delete album/i }));
    await user.click(await screen.findByRole("button", { name: "Confirm delete" }));

    expect(routerPush).toHaveBeenCalledWith("/albums");
  });
});

describe("album page layout (#727)", () => {
  const base = {
    release_id: "rel",
    friend_id: 7,
    title: "Blue Lines",
    artist: "Massive Attack",
    track_count: 2,
  };
  const tracks = [
    {
      track_id: "a1",
      friend_id: 7,
      title: "Safe",
      artist: "Massive Attack",
      position: "A1",
      duration: "3:00",
      local_audio_url: "/a.mp3",
    },
    {
      track_id: "b1",
      friend_id: 7,
      title: "Daydreaming",
      artist: "Massive Attack",
      position: "B1",
      duration: "4:00",
      local_audio_url: "/b.mp3",
    },
  ];

  beforeEach(() => {
    album.current = base;
    albumTracks.current = tracks;
    spins.current = { data: {}, spins: [{ session: { played_at: "2026-06-05T19:43:00Z" } }] };
  });
  afterEach(() => {
    yourCopy.current = { data: undefined };
    albumTracks.current = [];
    spins.current = { data: undefined, spins: [] };
    setViewportWidth(1280);
  });

  it("shows the true spin total from Your copy rather than a page of eight", async () => {
    yourCopy.current = { data: { spin_count: 46 } };
    renderWithProviders(<AlbumDetailPage />);
    expect(await screen.findByText("46")).toBeTruthy();
    expect(screen.queryByText("1")).toBeNull();
  });

  it("shows a breadcrumb and an album card whose stats read the tracks and spins", async () => {
    renderWithProviders(<AlbumDetailPage />);
    expect(await screen.findByTestId("page-header-breadcrumbs")).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: "Blue Lines" })).toBeTruthy();
    expect(screen.getByTestId("page-header-phone-title").textContent).toBe("Album");
    expect(screen.queryByRole("heading", { level: 2, name: "Blue Lines" })).toBeNull();
    expect(screen.getByTestId("page-header-meta").textContent).toBe("2 tracks · 7:00");
    expect(screen.getByText("A 3:00 · B 4:00")).toBeTruthy();
  });

  describe("artist breadcrumb (#1446)", () => {
    const credit = (id: number, slug: string, name: string, extra = {}) => ({
      id,
      name,
      slug,
      is_placeholder: false,
      role: "primary",
      position: id,
      credited_as: name,
      joiner: "&",
      ...extra,
    });
    const crumb = async () => {
      const trail = await screen.findByTestId("page-header-breadcrumbs");
      return within(trail).queryByText(String(album.current.artist));
    };

    it("links a single credited artist to their artist page", async () => {
      album.current = {
        ...base,
        artist: "Orlando Julius",
        artists: [credit(0, "orlando-julius", "Orlando Julius")],
      };
      renderWithProviders(<AlbumDetailPage />);
      expect((await crumb())!.closest("a")!.getAttribute("href")).toBe("/artists/orlando-julius");
    });

    it("keeps several credits as plain text, not a search", async () => {
      album.current = {
        ...base,
        artist: "Hugh Masekela & Herb Alpert",
        artists: [
          credit(0, "hugh-masekela", "Hugh Masekela"),
          credit(1, "herb-alpert", "Herb Alpert"),
        ],
      };
      renderWithProviders(<AlbumDetailPage />);
      expect((await crumb())!.closest("a")).toBeNull();
    });

    it("keeps a placeholder artist and an album without credits as plain text", async () => {
      album.current = {
        ...base,
        artist: "Various",
        artists: [credit(0, "various", "Various", { is_placeholder: true })],
      };
      const { unmount } = renderWithProviders(<AlbumDetailPage />);
      expect((await crumb())!.closest("a")).toBeNull();
      unmount();
      album.current = { ...base, artist: "Unknown Artist" };
      renderWithProviders(<AlbumDetailPage />);
      expect((await crumb())!.closest("a")).toBeNull();
    });
  });

  it("plays the album, a side and a track", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);
    await user.click(await screen.findByRole("button", { name: /Play album/ }));
    expect(replacePlaylist).toHaveBeenLastCalledWith(tracks, { autoplay: true, startIndex: 0 });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Playing Blue Lines" }));

    await user.click(screen.getByRole("button", { name: "Play side B" }));
    expect(replacePlaylist).toHaveBeenLastCalledWith([tracks[1]], {
      autoplay: true,
      startIndex: 0,
    });
    await user.click(screen.getByRole("button", { name: "Play Safe" }));
    expect(replacePlaylist).toHaveBeenLastCalledWith([tracks[0]], {
      autoplay: true,
      startIndex: 0,
    });
  });

  it("adds the whole album to a playlist; the card has no Log spin button (#1446)", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);
    await user.click(await screen.findByRole("button", { name: /Add to playlist/ }));
    expect(openForTracks).toHaveBeenCalledWith(tracks, "Blue Lines");
    expect(screen.getByTestId("playlist-dialog")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Log spin/ })).toBeNull();
  });

  it("saves a rating", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getAllByRole("radio", { hidden: true })[3]);
    expect(updateAlbum).toHaveBeenCalledWith({ release_id: "rel", friend_id: 7, album_rating: 4 });
  });

  it("queues missing downloads and reports the result", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);
    queueDownloads
      .mockResolvedValueOnce({ tracksQueued: 2 })
      .mockResolvedValueOnce({ tracksQueued: 0 })
      .mockRejectedValueOnce(new Error("nope"));
    for (const title of ["Downloads Queued", "No Downloads Needed", "Download Failed"]) {
      await user.click(
        (await screen.findAllByRole("button", { name: "Album actions", hidden: true }))[0],
      );
      await user.click(await screen.findByRole("button", { name: /Download missing/i }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title })));
    }
  });

  it("sends the tracks to enrichment", async () => {
    const { user } = renderWithProviders(<AlbumDetailPage />);
    await user.click(
      (await screen.findAllByRole("button", { name: "Album actions", hidden: true }))[0],
    );
    await user.click(await screen.findByRole("button", { name: /Enrich album/i }));
    await waitFor(() =>
      expect(enrichQueue).toHaveBeenCalledWith([
        { trackId: "a1", friendId: 7, releaseId: expect.any(String) },
        { trackId: "b1", friendId: 7, releaseId: expect.any(String) },
      ]),
    );
    expect(routerPush).toHaveBeenCalledWith("/enrich");
  });

  it("hides Play and queue for an album with no tracks", async () => {
    albumTracks.current = [];
    const { user } = renderWithProviders(<AlbumDetailPage />);
    expect(await screen.findByRole("region", { name: "Copies & care" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Play album/ })).toBeNull();
    expect(screen.getByText("No tracks found for this album.")).toBeTruthy();
    expect(replacePlaylist).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole("button", { name: "Album actions", hidden: true })[0]);
    expect(screen.queryByRole("button", { name: /Enrich album/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add to queue/i })).toBeNull();
  });

  it("puts a back link and the overflow menu in a phone top bar", async () => {
    setViewportWidth(390);
    renderWithProviders(<AlbumDetailPage />);
    expect(
      (await screen.findByRole("link", { name: "Back to Albums", hidden: true })).getAttribute(
        "href",
      ),
    ).toBe("/albums");
    expect(
      screen.getAllByRole("button", { name: "Album actions", hidden: true }).length,
    ).toBeGreaterThan(0);
    expect(screen.getByTestId("album-track-list")).toBeTruthy();
  });
});

it("shows and closes the raw Discogs file in the shared data viewer", async () => {
  const { user } = renderWithProviders(<AlbumDetailPage />);
  await user.click(screen.getAllByRole("button", { name: "Album actions", hidden: true })[0]);
  await user.click(await screen.findByRole("button", { name: /View raw Discogs file/i }));
  await waitFor(() => expect(fetchRawRelease).toHaveBeenCalled());
  expect(await screen.findByRole("dialog", { name: "Discogs Raw Release File" })).toBeTruthy();
  await user.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

describe("raw Discogs file viewer", () => {
  async function openViewer() {
    const view = renderWithProviders(<AlbumDetailPage />);
    await view.user.click(
      screen.getAllByRole("button", { name: "Album actions", hidden: true })[0],
    );
    await view.user.click(await screen.findByRole("button", { name: /View raw Discogs file/i }));
    return {
      ...view,
      dialog: await screen.findByRole("dialog", { name: "Discogs Raw Release File" }),
    };
  }

  it("shows the file path and formatted release JSON", async () => {
    fetchRawRelease.mockResolvedValueOnce({
      file_path: "collection/rel.json",
      data: { title: "Blue Lines" },
    });
    const { dialog } = await openViewer();
    expect(await within(dialog).findByText("collection/rel.json")).toBeTruthy();
    expect(within(dialog).getByText(/"title": "Blue Lines"/)).toBeTruthy();
  });

  it("shows the empty state when there is no raw file", async () => {
    fetchRawRelease.mockResolvedValueOnce(null);
    const { dialog } = await openViewer();
    expect(await within(dialog).findByText("No Discogs raw file available.")).toBeTruthy();
  });

  it.each([
    [new Error("Raw file unavailable"), "Raw file unavailable"],
    ["Unreadable response", "No Discogs raw file found"],
  ])("reports raw-file errors without breaking the dialog: %s", async (error, message) => {
    fetchRawRelease.mockRejectedValueOnce(error);
    const { dialog } = await openViewer();
    expect(await within(dialog).findByText(message)).toBeTruthy();
  });
});

it("reuses album menu play and queue handlers from the scope", async () => {
  albumTracks.current = [
    { track_id: "a", friend_id: 7, title: "A", position: "A1", local_audio_url: "a.m4a" },
  ];
  const { user } = renderWithProviders(
    <CommandPaletteProvider>
      <AlbumDetailPage />
      <PaletteScopeControls />
    </CommandPaletteProvider>,
  );
  await user.click(screen.getByText("Palette: Play album"));
  expect(replacePlaylist).toHaveBeenCalledWith(albumTracks.current, {
    autoplay: true,
    startIndex: 0,
  });
  await user.click(screen.getByText("Palette: Queue album"));
  expect(appendToQueue).toHaveBeenCalledWith(albumTracks.current);
});

it.each(["album loading", "tracks loading", "error"])(
  "offers no album actions during %s",
  (state) => {
    pageState.albumHydrated = state !== "album loading";
    pageState.tracksHydrated = state !== "tracks loading";
    pageState.error = state === "error" ? new Error("Unavailable") : null;
    try {
      renderWithProviders(
        <CommandPaletteProvider>
          <AlbumDetailPage />
          <PaletteScopeControls />
        </CommandPaletteProvider>,
      );
      expect(screen.queryByText("Palette: Play album")).toBeNull();
      expect(screen.queryByText("Palette: Queue album")).toBeNull();
    } finally {
      pageState.albumHydrated = true;
      pageState.tracksHydrated = true;
      pageState.error = null;
    }
  },
);
