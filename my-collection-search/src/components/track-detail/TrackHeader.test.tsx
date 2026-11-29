// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { setViewportWidth } from "@/test/renderWithProviders";
import { renderWithProviders } from "@/test/renderWithProviders";
import { queryKeys } from "@/lib/queryKeys";
import { sampleTrack } from "@/stories/fixtures/track";
import type { Track } from "@/types/track";

const player = vi.hoisted(() => ({ replacePlaylist: vi.fn(), appendToQueue: vi.fn() }));
const saved = vi.hoisted(() => ({ saveTrack: vi.fn() }));

vi.mock("@/providers/PlaylistPlayerProvider", () => ({ usePlaylistPlayer: () => player }));
vi.mock("@/hooks/useTracksQuery", () => ({ useTracksQuery: () => saved }));

import TrackHeader from "./TrackHeader";

const track = (overrides: Partial<Track> = {}) =>
  ({ ...sampleTrack, track_id: "h1", friend_id: 6, ...overrides }) as Track;

function renderHeader(
  overrides: Partial<Track> = {},
  props: Partial<React.ComponentProps<typeof TrackHeader>> = {},
) {
  const fallbackTrack = track(overrides);
  const view = renderWithProviders(
    <TrackHeader trackId="h1" friendId={6} fallbackTrack={fallbackTrack} {...props} />,
  );
  view.queryClient.setQueryData(queryKeys.genreTree(), []);
  return view;
}

const facts = () => within(screen.getByTestId("track-facts"));

beforeEach(() => {
  vi.clearAllMocks();
  setViewportWidth(1280);
});

describe("TrackHeader", () => {
  it("names the track, its artist and its album, linked", () => {
    renderHeader({
      title: "El Poder Verde",
      artist: "Los Mirlos",
      album: "Corazón Amazónico",
      year: "2018",
      release_id: "r1",
    });

    // The page header owns the h1; the card's title line is plain text.
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.getByRole("link", { name: "Los Mirlos" }).getAttribute("href")).toContain(
      "Los%20Mirlos",
    );
    expect(screen.getByRole("link", { name: "Corazón Amazónico" }).getAttribute("href")).toBe(
      "/albums/r1?friend_id=6",
    );
    expect(screen.getByText(/2018/)).toBeTruthy();
  });

  it("leads with the full title for phones, where the bar reads Track", () => {
    const title = "Si Una Vez (Remasterizado 2002) [Live at the Astrodome]";
    renderHeader({ title });
    const line = screen.getByTestId("track-header-title");
    expect(line.textContent).toBe(title);
    expect(line.getAttribute("title")).toBe(title);
    expect(line.tagName).not.toMatch(/^H\d$/);
  });

  it("shows notes only when the track has them, and drops a zero year", () => {
    renderHeader({ notes: "", year: "0" });
    expect(screen.queryByLabelText("Has notes")).toBeNull();
    expect(screen.queryByText(/ · 0/)).toBeNull();
  });

  it("dates the album by its original year, not this pressing (#1338)", () => {
    renderHeader({ album: "Time Out", year: "2024", original_year: 1959, release_id: "r1" });
    expect(screen.getByText(/1959/)).toBeTruthy();
    expect(screen.queryByText(/2024/)).toBeNull();
  });

  it("keeps the library ID badge", () => {
    renderHeader({ library_identifier: "LP-296" });
    expect(screen.getByText("LP-296")).toBeTruthy();
  });

  it("shows the notes icon when there are notes", () => {
    renderHeader({ notes: "Good opener" });
    expect(screen.getByLabelText("Has notes")).toBeTruthy();
  });

  it("shows the username only when asked", () => {
    const { unmount } = renderHeader({ username: "ben" }, { showUsername: true });
    expect(screen.getByText("ben")).toBeTruthy();
    unmount();
    renderHeader({ username: "ben" }, { showUsername: false });
    expect(screen.queryByText("ben")).toBeNull();
  });

  it("shows BPM, key, duration and side in the facts block", () => {
    renderHeader({ bpm: "148", key: "A minor", duration_seconds: 224, position: "B2" });

    expect(facts().getByText("148")).toBeTruthy();
    expect(facts().getByText("8A")).toBeTruthy();
    expect(facts().getByText("A minor")).toBeTruthy();
    expect(facts().getByText("3:44")).toBeTruthy();
    expect(facts().getByText("B2")).toBeTruthy();
    expect(
      facts()
        .getAllByRole("term")
        .map((t) => t.textContent),
    ).toEqual(["BPM", "Key", "Duration", "Side"]);
  });

  it("calls a position without a side letter a track number", () => {
    renderHeader({ position: "9" });
    expect(
      facts()
        .getAllByRole("term")
        .map((t) => t.textContent),
    ).toEqual(["BPM", "Key", "Duration", "Track"]);
    expect(facts().getByText("9")).toBeTruthy();
  });

  it("shows a dash, not a blank or zero, for a missing key, BPM, duration and side", () => {
    renderHeader({
      bpm: undefined,
      key: undefined,
      duration: undefined,
      duration_seconds: undefined,
      position: "",
    });
    expect(facts().getAllByLabelText("Unknown")).toHaveLength(4);
  });

  it("treats an unrecognised key as unknown", () => {
    renderHeader({ key: "mystery" });
    expect(facts().queryByText("mystery")).toBeNull();
  });

  it("shows file information for audio and leaves hero actions out", async () => {
    const { user, unmount } = renderHeader({
      local_audio_url: "x.m4a",
      library_identifier: "LP-076",
      audio_codec: "aac",
      audio_lossless: false,
      audio_bitrate: 267000,
    });
    expect(screen.queryByTestId("track-actions-card")).toBeNull();
    expect(screen.queryByText("Add to playlist")).toBeNull();
    const meta = screen.getByTestId("file-meta");
    // A meta line with its unit, not a second tag beside the library ID.
    expect(meta.tagName).toBe("BUTTON");
    expect(meta.textContent).toBe("AAC · 267 kbps");
    expect(meta.contains(screen.getByText("LP-076"))).toBe(false);
    await user.click(screen.getByRole("button", { name: /^File info:/ }));
    expect(await screen.findByText("Full path")).toBeTruthy();
    unmount();
    renderHeader({ local_audio_url: undefined });
    expect(screen.queryByRole("button", { name: /^File info:/ })).toBeNull();
  });

  it("holds the genres in the header, once", () => {
    renderHeader({
      track_genres: [
        { id: "c", name: "Cumbia", slug: "cumbia", parent_id: null, parent_name: null },
      ],
    });
    expect(screen.getAllByTestId("track-genres-section")).toHaveLength(1);
    expect(screen.getByText("Cumbia")).toBeTruthy();
  });
});

