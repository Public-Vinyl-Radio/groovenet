// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { Track } from "@/types/track";

const api = vi.hoisted(() => ({
  fetchAlbumMetadata: vi.fn(),
  fetchAppleMusicAISearch: vi.fn(),
  fetchYouTubeMusicSearch: vi.fn(),
  matchAppleMusicAlbum: vi.fn(),
  saveTracksBulk: vi.fn(),
  analyzeTrackAsync: vi.fn(),
  lookupDiscogsVideos: vi.fn(),
  extractDiscogsVideos: vi.fn(),
  toasterCreate: vi.fn(),
  fetchGenreTree: vi.fn(),
}));
vi.mock("@/services/aiService", () => ({
  fetchAlbumMetadata: api.fetchAlbumMetadata,
  fetchAppleMusicAISearch: api.fetchAppleMusicAISearch,
  fetchYouTubeMusicSearch: api.fetchYouTubeMusicSearch,
  matchAppleMusicAlbum: api.matchAppleMusicAlbum,
}));
vi.mock("@/services/internalApi/tracks", () => ({
  saveTracksBulk: api.saveTracksBulk,
  analyzeTrackAsync: api.analyzeTrackAsync,
}));
vi.mock("@/services/internalApi/discogs", () => ({
  lookupDiscogsVideos: api.lookupDiscogsVideos,
  extractDiscogsVideos: api.extractDiscogsVideos,
}));
vi.mock("@/services/internalApi/genres", () => ({ fetchGenreTree: api.fetchGenreTree }));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: api.toasterCreate } }));
vi.mock("@/components/GenrePicker", () => ({
  default: ({
    value,
    onChange,
  }: {
    value: { id: string; name: string }[];
    onChange: (genres: unknown[]) => void;
  }) => (
    <button
      onClick={() =>
        onChange([
          ...value,
          { id: "cumbia", name: "Cumbia", slug: "cumbia", parent_id: null, parent_name: null },
        ])
      }
    >
      {`Genres: ${value.map((g) => g.name).join(", ")}`}
    </button>
  ),
}));

import EnrichmentAlbumView from "../EnrichmentAlbumView";
import { useTrackStore } from "@/stores/trackStore";

const DUB = { id: "dub", name: "Dub", slug: "dub", parent_id: null, parent_name: null };
const track = (id: string, title: string, extra: Partial<Track> = {}) =>
  ({
    track_id: id,
    friend_id: 1,
    title,
    artist: "Artist",
    album: "Album",
    year: "1979",
    position: id.toUpperCase(),
    release_id: "100",
    track_genres: [],
    descriptors: [],
    notes: "",
    duration_seconds: 200,
    ...extra,
  }) as Track;
const TRACKS = [track("a1", "First"), track("a2", "Second"), track("b1", "Third")];
const ALL = { llm: true, appleMusic: true, youtube: true, fetchAudio: false };
const usage = { model_calls: 1, input_tokens: 0, output_tokens: 0, web_search_calls: 1 };
const appleTrack = (id: string, title: string) => ({
  id,
  title,
  url: `https://am/${id}`,
  duration: 200_000,
});

function setupApis() {
  api.fetchGenreTree.mockResolvedValue([]);
  api.fetchAlbumMetadata.mockResolvedValue({
    tracks: {
      a1: { genres: [DUB], descriptors: ["heavy"], notes: "Deep dub.", status: "ok" },
      a2: { genres: [], descriptors: [], notes: "", status: "low_confidence" },
      b1: { genres: [], descriptors: [], notes: "Short outro.", status: "ok" },
    },
    usage,
  });
  api.matchAppleMusicAlbum.mockResolvedValue({
    album: { id: "1", title: "Album", artist: "Artist" },
    matches: [
      { track_id: "a1", result: appleTrack("s1", "First"), confidence: "high" },
      { track_id: "a2", result: appleTrack("s2", "Second"), confidence: "high" },
      { track_id: "b1", result: null, confidence: "none" },
    ],
    tracks: [appleTrack("s1", "First"), appleTrack("s2", "Second")],
  });
  api.fetchAppleMusicAISearch.mockResolvedValue({ results: [appleTrack("s9", "Third")] });
  api.lookupDiscogsVideos.mockResolvedValue({ release: {} });
  api.extractDiscogsVideos.mockReturnValue([
    { uri: "https://yt/1", title: "Artist - First", duration: 200 },
    { uri: "https://yt/2", title: "Artist - Second", duration: 200 },
    { uri: "https://yt/3", title: "Artist - Third", duration: 200 },
  ]);
  api.fetchYouTubeMusicSearch.mockResolvedValue({ results: [] });
  api.analyzeTrackAsync.mockResolvedValue({});
}

