import type { TrackSearchMode } from "@/api-contract/schemas";
import type { FilterChip } from "@/components/FilterChips";

export const SEARCH_MODE_ITEMS: { value: TrackSearchMode; label: string }[] = [
  { value: "lexical", label: "Keyword" },
  { value: "hybrid", label: "Hybrid" },
  { value: "semantic", label: "Semantic" },
];

export function isTrackSearchMode(value: string | null | undefined): value is TrackSearchMode {
  return SEARCH_MODE_ITEMS.some((item) => item.value === value);
}

/** The chip for a non-default search mode (#1419); × goes back to Keyword. */
export const MODE_CHIP_KEY = "search-mode";

/** "Mode: Semantic", or nothing for Keyword. */
export function searchModeChips(mode: TrackSearchMode): FilterChip[] {
  if (mode === "lexical") return [];
  const label = SEARCH_MODE_ITEMS.find((item) => item.value === mode)?.label ?? mode;
  return [{ key: MODE_CHIP_KEY, label: `Mode: ${label}`, active: true }];
}
