// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { AlbumContext } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const m = vi.hoisted(() => ({
  query: { data: undefined as AlbumContext | undefined },
  useHousehold: vi.fn(),
  updateAlbumWikipedia: vi.fn(),
}));
vi.mock("@/hooks/useAlbumContextQuery", () => ({ useAlbumContextQuery: () => m.query }));
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: m.useHousehold }));
vi.mock("@/services/internalApi/albums", () => ({ updateAlbumWikipedia: m.updateAlbumWikipedia }));

import AboutTheAlbum, { AboutTheAlbumView, albumContextLinks } from "../AboutTheAlbum";

const wikipedia = {
  lang: "en",
  title: "Abraxas (album)",
  description: null,
  extract: "Abraxas is the second studio album by the American rock band Santana.",
  article_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
  revision_id: 1382784499,
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
  hidden: false,
  fetched_at: null,
};
const context: AlbumContext = {
  release_id: "1065960",
  friend_id: 6,
  key: { kind: "master", id: 31598 },
  status: "matched",
  fetched_at: null,
  wikipedia,
  external_ids: [
    {
      source: "wikidata",
      external_id: "Q284798",
      url: "https://www.wikidata.org/wiki/Q284798",
      match_method: "discogs_master",
      confidence: 1,
      confident: true,
    },
    {
      source: "musicbrainz",
      external_id: "mb",
      url: "https://musicbrainz.org/release-group/mb",
      match_method: "wikidata",
      confidence: 1,
      confident: true,
    },
    {
      source: "wikipedia",
      external_id: "en:Abraxas (album)",
      url: wikipedia.article_url,
      match_method: "wikidata",
      confidence: 1,
      confident: true,
    },
  ],
  bandcamp: [{ name: "Santana", slug: "santana", url: "https://santana.bandcamp.com/" }],
};
const empty: AlbumContext = { ...context, wikipedia: null, external_ids: [], bandcamp: [] };

beforeEach(() => {
  vi.resetAllMocks();
  m.query.data = undefined;
  m.useHousehold.mockReturnValue({ data: { current: { is_owner: true } } });
});

describe("albumContextLinks", () => {
  it("shows confident IDs and Bandcamp, never a hint or a second Wikipedia link", () => {
    expect(albumContextLinks(context)).toEqual([
      { label: "Wikidata", href: "https://www.wikidata.org/wiki/Q284798" },
      { label: "MusicBrainz", href: "https://musicbrainz.org/release-group/mb" },
      { label: "Artist on Bandcamp", href: "https://santana.bandcamp.com/" },
    ]);
    const hint = {
      ...empty,
      external_ids: [{ ...context.external_ids[0], confident: false, confidence: 0.4 }],
      bandcamp: [
        { name: "A", slug: "a", url: "https://a.bandcamp.com/" },
        { name: "B", slug: "b", url: "https://b.bandcamp.com/" },
      ],
    };
    expect(albumContextLinks(hint).map((l) => l.label)).toEqual(["A on Bandcamp", "B on Bandcamp"]);
  });
});

describe("AboutTheAlbumView", () => {
  it("shows the summary with its article, revision and licence, and the links", () => {
    renderWithProviders(<AboutTheAlbumView context={context} isOwner={false} />);
    expect(screen.getByRole("heading", { name: "About the album" })).toBeTruthy();
    expect(screen.getByTestId("album-wikipedia").textContent).toContain("second studio album");
    expect(screen.getByRole("link", { name: "Abraxas (album)" }).getAttribute("href")).toBe(
      wikipedia.article_url,
    );
    expect(screen.getByRole("link", { name: "this revision" }).getAttribute("href")).toBe(
      "https://en.wikipedia.org/w/index.php?oldid=1382784499",
    );
    expect(screen.getByRole("link", { name: "CC BY-SA 4.0" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Artist on Bandcamp" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Wikipedia summary/ })).toBeNull();
  });
  it("renders nothing without context, or with nothing to show", () => {
    const { container, rerender } = renderWithProviders(
      <AboutTheAlbumView context={undefined} isOwner />,
    );
    expect(container.textContent).toBe("");
    rerender(<AboutTheAlbumView context={empty} isOwner />);
    expect(container.textContent).toBe("");
    // A hidden summary is invisible to everyone but the owner.
    rerender(
      <AboutTheAlbumView
        context={{ ...empty, wikipedia: { ...wikipedia, hidden: true } }}
        isOwner={false}
      />,
    );
    expect(container.textContent).toBe("");
  });
  it("lets the owner hide and show the summary", () => {
    const onHide = vi.fn();
    const { rerender } = renderWithProviders(
      <AboutTheAlbumView context={context} isOwner onHide={onHide} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide the Wikipedia summary" }));
    expect(onHide).toHaveBeenCalledWith(true);
    rerender(
      <AboutTheAlbumView
        context={{ ...context, wikipedia: { ...wikipedia, hidden: true } }}
        isOwner
        onHide={onHide}
      />,
    );
    expect(screen.queryByTestId("album-wikipedia")).toBeNull();
    expect(screen.getByText("The Wikipedia summary is hidden for every library.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show the Wikipedia summary" }));
    expect(onHide).toHaveBeenLastCalledWith(false);
  });
  it("shows the owner a hidden summary even with no links", () => {
    renderWithProviders(
      <AboutTheAlbumView
        context={{ ...empty, wikipedia: { ...wikipedia, hidden: true } }}
        isOwner
      />,
    );
    expect(screen.getByText("The Wikipedia summary is hidden for every library.")).toBeTruthy();
    expect(screen.queryByTestId("album-links")).toBeNull();
    // Without a handler there is nothing to press.
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("AboutTheAlbum", () => {
  it("hides through the API and updates the cached context", async () => {
    m.query.data = context;
    m.updateAlbumWikipedia.mockResolvedValue({
      ...context,
      wikipedia: { ...wikipedia, hidden: true },
    });
    renderWithProviders(<AboutTheAlbum releaseId="1065960" friendId={6} />);
    fireEvent.click(screen.getByRole("button", { name: "Hide the Wikipedia summary" }));
    await waitFor(() => expect(m.updateAlbumWikipedia).toHaveBeenCalledWith("1065960", 6, true));
  });
  it("offers no hide control to other profiles", () => {
    m.query.data = context;
    m.useHousehold.mockReturnValue({ data: undefined });
    renderWithProviders(<AboutTheAlbum releaseId="1065960" friendId={6} />);
    expect(screen.queryByRole("button", { name: /Wikipedia summary/ })).toBeNull();
  });
});
