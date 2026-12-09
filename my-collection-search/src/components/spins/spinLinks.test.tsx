// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { ArtistCreditRef } from "@/api-contract/schemas";
import SpinRecordGroup from "./SpinRecordGroup";
import SpinTrackRow from "./SpinTrackRow";
import type { SpinPlay, SpinRecordGroup as Group } from "./spinSummary";

// Row links versus the row's own action (#1422): the action is a sibling overlay button,
// the links sit above it, and a link click never reaches it.

const credit: ArtistCreditRef = {
  id: 9,
  name: "The Shaolin Afronauts",
  slug: "the-shaolin-afronauts",
  is_placeholder: false,
  role: "primary",
  position: 0,
  credited_as: "The Shaolin Afronauts",
  joiner: null,
};

function play(overrides: Partial<SpinPlay> = {}): SpinPlay {
  return {
    key: "1:0",
    item: {} as SpinPlay["item"],
    playedAt: "2026-10-27T19:00:00Z",
    medium: "vinyl",
    releaseId: "r1",
    friendId: 3,
    inLibrary: true,
    credits: [credit],
    trackId: "t1",
    position: "A1",
    title: "Song A1",
    artist: "The Shaolin Afronauts",
    record: "Flight Of The Ancients",
    thumbnail: "https://img.example/a.jpg",
    ...overrides,
  };
}

function group(overrides: Partial<Group> = {}): Group {
  return {
    key: "g",
    releaseId: "r1",
    friendId: 3,
    inLibrary: true,
    credits: [credit],
    medium: "vinyl",
    record: "Flight Of The Ancients",
    artist: "The Shaolin Afronauts",
    thumbnail: "https://img.example/a.jpg",
    plays: [play({ key: "1:1", position: "A2" }), play()],
    ...overrides,
  };
}

describe("SpinTrackRow links", () => {
  it("selects on the row button and not when a link is clicked", async () => {
    const onSelect = vi.fn();
    const { user } = renderWithProviders(<SpinTrackRow play={play()} onSelect={onSelect} />);

    await user.click(screen.getByRole("button", { name: /Song A1/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);

    const track = screen.getByRole("link", { name: "Song A1" });
    expect(track.getAttribute("href")).toBe("/tracks/t1?friend_id=3");
    const record = screen.getByRole("link", { name: "Flight Of The Ancients" });
    expect(record.getAttribute("href")).toBe("/albums/r1?friend_id=3");
    const artist = screen.getByRole("link", { name: "The Shaolin Afronauts" });
    expect(artist.getAttribute("href")).toBe("/artists/the-shaolin-afronauts");

    for (const link of [track, record, artist]) {
      link.addEventListener("click", (e) => e.preventDefault());
      await user.click(link);
    }
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("keeps the selection state on the overlay button", () => {
    renderWithProviders(<SpinTrackRow play={play()} selectedKey="1:0" />);
    expect(screen.getByRole("button", { name: /Song A1/ }).getAttribute("aria-current")).toBe(
      "true",
    );
  });

  it("tabs from the row action to the track, the artist, then the record; the cover is skipped", async () => {
    const { user } = renderWithProviders(<SpinTrackRow play={play()} />);
    await user.tab();
    expect(document.activeElement?.tagName).toBe("BUTTON");
    await user.tab();
    expect((document.activeElement as HTMLElement).textContent).toBe("Song A1");
    await user.tab();
    expect((document.activeElement as HTMLElement).textContent).toBe("The Shaolin Afronauts");
    await user.tab();
    expect((document.activeElement as HTMLElement).textContent).toBe("Flight Of The Ancients");
    // The cover link is aria-hidden with tabIndex -1: one tab stop per target.
    const cover = document.querySelector('a[aria-hidden="true"]');
    expect(cover?.getAttribute("href")).toBe("/albums/r1?friend_id=3");
    expect(cover?.getAttribute("tabindex")).toBe("-1");
  });

  it("is plain text when the album is gone, and links no track without an id", () => {
    renderWithProviders(<SpinTrackRow play={play({ inLibrary: false, trackId: null })} />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(document.querySelector('a[aria-hidden="true"]')).toBeNull();
    expect(screen.getByText("The Shaolin Afronauts", { exact: false })).toBeTruthy();
  });

  it("is plain text for a spin with no release id", () => {
    renderWithProviders(<SpinTrackRow play={play({ releaseId: "", trackId: null })} />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("falls back to the album search for an artist whose credits were not loaded", () => {
    renderWithProviders(<SpinTrackRow play={play({ credits: undefined })} />);
    expect(
      screen.getByRole("link", { name: "The Shaolin Afronauts" }).getAttribute("href"),
    ).toContain("/albums?q=");
  });

  it("joins artist and record with a separator and leaves one out cleanly", () => {
    renderWithProviders(<SpinTrackRow play={play({ artist: null, trackId: null })} />);
    expect(screen.getByRole("link", { name: "Flight Of The Ancients" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "The Shaolin Afronauts" })).toBeNull();
  });

  it("shows just the title when the spin has no position", () => {
    renderWithProviders(<SpinTrackRow play={play({ position: null })} />);
    expect(screen.getByRole("link", { name: "Song A1" }).closest("p")?.textContent).toBe("Song A1");
  });

  it("keeps compact rows (inside a group) as the row button alone", async () => {
    const onSelect = vi.fn();
    const { user } = renderWithProviders(
      <SpinTrackRow play={play()} compact onSelect={onSelect} />,
    );
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: /Song A1/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });
});

describe("SpinRecordGroup links", () => {
  it("expands on the row button and not when a link is clicked", async () => {
    const { user } = renderWithProviders(<SpinRecordGroup group={group()} />);
    const toggle = screen.getByRole("button", { name: /Flight Of The Ancients/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    const record = screen.getByRole("link", { name: "Flight Of The Ancients" });
    expect(record.getAttribute("href")).toBe("/albums/r1?friend_id=3");
    const artist = screen.getByRole("link", { name: "The Shaolin Afronauts" });
    expect(artist.getAttribute("href")).toBe("/artists/the-shaolin-afronauts");
    for (const link of [record, artist]) {
      link.addEventListener("click", (e) => e.preventDefault());
      await user.click(link);
    }
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    await user.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("tabs from the row action to the title, then the artist", async () => {
    const { user } = renderWithProviders(<SpinRecordGroup group={group()} />);
    await user.tab();
    expect(document.activeElement?.getAttribute("aria-expanded")).toBe("false");
    await user.tab();
    expect((document.activeElement as HTMLElement).textContent).toBe("Flight Of The Ancients");
    await user.tab();
    expect((document.activeElement as HTMLElement).textContent).toBe("The Shaolin Afronauts");
  });

  it("is plain text without an album in the library", () => {
    renderWithProviders(<SpinRecordGroup group={group({ inLibrary: false })} />);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Flight Of The Ancients/ })).toBeTruthy();
  });
});
