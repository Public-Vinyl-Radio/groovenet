// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import LinkCandidateDetails from "../LinkCandidateDetails";

describe("LinkCandidateDetails", () => {
  it("shows title, channel, album, both lengths and the link", () => {
    renderWithProviders(
      <LinkCandidateDetails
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
        <LinkCandidateDetails candidate={{ title: "Song", url: "https://yt/1" }} showLink />
      </div>,
    );
    await userEvent.click(screen.getByRole("link", { name: "Open Song on YouTube" }));
    expect(onCard).not.toHaveBeenCalled();
  });

  it("omits what is unknown, including the link without one", () => {
    renderWithProviders(<LinkCandidateDetails candidate={{ title: "Bare" }} showLink />);
    expect(screen.getByText("Bare")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByText(/\d:\d\d/)).toBeNull();
  });

  it("shows the length alone when the track has none", () => {
    renderWithProviders(<LinkCandidateDetails candidate={{ title: "T", duration: 61 }} />);
    expect(screen.getByText("1:01")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("keeps the cover placeholder unless the cover is optional and missing", () => {
    const { container, rerender } = renderWithProviders(
      <LinkCandidateDetails candidate={{ title: "T" }} />,
    );
    expect(container.querySelector("svg")).toBeTruthy();
    rerender(<LinkCandidateDetails candidate={{ title: "T" }} coverOptional />);
    expect(container.querySelector("svg")).toBeNull();
    rerender(
      <LinkCandidateDetails
        candidate={{ title: "T", thumbnail: "https://i/t.jpg" }}
        coverOptional
      />,
    );
    expect(screen.getByRole("img", { name: "T" })).toBeTruthy();
  });

  it("is a two-line card when compact, naming the track's length only when it differs", () => {
    const { rerender } = renderWithProviders(
      <LinkCandidateDetails candidate={{ title: "T", duration: 200 }} trackSeconds={200} compact />,
    );
    expect(screen.getByText("3:20")).toBeTruthy();
    rerender(
      <LinkCandidateDetails candidate={{ title: "T", duration: 400 }} trackSeconds={200} compact />,
    );
    expect(screen.getByText("6:40 (track 3:20)")).toBeTruthy();
    rerender(<LinkCandidateDetails candidate={{ title: "T", duration: 400 }} compact />);
    expect(screen.getByText("6:40")).toBeTruthy();
  });
});
