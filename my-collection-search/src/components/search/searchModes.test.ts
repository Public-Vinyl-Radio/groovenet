import { describe, expect, it } from "vitest";
import { MODE_CHIP_KEY, isTrackSearchMode, searchModeChips } from "./searchModes";

describe("isTrackSearchMode", () => {
  it("accepts only the three modes", () => {
    expect(isTrackSearchMode("hybrid")).toBe(true);
    expect(isTrackSearchMode("vibes")).toBe(false);
    expect(isTrackSearchMode(null)).toBe(false);
  });
});

describe("searchModeChips (#1419)", () => {
  it("names a non-default mode and leaves Keyword out", () => {
    expect(searchModeChips("lexical")).toEqual([]);
    expect(searchModeChips("semantic")).toEqual([
      { key: MODE_CHIP_KEY, label: "Mode: Semantic", active: true },
    ]);
    expect(searchModeChips("vibes" as never)[0].label).toBe("Mode: vibes");
  });
});
