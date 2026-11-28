// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import type { AlbumAbout, AlbumCreditPerson } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const query = vi.hoisted(() => ({ data: undefined as AlbumAbout | undefined }));
vi.mock("@/hooks/useAlbumAboutQuery", () => ({ useAlbumAboutQuery: () => query }));

import AboutThisRecord, { AboutThisRecordView } from "../AboutThisRecord";
import TrackAlbumAboutLink from "@/components/track-detail/TrackAlbumAboutLink";

const person = (name: string, patch: Partial<AlbumCreditPerson> = {}): AlbumCreditPerson => ({
  name,
  credited_as: name,
  discogs_artist_id: null,
  artist: null,
  roles: [{ role: "Producer", detail: null, tracks: null }],
  ...patch,
});

const empty: AlbumAbout = {
  release_id: "1",
  friend_id: 6,
  parsed: true,
  pressing: null,
  credits: [],
  companies: [],
  notes: null,
};

const full: AlbumAbout = {
  ...empty,
  pressing: {
    release_year: 1998,
    original_year: 1974,
    is_reissue: true,
    signal: "master_year",
    master_id: 1,
    master_year: 1974,
    reissue_format: [],
  },
  credits: [
    {
      class: "instrument",
      people: [
        person("Airto Moreira", {
          credited_as: "Airto",
          discogs_artist_id: 9,
          artist: { slug: "airto", name: "Airto Moreira" },
          roles: [
            { role: "Congas", detail: null, tracks: ["A1", "B2"] },
            { role: "Percussion", detail: "Shaker", tracks: null },
          ],
        }),
      ],
    },
    {
      class: "production",
      people: Array.from({ length: 10 }, (_, i) => person(`Producer ${i + 1}`)),
    },
  ],
  companies: [
    {
      type: "Recorded At",
      group: "studio",
      companies: [{ name: "Van Gelder Studio", discogs_id: 1, catno: null }],
    },
    {
      type: "Distributed By",
      group: "business",
      companies: [{ name: "Distributor", discogs_id: null, catno: null }],
    },
  ],
  notes: {
    text: "x".repeat(700),
    segments: [
      { kind: "text", text: "Played by ", href: null, internal: false },
      { kind: "artist", text: "Airto Moreira", href: "/artists/airto", internal: true },
      { kind: "text", text: ", see ", href: null, internal: false },
      {
        kind: "release",
        text: "release 101",
        href: "https://www.discogs.com/release/101",
        internal: false,
      },
      { kind: "text", text: "x".repeat(650), href: null, internal: false },
    ],
  },
};

beforeEach(() => {
  query.data = undefined;
});

describe("AboutThisRecordView", () => {
  it("renders nothing before the data, before parsing or with nothing to show", () => {
    for (const about of [undefined, { ...empty, parsed: false }, empty]) {
      const { container, unmount } = renderWithProviders(<AboutThisRecordView about={about} />);
      expect(container.textContent).toBe("");
      unmount();
    }
  });

  it("shows who played what, linked where the library has the artist", () => {
    renderWithProviders(<AboutThisRecordView about={full} />);
    expect(screen.getByRole("heading", { name: "About this record" })).toBeTruthy();
    expect(screen.getByText("1998 reissue of the 1974 original")).toBeTruthy();
    expect(screen.getByText("Musicians")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Airto" });
    expect(link.getAttribute("href")).toBe("/artists/airto");
    expect(screen.getByText("(Airto Moreira)", { exact: false })).toBeTruthy();
    expect(screen.getByText("A1, B2", { exact: false })).toBeTruthy();
    expect(screen.getByText(/Percussion \(Shaker\)/)).toBeTruthy();
  });

  it("collapses a long class and the business companies until asked", () => {
    renderWithProviders(<AboutThisRecordView about={full} />);
    expect(screen.queryByText("Producer 10")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show all 10" }));
    expect(screen.getByText("Producer 10")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show fewer" }));
    expect(screen.queryByText("Producer 10")).toBeNull();

    expect(screen.getByText("Van Gelder Studio")).toBeTruthy();
    expect(screen.queryByText("Distributor")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Distribution and licensing (1)" }));
    expect(screen.getByText("Distributor")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fewer companies" }));
  });

  it("links notes internally and to Discogs, and clamps long notes", () => {
    renderWithProviders(<AboutThisRecordView about={full} />);
    const external = screen.getByRole("link", { name: "release 101" });
    expect(external.getAttribute("target")).toBe("_blank");
    expect(external.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getAllByRole("link", { name: "Airto Moreira" })[0].getAttribute("href")).toBe(
      "/artists/airto",
    );
    fireEvent.click(screen.getByRole("button", { name: "Show all notes" }));
    expect(screen.getByRole("button", { name: "Show less" })).toBeTruthy();
  });

  it("falls back to the Discogs name and shows short notes whole", () => {
    renderWithProviders(
      <AboutThisRecordView
        about={{
          ...empty,
          credits: [{ class: "other", people: [person("Designer", { credited_as: "" })] }],
          notes: {
            text: "Short.",
            segments: [{ kind: "text", text: "Short.", href: null, internal: false }],
          },
        }}
      />,
    );
    expect(screen.getByText("Designer")).toBeTruthy();
    expect(screen.getByText("Short.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows business companies at once when there are no studios, and a pressing alone", () => {
    const { unmount } = renderWithProviders(
      <AboutThisRecordView about={{ ...empty, companies: [full.companies[1]] }} />,
    );
    expect(screen.getByText("Distributor")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    renderWithProviders(<AboutThisRecordView about={{ ...empty, pressing: full.pressing }} />);
    expect(screen.getByText("1998 reissue of the 1974 original")).toBeTruthy();
    expect(screen.queryByText("Musicians")).toBeNull();
  });
});

describe("AboutThisRecord and TrackAlbumAboutLink", () => {
  it("render from the query", () => {
    query.data = full;
    renderWithProviders(
      <>
        <AboutThisRecord releaseId="1" friendId={6} />
        <TrackAlbumAboutLink releaseId="1" friendId={6} />
      </>,
    );
    // The section's h2 and the track link's overline both name it.
    expect(screen.getAllByRole("heading", { name: "About this record" })).toHaveLength(2);
    const link = screen.getByRole("link", { name: "Credits and notes on the album page" });
    expect(link.getAttribute("href")).toBe("/albums/1?friend_id=6#about");
    expect(
      screen.getByText(
        "1998 reissue of the 1974 original · 11 people credited · recorded at Van Gelder Studio · notes",
      ),
    ).toBeTruthy();
  });

  it("the track link renders nothing without a release or anything to show", () => {
    query.data = empty;
    const { container } = renderWithProviders(
      <>
        <TrackAlbumAboutLink releaseId="1" friendId={6} />
        <TrackAlbumAboutLink releaseId={null} friendId={6} />
      </>,
    );
    expect(container.textContent).toBe("");
  });
});
