// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/renderWithProviders";
import type { ArtistAbout as About } from "@groovenet/contracts";
const m = vi.hoisted(() => ({
  updateArtistBio: vi.fn(),
  uploadArtistImage: vi.fn(),
  chooseArtistImage: vi.fn(),
  updateArtistWikipedia: vi.fn(),
}));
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
beforeEach(() => {
  vi.resetAllMocks();
  // jsdom has no object URLs; the upload preview needs them.
  URL.createObjectURL = vi.fn(() => "blob:preview");
  URL.revokeObjectURL = vi.fn();
});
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
    fireEvent.change(screen.getByLabelText("Upload image"), {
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

describe("open sources (#1333)", () => {
  const commons = {
    source: "commons" as const,
    url: "/uploads/album-covers/artist_c.jpg",
    author: "Columbia Records",
    license: "Public domain",
    license_url: null,
    file_page_url: "https://commons.wikimedia.org/wiki/File:Santana_(1971).png",
  };
  const discogs = {
    ...commons,
    source: "discogs" as const,
    url: "/d.jpg",
    author: null,
    license: null,
    file_page_url: null,
  };
  const manual = { ...discogs, source: "manual" as const, url: "/m.jpg" };
  const wikipedia = {
    lang: "en",
    title: "Santana (band)",
    description: null,
    extract: "Santana is an American rock band.",
    article_url: "https://en.wikipedia.org/wiki/Santana_(band)",
    revision_id: 1380533477,
    license: "CC BY-SA 4.0",
    license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
    hidden: false,
    fetched_at: null,
  };
  const open: About = {
    ...about,
    image_url: commons.url,
    image_source: "commons",
    image: commons,
    images: [discogs, commons],
    image_choice: "commons",
    wikipedia,
    bandcamp_url: "https://santanapurplep.bandcamp.com/",
    external_ids: [
      {
        source: "wikidata",
        external_id: "Q873384",
        url: "https://www.wikidata.org/wiki/Q873384",
        match_method: "discogs_link",
        confidence: 1,
        confident: true,
      },
      {
        source: "musicbrainz",
        external_id: "x",
        url: "https://musicbrainz.org/artist/x",
        match_method: "name_search",
        confidence: 0.3,
        confident: false,
      },
      {
        source: "musicbrainz",
        external_id: "y",
        url: "https://musicbrainz.org/artist/y",
        match_method: "wikidata",
        confidence: 1,
        confident: true,
      },
      {
        source: "wikipedia",
        external_id: "en:Santana (band)",
        url: wikipedia.article_url,
        match_method: "discogs_link",
        confidence: 1,
        confident: true,
      },
    ],
  };
  it("shows the Wikipedia summary with article, revision and licence", () => {
    render(open);
    expect(screen.getByText(wikipedia.extract)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Santana (band)" }).getAttribute("href")).toBe(
      wikipedia.article_url,
    );
    expect(screen.getByRole("link", { name: "this revision" }).getAttribute("href")).toBe(
      "https://en.wikipedia.org/w/index.php?oldid=1380533477",
    );
    expect(screen.getByRole("link", { name: "CC BY-SA 4.0" })).toBeTruthy();
  });
  it("credits a Commons photo with author, licence and file page", () => {
    render(open);
    expect(screen.getByText(/Photo: Columbia Records/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Wikimedia Commons" }).getAttribute("href")).toBe(
      commons.file_page_url,
    );
    render({
      ...open,
      image: { ...commons, author: null, license_url: "https://l", file_page_url: null },
    });
    expect(screen.getByRole("link", { name: "Public domain" })).toBeTruthy();
  });
  it("links Bandcamp and confident IDs only", () => {
    render(open);
    const links = screen.getByTestId("artist-links");
    expect(links.textContent).toBe("BandcampWikidataMusicBrainz");
    expect(screen.getByRole("link", { name: "Bandcamp" }).getAttribute("href")).toBe(
      "https://santanapurplep.bandcamp.com/",
    );
  });
  it("hides a hidden summary and links nothing without links", () => {
    render({
      ...open,
      wikipedia: { ...wikipedia, hidden: true },
      bandcamp_url: null,
      external_ids: [],
    });
    expect(screen.queryByTestId("artist-wikipedia")).toBeNull();
    expect(screen.queryByTestId("artist-links")).toBeNull();
  });
  it("credits an uploaded image as edited", () => {
    render({ ...open, image: manual, images: [manual] });
    expect(screen.getByText("Edited")).toBeTruthy();
  });
  it("picks an image and hides Wikipedia from the editor", async () => {
    render(open);
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Discogs", hidden: true }));
    await userEvent.click(
      screen.getByRole("checkbox", { name: "Show the Wikipedia summary", hidden: true }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.chooseArtistImage).toHaveBeenCalledWith("artist", "discogs"));
    expect(m.updateArtistWikipedia).toHaveBeenCalledWith("artist", true);
    expect(m.updateArtistBio).not.toHaveBeenCalled();
  });
  it("returns to the automatic order or no image", async () => {
    render(open);
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Automatic", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.chooseArtistImage).toHaveBeenCalledWith("artist", null));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    await userEvent.click(await screen.findByRole("radio", { name: "No image", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(m.chooseArtistImage).toHaveBeenCalledWith("artist", "none"));
  });
  it("shows the chosen upload's name and a preview, and a placeholder before one is chosen", async () => {
    render(open);
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    expect(await screen.findByText("No file chosen")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Upload image"), {
      target: { files: [new File(["x"], "portrait.png", { type: "image/png" })] },
    });
    expect(await screen.findByText("portrait.png")).toBeTruthy();
    expect(screen.getByText("Choose another")).toBeTruthy();
    expect(URL.createObjectURL).toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Upload image"), { target: { files: [] } });
    expect(await screen.findByText("No file chosen")).toBeTruthy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:preview");
  });
  it("lists each image as one labelled card, Your upload included", async () => {
    render({ ...open, images: [manual, discogs, commons] });
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    for (const name of ["Your upload", "Discogs", "Wikimedia Commons", "Automatic", "No image"]) {
      expect(await screen.findByRole("radio", { name, hidden: true })).toBeTruthy();
    }
  });
  it("pads the form and offers Cancel, which closes without saving", async () => {
    render(open);
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Discogs", hidden: true }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(m.chooseArtistImage).not.toHaveBeenCalled();
    expect(m.updateArtistBio).not.toHaveBeenCalled();
  });
  it("offers to replace an existing upload", async () => {
    render({ ...open, images: [manual, commons] });
    fireEvent.click(screen.getByRole("button", { name: "Edit artist" }));
    expect(await screen.findByLabelText("Replace upload")).toBeTruthy();
  });
});
