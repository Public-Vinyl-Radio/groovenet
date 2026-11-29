// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { ArtistAbout as About } from "@groovenet/contracts";
const m = vi.hoisted(() => ({ updateArtistBio: vi.fn(), uploadArtistImage: vi.fn() }));
vi.mock("@/services/internalApi/artists", () => m);
import ArtistAbout from "../ArtistAbout";
const about: About = {
  bio: "Bio",
  bio_segments: [{ kind: "text", text: "Bio", href: null, internal: false }],
  bio_source: "discogs",
  image_url: "/uploads/album-covers/artist.jpg",
  image_source: "discogs",
  discogs_url: "https://www.discogs.com/artist/7",
  fetched_at: null,
};
beforeEach(() => vi.resetAllMocks());
const render = (data?: About | null) =>
  renderWithProviders(<ArtistAbout name="Artist" slug="artist" about={data} friendId={6} />);
describe("artist image and bio", () => {
  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])("image %s, bio %s", (image, bio) => {
    render({ ...about, image_url: image ? about.image_url : null, bio: bio ? about.bio : null });
    expect(screen.queryByRole("img", { name: "Artist" }) !== null).toBe(image);
    expect(screen.queryByText("Bio") !== null).toBe(bio);
    expect(screen.queryAllByText("From Discogs")).toHaveLength(Number(image) + Number(bio) || 0);
  });
  it("keeps a compact editor action when nothing is fetched", () => {
    render();
    expect(screen.getByRole("button", { name: "Edit artist" })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
  it("shows manual attribution and safe shared markup links", () => {
    render({
      ...about,
      bio_source: "manual",
      image_source: "manual",
      bio_segments: [
        { kind: "artist", text: "Linked", href: "/artists/linked", internal: true },
        { kind: "label", text: "Label", href: "https://www.discogs.com/label/8", internal: false },
      ],
    });
    expect(screen.getAllByText("Edited")).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Linked" }).getAttribute("href")).toBe(
      "/artists/linked",
    );
    expect(screen.getByRole("link", { name: "Label" }).getAttribute("rel")).toBe(
      "noopener noreferrer",
    );
  });
  it("expands and collapses a long profile", () => {
    render({ ...about, bio: "long ".repeat(120) });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.getByRole("button", { name: "More" })).toBeTruthy();
  });
  it("edits bio, uploads/replaces the image and refreshes", async () => {
    render(about);
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    fireEvent.change(await screen.findByLabelText("Bio"), { target: { value: "Edited bio" } });
    fireEvent.change(screen.getByLabelText("Replace image"), {
      target: { files: [new File(["x"], "a.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.updateArtistBio).toHaveBeenCalledWith("artist", "Edited bio"));
    expect(m.uploadArtistImage).toHaveBeenCalled();
  });
  it("can save unchanged, clear the bio, and report upload failure", async () => {
    render(null);
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    expect(await screen.findByLabelText("Upload image")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Upload image"), { target: { files: [] } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.updateArtistBio).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    fireEvent.change(await screen.findByLabelText("Bio"), { target: { value: "New" } });
    m.updateArtistBio.mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toContain("offline");
    m.updateArtistBio.mockRejectedValueOnce("failed");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("Failed to save artist"),
    );
  });
});
it("omits attribution for unspecified source or missing source URL", () => {
  render({ ...about, image_source: null, bio_source: "discogs", discogs_url: null });
  expect(screen.queryByText("From Discogs")).toBeNull();
});
it("clears an existing bio intentionally", async () => {
  render(about);
  fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
  fireEvent.change(await screen.findByLabelText("Bio"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(m.updateArtistBio).toHaveBeenCalledWith("artist", ""));
});
