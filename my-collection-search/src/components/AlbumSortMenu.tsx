"use client";

import type { HeaderMenuRadioGroup } from "@/components/layout/HeaderMenu";

export const DEFAULT_ALBUM_SORT = "created_at:desc";

export const ALBUM_SORT_OPTIONS = [
  { value: "created_at:desc", label: "Recently added" },
  { value: "date_added:desc", label: "Newest in Discogs" },
  { value: "date_added:asc", label: "Oldest in Discogs" },
  { value: "year:desc", label: "Newest releases" },
  { value: "year:asc", label: "Oldest releases" },
  { value: "title:asc", label: "Title A–Z" },
  { value: "album_rating:desc", label: "Highest rated" },
] as const;

/** Discogs price sorts (#1396): offered only while the ownership filter includes wanted albums. */
export const ALBUM_PRICE_SORT_OPTIONS = [
  { value: "lowest_price:asc", label: "Lowest price" },
  { value: "num_for_sale:desc", label: "Most for sale" },
] as const;

/** The options to offer: the price sorts join in when wanted albums are listed. */
export const albumSortOptions = (withPrice: boolean) =>
  withPrice ? [...ALBUM_SORT_OPTIONS, ...ALBUM_PRICE_SORT_OPTIONS] : [...ALBUM_SORT_OPTIONS];

/** The option for a sort value (a price sort too); an unknown one is the default. */
export const albumSortOption = (value: string) =>
  albumSortOptions(true).find((opt) => opt.value === value) ?? ALBUM_SORT_OPTIONS[0];

/**
 * Sort by, as the Albums header ⋯ menu's radio group (#1419). The SORT button
 * left the search row with the inline search; phones sort from the filters modal.
 */
export function albumSortEntry(
  value: string,
  onChange: (sort: string) => void,
  withPrice = false,
): HeaderMenuRadioGroup {
  return {
    type: "radio",
    label: "Sort by",
    value: albumSortOption(value).value,
    options: albumSortOptions(withPrice),
    onChange,
  };
}
