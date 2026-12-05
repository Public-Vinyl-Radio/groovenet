// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import YouTubeCandidateDetails from "../YouTubeCandidateDetails";

describe("YouTubeCandidateDetails", () => {
  it("shows title, channel, album, both lengths and the link", () => {
    renderWithProviders(
      <YouTubeCandidateDetails
        candidate={{
          url: "https://yt/1",
          title: "Song",
          channel: "Chan",
          album: "LP",
          duration: 200,
        }}
        trackSeconds={205}
        showLink
      />,
    );
    expect(screen.getByText("Chan · LP")).toBeTruthy();
    expect(screen.getByText("3:20 (track 3:25)")).toBeTruthy();
    expect(screen.queryByText("Length differs")).toBeNull();
    expect(screen.getByRole("link", { name: "Open Song on YouTube" })).toBeTruthy();
  });

  it("does not pass link clicks on to a clickable card", async () => {
    const onCard = vi.fn();
    renderWithProviders(
      <div onClick={onCard}>
        <YouTubeCandidateDetails candidate={{ title: "Song", url: "https://yt/1" }} showLink />
      </div>,
    );
    await userEvent.click(screen.getByRole("link", { name: "Open Song on YouTube" }));
    expect(onCard).not.toHaveBeenCalled();
  });

  it("omits what is unknown, including the link without one", () => {
    renderWithProviders(<YouTubeCandidateDetails candidate={{ title: "Bare" }} showLink />);
    expect(screen.getByText("Bare")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/\d:\d\d/)).toBeNull();
  });

  it("shows the length alone when the track has none", () => {
    renderWithProviders(<YouTubeCandidateDetails candidate={{ title: "T", duration: 61 }} />);
    expect(screen.getByText("1:01")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
