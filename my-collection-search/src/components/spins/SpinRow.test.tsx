// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import SpinRow from "./SpinRow";
import type { SpinListItem } from "./spinSummary";

vi.mock("./SpinSessionActions", () => ({ default: () => null }));

function spin(context_type: string | null): SpinListItem {
  const playedAt = "2026-12-10T20:00:00.000Z";
  return {
    session: {
      id: 1,
      friend_id: 7,
      release_id: "r1",
      medium: "digital",
      output_name: "This browser",
      selection_mode: "tracks",
      played_at: playedAt,
      context_type,
      created_at: playedAt,
      updated_at: playedAt,
    },
    selections: [],
    track_events: [
      {
        friend_id: 7,
        release_id: "r1",
        track_id: "t1",
        played_at: playedAt,
        ordinal: 0,
        title_snapshot: "Song",
      },
    ],
    derived: {
      is_full_album_spin: false,
      selected_side_count: 0,
      album_side_count: 0,
      track_count: 1,
    },
  };
}

describe("SpinRow context tag", () => {
  it.each([
    ["browser", "Browser"],
    ["ios", "iOS app"],
    ["player", "Server player"],
    ["gig", "gig"],
  ])("labels %s as %s", (context, label) => {
    renderWithProviders(<SpinRow item={spin(context)} />);
    expect(screen.getByText(label)).toBeTruthy();
  });

  it("shows no context tag without one", () => {
    renderWithProviders(<SpinRow item={spin(null)} />);
    expect(screen.queryByText("Browser")).toBeNull();
  });
});
