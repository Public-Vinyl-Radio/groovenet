// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import HeaderMenu from "@/components/layout/HeaderMenu";
import {
  ALBUM_PRICE_SORT_OPTIONS,
  ALBUM_SORT_OPTIONS,
  albumSortEntry,
  albumSortOption,
  albumSortOptions,
} from "./AlbumSortMenu";

function SortMenu(props: { value: string; onChange: (sort: string) => void; withPrice?: boolean }) {
  return (
    <HeaderMenu
      label="Albums actions"
      entries={[albumSortEntry(props.value, props.onChange, props.withPrice)]}
    />
  );
}

describe("AlbumSortMenu (#751)", () => {
  it("labels the options in sentence case", () => {
    expect(ALBUM_SORT_OPTIONS.map((o) => o.label)).toEqual([
      "Recently added",
      "Newest in Discogs",
      "Oldest in Discogs",
      "Newest releases",
      "Oldest releases",
      "Title A–Z",
      "Highest rated",
    ]);
  });

  it("falls back to the default option for an unknown sort", () => {
    expect(albumSortOption("bogus").label).toBe("Recently added");
    expect(albumSortOption("year:asc").label).toBe("Oldest releases");
  });

  it("is the Sort by radio group in the header ⋯ menu (#1419)", async () => {
    const onChange = vi.fn();
    const { user } = renderWithProviders(<SortMenu value="created_at:desc" onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(ALBUM_SORT_OPTIONS.length);
    expect(
      screen.getByRole("menuitemradio", { name: "Recently added" }).getAttribute("aria-checked"),
    ).toBe("true");
    await user.click(screen.getByRole("menuitemradio", { name: "Oldest releases" }));
    expect(onChange).toHaveBeenCalledWith("year:asc");
  });

  it("checks the default for an unknown sort", () => {
    expect(albumSortEntry("bogus", vi.fn()).value).toBe("created_at:desc");
  });

  it("offers the two Discogs price sorts only while wanted albums are listed (#1396)", async () => {
    expect(albumSortOptions(false)).toHaveLength(7);
    expect(albumSortOptions(true).slice(7)).toEqual([...ALBUM_PRICE_SORT_OPTIONS]);
    expect(albumSortOption("lowest_price:asc").label).toBe("Lowest price");
    expect(albumSortOption("num_for_sale:desc").label).toBe("Most for sale");

    const onChange = vi.fn();
    const { user } = renderWithProviders(
      <SortMenu value="created_at:desc" onChange={onChange} withPrice />,
    );
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(9);
    await user.click(screen.getByRole("menuitemradio", { name: "Lowest price" }));
    expect(onChange).toHaveBeenCalledWith("lowest_price:asc");
  });

  it("leaves them out without wanted albums", async () => {
    const { user } = renderWithProviders(<SortMenu value="created_at:desc" onChange={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Albums actions" }));
    await screen.findAllByRole("menuitemradio");
    expect(screen.queryByRole("menuitemradio", { name: "Lowest price" })).toBeNull();
  });
});