describe("TrackHeader rating (#1231)", () => {
  it("shows a rated track's stars at rest on desktop, and sets and clears them", async () => {
    const { user } = renderHeader({ star_rating: 4 });
    const rating = screen.getByTestId("track-header-rating");
    const stars = rating.querySelector(".track-result-rating") as HTMLElement;
    expect(stars.getAttribute("aria-label")).toBe("Rated 4 of 5");
    expect(getComputedStyle(stars).opacity).toBe("1");

    await user.click(within(rating).getAllByRole("radio", { hidden: true })[1]);
    expect(saved.saveTrack).toHaveBeenLastCalledWith({
      track_id: "h1",
      friend_id: 6,
      star_rating: 2,
    });
    await user.click(within(rating).getByRole("button", { name: "Clear rating" }));
    expect(saved.saveTrack).toHaveBeenLastCalledWith({
      track_id: "h1",
      friend_id: 6,
      star_rating: 0,
    });
  });

  it("shows an unrated track's empty stars and Not rated, never nothing", () => {
    renderHeader({ star_rating: 0 });
    const rating = screen.getByTestId("track-header-rating");
    expect(rating.textContent).toContain("Not rated");
    const stars = rating.querySelector(".track-result-rating") as HTMLElement;
    expect(getComputedStyle(stars).opacity).toBe("1");
    expect(within(rating).queryByRole("button", { name: "Clear rating" })).toBeNull();
  });

  it("rates a friend's track as a card does", async () => {
    const { user } = renderHeader({ friend_id: 2, star_rating: 0 }, { friendId: 2 });
    await user.click(
      within(screen.getByTestId("track-header-rating")).getAllByRole("radio", { hidden: true })[4],
    );
    expect(saved.saveTrack).toHaveBeenCalledWith({ track_id: "h1", friend_id: 2, star_rating: 5 });
  });

  it("on phones opens the rating dialog from a 44px tap, and saves or clears from it", async () => {
    setViewportWidth(390);
    const { user } = renderHeader({ star_rating: 3 });
    const button = screen.getByRole("button", { name: "Rated 3 of 5, change rating" });
    expect(getComputedStyle(button).minHeight).toBe("44px");
    await user.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Rate track" });
    await user.click(within(dialog).getByRole("button", { name: "5 stars" }));
    expect(saved.saveTrack).toHaveBeenLastCalledWith({
      track_id: "h1",
      friend_id: 6,
      star_rating: 5,
    });

    await user.click(button);
    await user.click(
      within(await screen.findByRole("dialog", { name: "Rate track" })).getByRole("button", {
        name: "Clear rating",
      }),
    );
    expect(saved.saveTrack).toHaveBeenLastCalledWith({
      track_id: "h1",
      friend_id: 6,
      star_rating: 0,
    });
  });

  it("on phones names an unrated track as such", () => {
    setViewportWidth(390);
    renderHeader({ star_rating: 0 });
    expect(screen.getByRole("button", { name: "Not rated, rate track" }).textContent).toBe(
      "Not rated",
    );
  });
});

it("reads a missing rating as not rated (#1231)", () => {
  renderHeader({ star_rating: undefined });
  expect(screen.getByTestId("track-header-rating").textContent).toContain("Not rated");
});