function renderView(
  onDone = vi.fn(),
  props: Partial<React.ComponentProps<typeof EnrichmentAlbumView>> = {},
) {
  const utils = renderWithProviders(
    <EnrichmentAlbumView
      tracks={TRACKS}
      enrichmentTypes={ALL}
      aiPrompt="PRE"
      aiPromptReady
      onDone={onDone}
      {...props}
    />,
  );
  return { ...utils, onDone };
}

const row = (id: string) => screen.getByTestId(`album-row-${id}`);

type User = ReturnType<typeof renderView>["user"];
/** Opens a picker and returns its search box once the popover has taken focus. */
const openSearch = async (user: User, trigger: HTMLElement, label: string) => {
  await user.click(trigger);
  const input = await screen.findByLabelText(`Search ${label}`);
  await waitFor(() =>
    expect(screen.getByRole("listbox").contains(document.activeElement)).toBe(true),
  );
  await user.click(input);
  return input;
};

/** A settled row is one line until its Review button opens it. */
const review = async (user: User, id: string) =>
  user.click(await within(row(id)).findByRole("button", { name: /^Review / }));

beforeEach(() => {
  vi.clearAllMocks();
  setupApis();
});

describe("EnrichmentAlbumView (#1390)", () => {
  it("fills every row from one AI call and the album's matches", async () => {
    const { user } = renderView();
    await waitFor(() => expect(api.fetchAlbumMetadata).toHaveBeenCalledTimes(1));
    expect(api.fetchAlbumMetadata).toHaveBeenCalledWith({
      friend_id: 1,
      track_ids: ["a1", "a2", "b1"],
      prompt: "PRE",
    });
    // A confident row collapses; reviewing it shows what the AI filled in.
    await review(user, "a1");
    expect(await within(row("a1")).findByDisplayValue("Deep dub.")).toBeTruthy();
    // Only the unmatched track falls back to a per-track Apple search.
    await waitFor(() => expect(api.fetchAppleMusicAISearch).toHaveBeenCalledTimes(1));
    expect(api.fetchAppleMusicAISearch).toHaveBeenCalledWith({
      title: "Third",
      artist: "Artist",
      album: "Album",
    });
    // Every Discogs video matched, so YouTube is never searched.
    expect(api.fetchYouTubeMusicSearch).not.toHaveBeenCalled();
    expect(await within(row("a2")).findByText("Unsure")).toBeTruthy();
    expect(within(row("a1")).queryAllByText("Check")).toHaveLength(0);
    expect(await screen.findByText("2 to check")).toBeTruthy();
  });

  it("saves every included track in one request", async () => {
    api.saveTracksBulk.mockImplementation(async (bodies: { track_id: string }[]) => ({
      results: bodies.map((body) => ({
        track_id: body.track_id,
        friend_id: 1,
        status: 200,
        track: { ...body, title: "t", artist: "a" },
      })),
      saved: bodies.length,
      failed: 0,
    }));
    const { user, onDone } = renderView(vi.fn(), {
      enrichmentTypes: { ...ALL, fetchAudio: true },
    });
    await within(row("a1")).findByRole("button", { name: "Review First" });
    await waitFor(() => expect(within(row("b1")).getByLabelText("Apple Music")).toBeTruthy());
    await user.click(within(row("a2")).getByRole("checkbox", { name: "Include Second" }));
    await user.click(screen.getByRole("button", { name: "Save all" }));

    expect(api.saveTracksBulk).toHaveBeenCalledTimes(1);
    const bodies = api.saveTracksBulk.mock.calls[0][0];
    expect(bodies.map((b: { track_id: string }) => b.track_id)).toEqual(["a1", "b1"]);
    expect(bodies[0]).toMatchObject({
      genres: ["dub"],
      genre_source: "enrichment",
      descriptors: ["heavy"],
      notes: "Deep dub.",
      apple_music_url: "https://am/s1",
      youtube_url: "https://yt/1",
    });
    expect(bodies[1]).toMatchObject({
      apple_music_url: "https://am/s9",
      youtube_url: "https://yt/3",
    });
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(onDone.mock.calls[0][0]).toEqual({
      "a1:1": { saved: true },
      "a2:1": { skipped: true },
      "b1:1": { saved: true },
    });
    expect(api.analyzeTrackAsync).toHaveBeenCalledTimes(2);
    expect(useTrackStore.getState().getTrack("a1", 1)?.notes).toBe("Deep dub.");
  });

  it("lets the owner pick a link, clearing the flag", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    const select = await within(row("b1")).findByLabelText("Apple Music");
    expect(within(row("b1")).getAllByText("Check").length).toBeGreaterThan(0);
    await user.click(select);
    await user.click(screen.getByRole("option", { name: /Second/ }));
    expect(within(row("b1")).queryAllByText("Check")).toHaveLength(0);
    expect(await screen.findByText("Nothing to check")).toBeTruthy();
  });

  it("collapses a confident row to one line, and Review opens it for good", async () => {
    api.extractDiscogsVideos.mockReturnValue([
      {
        uri: "https://www.youtube.com/watch?v=abcdefghijk",
        title: "Artist - First",
        duration: 200,
      },
      { uri: "https://yt/2", title: "Artist - Second", duration: 200 },
      { uri: "https://yt/3", title: "Artist - Third", duration: 200 },
    ]);
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    const review1 = await within(row("a1")).findByRole("button", { name: "Review First" });
    // The one line keeps the cover chips and a Ready tag; the pickers are hidden.
    expect(within(row("a1")).getByRole("img", { name: "YouTube: Artist - First" })).toBeTruthy();
    expect(within(row("a1")).getByText("Ready")).toBeTruthy();
    expect(within(row("a1")).queryByLabelText("Apple Music")).toBeNull();
    await user.click(await within(row("a1")).findByRole("button", { name: "Review First" }));
    expect(review1.isConnected).toBe(false);
    const apple = within(row("a1")).getByLabelText("Apple Music");
    await user.click(apple);
    await user.click(await screen.findByRole("option", { name: "Don't change" }));
    // Nothing is left to check, yet the row stays open under the owner's hands.
    expect(within(row("a1")).getByLabelText("Apple Music").textContent).toContain("Don't change");
    expect(within(row("a1")).queryByRole("button", { name: "Review First" })).toBeNull();
  });

  it("skips a collapsed track with its checkbox, and shows it again when included", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await within(row("a1")).findByRole("button", { name: "Review First" });
    const include = () =>
      within(row("a1")).getByRole("checkbox", { name: "Include First" }) as HTMLInputElement;
    await user.click(include());
    expect(include().checked).toBe(false);
    await user.click(include());
    // Touched, so the row stays open.
    expect(include().checked).toBe(true);
    expect(await within(row("a1")).findByLabelText("Apple Music")).toBeTruthy();
  });

  it("summarises only the sources being enriched, and a track with no position", async () => {
    const tracks = [track("a1", "First", { position: "" }), track("a2", "Second")];
    renderView(vi.fn(), {
      tracks,
      enrichmentTypes: { llm: false, appleMusic: false, youtube: true, fetchAudio: false },
    });
    await within(row("a1")).findByRole("button", { name: "Review First" });
    expect(within(row("a1")).queryByText("A1")).toBeNull();
    expect(within(row("a1")).queryByRole("img", { name: /^Apple Music/ })).toBeNull();
  });

  it("can hide every settled row and show them again", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await within(row("a1")).findByRole("button", { name: "Review First" });
    await user.click(await screen.findByRole("button", { name: "Only show 1 to check" }));
    expect(screen.queryByTestId("album-row-a1")).toBeNull();
    expect(screen.queryByTestId("album-row-a2")).toBeNull();
    expect(screen.getByTestId("album-row-b1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show all tracks" }));
    expect(screen.getByTestId("album-row-a1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Only show 1 to check" })).toBeTruthy();
  });

  it("keeps failed tracks on screen and reports them", async () => {
    api.saveTracksBulk.mockResolvedValue({
      results: [
        { track_id: "a1", friend_id: 1, status: 200, track: TRACKS[0] },
        { track_id: "a2", friend_id: 1, status: 400, error: "Unknown genre: X" },
        { track_id: "b1", friend_id: 1, status: 500 },
      ],
      saved: 1,
      failed: 2,
    });
    const { user, onDone } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await within(row("b1")).findByLabelText("Apple Music");
    await user.click(screen.getByRole("button", { name: "Save all" }));
    expect(await screen.findByText("Unknown genre: X")).toBeTruthy();
    expect(screen.getByText("Failed to save")).toBeTruthy();
    // A failed row opens even though it was confident, so the owner can see why.
    expect(within(row("a2")).getByLabelText("Apple Music")).toBeTruthy();
    expect(api.toasterCreate).toHaveBeenCalledWith(
      expect.objectContaining({ title: "2 tracks not saved", type: "error" }),
    );
    expect(onDone).not.toHaveBeenCalled();
    // The saved row is unticked so a retry doesn't write it twice.
    expect(
      (within(row("a1")).getByRole("checkbox", { name: "Include First" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  it("reports a failed request", async () => {
    api.saveTracksBulk.mockRejectedValue(new Error("offline"));
    const { user, onDone } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await within(row("b1")).findByLabelText("Apple Music");
    await user.click(screen.getByRole("button", { name: "Save all" }));
    await waitFor(() =>
      expect(api.toasterCreate).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Failed to save album", description: "offline" }),
      ),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it("never looks up links the tracks already have, and saves nothing unchanged", async () => {
    const linked = TRACKS.map((t) => ({
      ...t,
      apple_music_url: "https://am/x",
      youtube_url: "https://yt/x",
    }));
    const { user, onDone } = renderView(vi.fn(), {
      tracks: linked,
      enrichmentTypes: { ...ALL, llm: false },
    });
    await user.click(screen.getByRole("button", { name: "Save all" }));
    expect(api.saveTracksBulk).not.toHaveBeenCalled();
    expect(api.matchAppleMusicAlbum).not.toHaveBeenCalled();
    expect(api.lookupDiscogsVideos).not.toHaveBeenCalled();
    expect(Object.values(onDone.mock.calls[0][0])).toEqual([
      { skipped: true },
      { skipped: true },
      { skipped: true },
    ]);
  });

  it("skips every untouched row without a request", async () => {
    const { user, onDone } = renderView(vi.fn(), {
      enrichmentTypes: { llm: true, appleMusic: false, youtube: false, fetchAudio: false },
      aiPromptReady: false,
    });
    for (const t of TRACKS) {
      await user.click(
        within(row(t.track_id)).getByRole("checkbox", { name: `Include ${t.title}` }),
      );
    }
    await user.click(screen.getByRole("button", { name: "Save all" }));
    expect(api.fetchAlbumMetadata).not.toHaveBeenCalled();
    expect(api.saveTracksBulk).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledWith({
      "a1:1": { skipped: true },
      "a2:1": { skipped: true },
      "b1:1": { skipped: true },
    });
  });

  it("flags every row when the AI call fails, and clears a flag on edit", async () => {
    api.fetchAlbumMetadata.mockRejectedValue(new Error("x"));
    const { user } = renderView(vi.fn(), {
      enrichmentTypes: { llm: true, appleMusic: false, youtube: false, fetchAudio: false },
    });
    expect(await within(row("a1")).findByText("Failed")).toBeTruthy();
    await user.click(within(row("a1")).getByRole("checkbox", { name: "Include AI metadata" }));
    expect(within(row("a1")).queryAllByText("Check")).toHaveLength(0);
  });

  it("clears an unsure flag when the owner edits the notes", async () => {
    const { user } = renderView(vi.fn(), {
      enrichmentTypes: { llm: true, appleMusic: false, youtube: false, fetchAudio: false },
    });
    await within(row("a2")).findByText("Unsure");
    await user.type(within(row("a2")).getByLabelText("Notes for Second"), "x");
    expect(within(row("a2")).queryByText("Unsure")).toBeNull();
  });

  it("searches every track when the album isn't found, and YouTube when Discogs has nothing", async () => {
    api.matchAppleMusicAlbum.mockRejectedValue(new Error("down"));
    api.lookupDiscogsVideos.mockRejectedValue(new Error("no file"));
    api.fetchAppleMusicAISearch.mockRejectedValueOnce(new Error("x"));
    api.fetchYouTubeMusicSearch.mockResolvedValue({
      results: [{ id: "v", title: "Video", channel: "Ch", url: "https://yt/v" }],
    });
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await waitFor(() => expect(api.fetchAppleMusicAISearch).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(api.fetchYouTubeMusicSearch).toHaveBeenCalledTimes(3));
    const youtube = await within(row("a1")).findByLabelText("YouTube");
    expect(youtube.textContent).toContain("Video");
    // "Don't change" skips the link, and picking a candidate again turns it back on.
    await user.click(youtube);
    await user.click(screen.getByRole("option", { name: "Don't change" }));
    expect(youtube.textContent).toContain("Don't change");
    expect(within(row("a1")).getByText("Unchanged")).toBeTruthy();
    await user.click(youtube);
    await user.click(await screen.findByRole("option", { name: /Video/ }));
    expect(youtube.textContent).toContain("Video");
    expect(within(row("a1")).queryByText("Unchanged")).toBeNull();
  });

  it("runs its lookups once, even when the tracks are handed in again", async () => {
    const view = (tracks: Track[]) => (
      <React.StrictMode>
        <EnrichmentAlbumView
          tracks={tracks}
          enrichmentTypes={ALL}
          aiPrompt="PRE"
          aiPromptReady
          onDone={vi.fn()}
        />
      </React.StrictMode>
    );
    const { rerender, user } = renderWithProviders(view(TRACKS));
    await review(user, "a1");
    await within(row("a1")).findByDisplayValue("Deep dub.");
    // The wizard rebuilds the array whenever the track store changes.
    rerender(view([...TRACKS]));
    expect(api.fetchAlbumMetadata).toHaveBeenCalledTimes(1);
    expect(api.matchAppleMusicAlbum).toHaveBeenCalledTimes(1);
    expect(api.lookupDiscogsVideos).toHaveBeenCalledTimes(1);
  });

  it("saves the owner's edits to genres, descriptors and links", async () => {
    api.extractDiscogsVideos.mockReturnValue([]);
    api.fetchYouTubeMusicSearch
      .mockRejectedValueOnce(new Error("quota"))
      .mockResolvedValue({ results: [{ id: "v", title: "Video", url: "https://yt/v" }] });
    api.saveTracksBulk.mockResolvedValue({
      results: [{ track_id: "a1", friend_id: 1, status: 400, error: "Unknown genre: Cumbia" }],
      saved: 0,
      failed: 1,
    });
    const sparse = [
      track("a1", "First", { position: "", duration_seconds: undefined, year: "" }),
      track("a2", "Second"),
    ];
    const { user, onDone } = renderView(vi.fn(), { tracks: sparse });
    await within(row("a1")).findByDisplayValue("Deep dub.");
    expect(screen.queryByText(/\(\)/)).toBeNull();
    expect(within(row("a1")).queryByText("A1")).toBeNull();

    await user.click(within(row("a1")).getByRole("button", { name: /Genres: Dub/ }));
    await user.type(within(row("a1")).getByLabelText("Descriptors for First"), "dark{Enter}");
    // First's YouTube search failed, so it has nothing selected; Second's found a video.
    await waitFor(() => expect(api.fetchYouTubeMusicSearch).toHaveBeenCalledTimes(2));
    const youtube = await within(row("a1")).findByLabelText("YouTube");
    await waitFor(() =>
      expect(within(row("a2")).getByLabelText("YouTube").textContent).toContain("Video"),
    );
    expect(youtube.textContent).toContain("Don't change");
    await user.click(within(row("a2")).getByRole("checkbox", { name: "Include Second" }));
    await user.click(within(row("a1")).getByLabelText("Apple Music"));
    await user.click(await screen.findByRole("option", { name: "Don't change" }));
    await user.click(screen.getByRole("button", { name: "Save all" }));

    const [body] = api.saveTracksBulk.mock.calls[0][0];
    expect(body.genres).toEqual(["dub", "cumbia"]);
    expect(body.descriptors).toEqual(["heavy", "dark"]);
    expect(body).not.toHaveProperty("apple_music_url");
    expect(body).not.toHaveProperty("youtube_url");
    expect(await screen.findByText("Unknown genre: Cumbia")).toBeTruthy();
    expect(api.toasterCreate).toHaveBeenCalledWith(
      expect.objectContaining({ title: "1 track not saved" }),
    );
    expect(onDone).not.toHaveBeenCalled();
  });

  it("shows the chosen YouTube candidate's details, and flags a length that differs", async () => {
    api.matchAppleMusicAlbum.mockRejectedValue(new Error("down"));
    api.lookupDiscogsVideos.mockRejectedValue(new Error("no file"));
    api.fetchYouTubeMusicSearch.mockResolvedValue({
      results: [
        {
          id: "v",
          title: "First (Extended Dub Mix)",
          channel: "Artist - Topic",
          url: "https://yt/v",
          thumbnail: "https://i/v.jpg",
          album: "The LP",
          duration: 400,
        },
      ],
    });
    renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    const details = await within(row("a1")).findByLabelText("YouTube");
    expect(within(details).getByText("First (Extended Dub Mix)")).toBeTruthy();
    expect(within(details).getByText("Artist - Topic · The LP")).toBeTruthy();
    expect(within(details).getByText("6:40 (track 3:20)")).toBeTruthy();
    expect(within(details).getByText("Length differs")).toBeTruthy();
    expect(
      within(row("a1")).getByRole("link", { name: "Open First (Extended Dub Mix) on YouTube" }),
    ).toHaveProperty("href", "https://yt/v");
  });

  it("shows the matched Apple Music track's cover, artist, album and a link", async () => {
    api.matchAppleMusicAlbum.mockResolvedValue({
      album: { id: "1", title: "Album", artist: "Artist" },
      matches: [
        {
          track_id: "a1",
          result: {
            ...appleTrack("s1", "First"),
            artist: "Artist",
            album: "The LP",
            artwork: "https://a/{w}x{h}.jpg",
          },
          confidence: "high",
        },
      ],
      tracks: [],
    });
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await review(user, "a1");
    const details = await within(row("a1")).findByLabelText("Apple Music");
    expect(within(details).getByText("Artist · The LP")).toBeTruthy();
    // The picker shows only the length; the track's own appears when it differs.
    expect(within(details).getByText("3:20")).toBeTruthy();
    expect(
      within(row("a1")).getByRole("link", { name: "Open First on Apple Music" }),
    ).toHaveProperty("href", "https://am/s1");
  });

  it("shows a bare current link as its label, with an open link", async () => {
    const { user } = renderView(vi.fn(), {
      tracks: [
        track("a1", "First", {
          youtube_url: "https://www.youtube.com/watch?v=abcdefghijk",
          apple_music_url: "https://am/1",
        }),
      ],
      enrichmentTypes: { ...ALL, llm: false },
    });
    await review(user, "a1");
    const trigger = await within(row("a1")).findByLabelText("YouTube");
    expect(trigger.textContent).toContain("Current link");
    // A YouTube link has a cover from its id; an Apple Music one has none, so no placeholder.
    expect(within(trigger).getByRole("img").getAttribute("src")).toBe(
      "https://i.ytimg.com/vi/abcdefghijk/default.jpg",
    );
    expect(
      within(await within(row("a1")).findByLabelText("Apple Music")).queryByRole("img"),
    ).toBeNull();
    expect(
      within(row("a1")).getByRole("link", { name: "Open Current link on YouTube" }),
    ).toBeTruthy();
  });

  it("lists every candidate as a card with its cover, and lets the owner leave the link unchanged", async () => {
    api.extractDiscogsVideos.mockReturnValue([
      {
        uri: "https://www.youtube.com/watch?v=abcdefghijk",
        title: "Artist - First",
        duration: 200,
      },
    ]);
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await review(user, "a1");
    const trigger = await within(row("a1")).findByLabelText("YouTube");
    await user.click(trigger);
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Don't change",
      expect.stringContaining("Artist - First"),
    ]);
    // The cover comes from the video id, with no extra YouTube call.
    expect(
      within(options[1]).getByRole("img", { name: "Artist - First" }).getAttribute("src"),
    ).toBe("https://i.ytimg.com/vi/abcdefghijk/default.jpg");
    // Other keys do nothing; Space picks a candidate; Enter picks None.
    fireEvent.keyDown(options[1], { key: "a" });
    expect(screen.queryAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(options[1], { key: " " });
    await waitFor(() => expect(screen.queryAllByRole("option")).toHaveLength(0));
    expect(trigger.textContent).toContain("Artist - First");
    await user.click(trigger);
    fireEvent.keyDown((await screen.findAllByRole("option"))[0], { key: "Enter" });
    await waitFor(() => expect(trigger.textContent).toContain("Don't change"));
  });

  it("searches Apple Music with the owner's own text and selects the top result", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    const trigger = await within(row("b1")).findByLabelText("Apple Music");
    const input = await openSearch(user, trigger, "Apple Music");
    const button = screen.getByRole("button", { name: "Search" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    // Enter on an empty box does nothing.
    await user.type(input, "{Enter}");
    expect(api.fetchAppleMusicAISearch).not.toHaveBeenCalledWith({ title: expect.anything() });

    api.fetchAppleMusicAISearch.mockClear();
    api.fetchAppleMusicAISearch.mockResolvedValue({
      results: [{ ...appleTrack("s77", "Right One"), artist: "Artist", album: "Album" }],
    });
    await user.type(input, "right one");
    await user.click(button);
    expect(api.fetchAppleMusicAISearch).toHaveBeenCalledWith({ title: "right one" });
    await waitFor(() => expect(trigger.textContent).toContain("Right One"));
    expect(within(row("b1")).getAllByText("Check").length).toBeGreaterThan(0);
  });

  it("searches YouTube from the popover, by Enter, and says when nothing was found", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await review(user, "a1");
    const trigger = await within(row("a1")).findByLabelText("YouTube");
    const input = await openSearch(user, trigger, "YouTube");

    api.fetchYouTubeMusicSearch.mockResolvedValueOnce({ results: [] });
    await user.type(input, "nothing{Enter}");
    expect(await screen.findByText("No results found")).toBeTruthy();

    api.fetchYouTubeMusicSearch.mockRejectedValueOnce(new Error("quota"));
    await user.type(input, "{Enter}");
    await waitFor(() => expect(api.fetchYouTubeMusicSearch).toHaveBeenCalledTimes(2));

    api.fetchYouTubeMusicSearch.mockResolvedValueOnce({
      results: [{ id: "m", title: "My Pick", channel: "Me", url: "https://yt/mine" }],
    });
    await user.clear(input);
    await user.type(input, "my pick{Enter}");
    await waitFor(() => expect(trigger.textContent).toContain("My Pick"));
    expect(screen.queryByText("No results found")).toBeNull();
  });

  it("ignores a second submit while a search is running", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    const trigger = await within(row("b1")).findByLabelText("Apple Music");
    const input = await openSearch(user, trigger, "Apple Music");
    let finish: (value: unknown) => void = () => {};
    api.fetchAppleMusicAISearch.mockClear();
    api.fetchAppleMusicAISearch.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await user.type(input, "slow{Enter}{Enter}");
    expect(api.fetchAppleMusicAISearch).toHaveBeenCalledTimes(1);
    finish({ results: [] });
    expect(await screen.findByText("No results found")).toBeTruthy();
  });

  it("picks a YouTube video by hand", async () => {
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await review(user, "a1");
    const trigger = await within(row("a1")).findByLabelText("YouTube");
    await user.click(trigger);
    await user.click(screen.getByRole("option", { name: /Artist - Second/ }));
    expect(trigger.textContent).toContain("Artist - Second");
    // The popover closes once a choice is made.
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /Artist - Second/ })).toBeNull(),
    );
  });

  it("queues audio only for saved tracks with a link and no audio", async () => {
    api.saveTracksBulk.mockImplementation(async (bodies: { track_id: string }[]) => ({
      results: bodies.map((body, i) => ({
        track_id: body.track_id,
        friend_id: 1,
        status: 200,
        track: [
          { ...body, local_audio_url: "/audio/a.m4a", apple_music_url: "https://am/1" },
          { ...body, apple_music_url: null, youtube_url: null },
          { ...body, soundcloud_url: "https://sc/1" },
        ][i],
      })),
      saved: bodies.length,
      failed: 0,
    }));
    const { user, onDone } = renderView(vi.fn(), {
      enrichmentTypes: { ...ALL, llm: false, fetchAudio: true },
    });
    await within(row("b1")).findByLabelText("Apple Music");
    await user.click(screen.getByRole("button", { name: "Save all" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(api.analyzeTrackAsync).toHaveBeenCalledTimes(1);
    expect(api.analyzeTrackAsync).toHaveBeenCalledWith(
      expect.objectContaining({ track_id: "b1", soundcloud_url: "https://sc/1" }),
    );
  });

  it("reports a request that fails without an Error", async () => {
    api.saveTracksBulk.mockRejectedValue("offline");
    const { user } = renderView(vi.fn(), { enrichmentTypes: { ...ALL, llm: false } });
    await within(row("b1")).findByLabelText("Apple Music");
    await user.click(screen.getByRole("button", { name: "Save all" }));
    await waitFor(() =>
      expect(api.toasterCreate).toHaveBeenCalledWith(
        expect.objectContaining({ description: "offline" }),
      ),
    );
  });
});
