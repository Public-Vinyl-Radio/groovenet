// @vitest-environment jsdom
import React from "react";
import { expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import AlbumForm, { type AlbumFormData } from "./AlbumForm";

it("keeps source entry for album creation and replaces it with the taxonomy editor when editing", () => {
  const value: AlbumFormData = {
    title: "Album",
    artist: "Artist",
    year: "",
    original_year: "",
    genres: ["Jazz"],
    styles: ["Fusion"],
    album_notes: "",
    album_rating: 0,
    purchase_price: "",
    condition: "",
    label: "",
    catalog_number: "",
    country: "",
    format: "",
    library_identifier: "",
  };
  const { rerender } = renderWithProviders(<AlbumForm value={value} onChange={vi.fn()} />);
  expect((screen.getByDisplayValue("Jazz") as HTMLInputElement).value).toBe("Jazz");
  expect((screen.getByDisplayValue("Fusion") as HTMLInputElement).value).toBe("Fusion");
  rerender(
    <AlbumForm value={value} onChange={vi.fn()} taxonomyEditor={<div>Album replacements</div>} />,
  );
  expect(screen.queryByDisplayValue("Jazz")).toBeNull();
  expect(screen.getByText("Album replacements")).toBeTruthy();
});

const blank: AlbumFormData = {
  title: "Time Out",
  artist: "The Dave Brubeck Quartet",
  year: "2024",
  original_year: "",
  genres: [],
  styles: [],
  album_notes: "",
  album_rating: 0,
  purchase_price: "",
  condition: "",
  label: "",
  catalog_number: "",
  country: "",
  format: "",
  library_identifier: "",
};

it("offers the original year apart from the pressing year, the master's as its placeholder (#1338)", async () => {
  const onChange = vi.fn();
  const { user } = renderWithProviders(
    <AlbumForm value={blank} onChange={onChange} masterYear={1959} />,
  );
  expect(screen.getByText("Pressing year")).toBeTruthy();
  const original = screen.getByLabelText("Original year") as HTMLInputElement;
  expect(original.placeholder).toBe("1959");
  expect(screen.getByText("Empty uses the Discogs master year, 1959.")).toBeTruthy();

  await user.type(original, "7");
  expect(onChange).toHaveBeenLastCalledWith({ ...blank, original_year: "7" });
});

it("hides the shelf code when editing a non-owned album", () => {
  renderWithProviders(<AlbumForm value={blank} onChange={vi.fn()} owned={false} />);
  expect(screen.queryByText("Library Identifier")).toBeNull();
});

it("lets an owner assign a shelf code", async () => {
  const onChange = vi.fn();
  const { user } = renderWithProviders(<AlbumForm value={blank} onChange={onChange} />);
  await user.type(screen.getByPlaceholderText("LP001"), "L");
  expect(onChange).toHaveBeenCalledWith({ ...blank, library_identifier: "L" });
});

it("explains the original year when there is no master year", () => {
  renderWithProviders(<AlbumForm value={blank} onChange={vi.fn()} />);
  expect((screen.getByLabelText("Original year") as HTMLInputElement).placeholder).toBe(
    "Same as pressing",
  );
  expect(screen.getByText("When the music first came out, for a reissue.")).toBeTruthy();
});
