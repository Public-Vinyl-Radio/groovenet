// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import type { AlbumYourCopy } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const query = vi.hoisted(() => ({ data: undefined as AlbumYourCopy | undefined }));
vi.mock("@/hooks/useAlbumYourCopyQuery", () => ({ useAlbumYourCopyQuery: () => query }));

import YourCopy, { YourCopyView, acquiredDetail, playsLabel } from "../YourCopy";

const empty: AlbumYourCopy = {
  release_id: "1",
  friend_id: 6,
  events: [],
  copies: [],
  playlists: [],
  spin_count: 0,
};

const full: AlbumYourCopy = {
  ...empty,
  spin_count: 46,
  events: [
    {
      kind: "acquired",
      at: "2026-01-02T12:00:00.000Z",
      purchase_price: "19.00",
      condition: "Mint",
    },
    { kind: "first_spin", at: "2026-02-01T12:00:00.000Z" },
    {
      kind: "care",
      at: "2026-03-01T12:00:00.000Z",
      copy_id: 2,
      copy_label: "Japan press",
      action_type: "cleaned",
      count: 3,
      first_at: "2026-02-10T12:00:00.000Z",
      sleeve_type: null,
    },
    {
      kind: "care",
      at: "2026-03-02T12:00:00.000Z",
      copy_id: 1,
      copy_label: null,
      action_type: "sleeved",
      count: 1,
      first_at: "2026-03-02T12:00:00.000Z",
      sleeve_type: "poly",
    },
    { kind: "latest_spin", at: "2026-11-20T12:00:00.000Z", count: 46 },
  ],
  copies: [
    { id: 1, label: "Default copy", is_default: true, notes: null },
    { id: 2, label: "Japan press", is_default: false, notes: "Obi included" },
  ],
  playlists: [
    {
      id: 7,
      name: "Sunday dub",
      owner_name: null,
      visibility: "household",
      track_count: 2,
      play_count: 12,
    },
    {
      id: 8,
      name: "Late set",
      owner_name: "Scarlett",
      visibility: "private",
      track_count: 1,
      play_count: 0,
    },
  ],
};

beforeEach(() => {
  query.data = undefined;
});

describe("YourCopyView", () => {
  it("renders nothing without data or for a record with no history", () => {
    const { container, rerender } = renderWithProviders(
      <YourCopyView data={null} timeZone="UTC" />,
    );
    expect(container.textContent).toBe("");
    rerender(<YourCopyView data={empty} timeZone="UTC" />);
    expect(container.textContent).toBe("");
  });

  it("shows only the rows that exist: a date added is a short section", () => {
    renderWithProviders(
      <YourCopyView
        timeZone="UTC"
        data={{
          ...empty,
          events: [
            {
              kind: "acquired",
              at: "2026-01-02T12:00:00.000Z",
              purchase_price: null,
              condition: null,
            },
          ],
        }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Your copy" })).toBeTruthy();
    expect(screen.getByText("Added to your collection")).toBeTruthy();
    expect(screen.queryByText("In playlists")).toBeNull();
    expect(screen.queryByText("Copies")).toBeNull();
  });

  it("lays out the timeline, copies and playlists", () => {
    renderWithProviders(<YourCopyView data={full} timeZone="UTC" />);
    expect(screen.getByText("2 copies")).toBeTruthy();
    expect(screen.getByText(/\$19\.00 · Mint/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "First spin" }).getAttribute("href")).toBe(
      "/spins?month=2026-02",
    );
    expect(screen.getByRole("link", { name: "Latest spin" }).getAttribute("href")).toBe(
      "/spins?month=2026-11",
    );
    expect(screen.getAllByText(/Japan press/).length).toBeGreaterThan(0);
    expect(screen.getByText(/3× since/)).toBeTruthy();
    expect(screen.getByText(/Sleeve change → Poly/)).toBeTruthy();
    expect(screen.getByText("Obi included")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sunday dub" }).getAttribute("href")).toBe(
      "/playlists/7",
    );
    expect(screen.getByText(/2 tracks · played 12×/)).toBeTruthy();
    expect(screen.getByText(/1 track · not played · Scarlett's/)).toBeTruthy();
    expect(screen.getByText("Private")).toBeTruthy();
  });

  it("shows playlists alone, and a copy note without an id", () => {
    renderWithProviders(
      <YourCopyView
        timeZone="UTC"
        data={{
          ...empty,
          playlists: [full.playlists[0]],
          copies: [
            { id: null, label: "Implicit", is_default: true, notes: "Water damage" },
            { id: 4, label: "Spare", is_default: false, notes: null },
          ],
        }}
      />,
    );
    expect(screen.getByText("In playlists")).toBeTruthy();
    expect(screen.getByText("Water damage")).toBeTruthy();
    expect(screen.queryByText("Added to your collection")).toBeNull();
  });

  it("reads the loaded query on the page", () => {
    query.data = full;
    renderWithProviders(<YourCopy releaseId="1" friendId={6} />);
    expect(screen.getByRole("heading", { name: "Your copy" })).toBeTruthy();
  });
});

describe("formatting", () => {
  it("describes price and condition, either or none", () => {
    const at = "2026-01-02T00:00:00.000Z";
    expect(acquiredDetail({ kind: "acquired", at, purchase_price: "5", condition: null })).toBe(
      "$5",
    );
    expect(acquiredDetail({ kind: "acquired", at, purchase_price: null, condition: "VG" })).toBe(
      "VG",
    );
    expect(
      acquiredDetail({ kind: "acquired", at, purchase_price: null, condition: null }),
    ).toBeNull();
  });

  it("counts plays", () => {
    expect([0, 1, 5].map(playsLabel)).toEqual(["not played", "played once", "played 5×"]);
  });
});
