import { ownedAlbumSql } from "../albumOwnershipSql";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_OWNERSHIP_FILTER,
  isAlbumOwnership,
  isDefaultOwnershipFilter,
  ownershipChipLabel,
  ownershipFilterSql,
  parseOwnershipFilter,
  toggleOwnership,
} from "../albumOwnership";

describe("album ownership (#1384)", () => {
  it("knows the three ownerships", () => {
    expect(isAlbumOwnership("wanted")).toBe(true);
    expect(isAlbumOwnership("sold")).toBe(false);
    expect(isAlbumOwnership(1)).toBe(false);
  });

  it("parses comma-separated and repeated values, in a fixed order", () => {
    expect(parseOwnershipFilter([])).toEqual({ ownership: null, invalid: [] });
    expect(parseOwnershipFilter([" "])).toEqual({ ownership: null, invalid: [] });
    expect(parseOwnershipFilter(["passed,Owned", "owned"])).toEqual({
      ownership: ["owned", "passed"],
      invalid: [],
    });
    expect(parseOwnershipFilter(["wanted,sold"])).toEqual({
      ownership: ["wanted"],
      invalid: ["sold"],
    });
  });

  it("recognises the default set", () => {
    expect(isDefaultOwnershipFilter(["wanted", "owned"])).toBe(true);
    expect(isDefaultOwnershipFilter(["owned"])).toBe(false);
    expect(isDefaultOwnershipFilter(["owned", "wanted", "passed"])).toBe(false);
    expect(DEFAULT_OWNERSHIP_FILTER).toEqual(["owned", "wanted"]);
  });

  it("writes the filter as SQL over the closed set only", () => {
    expect(ownedAlbumSql()).toBe("a.ownership = 'owned'");
    expect(ownershipFilterSql("a", ["owned", "wanted", "passed"])).toBeNull();
    expect(ownershipFilterSql("x", ["owned"])).toBe("x.ownership = 'owned'");
    expect(ownershipFilterSql("a", ["wanted", "owned"])).toBe("a.ownership IN ('owned', 'wanted')");
    expect(ownershipFilterSql("a", ["passed"])).toBe("a.ownership IN ('passed')");
    expect(ownershipFilterSql("a", [])).toBe("false");
    expect(ownershipFilterSql("a", ["x'); DROP" as never])).toBe("false");
  });

  it("toggles one ownership, in order, never down to none", () => {
    expect(toggleOwnership(["owned", "wanted"], "passed")).toEqual(["owned", "wanted", "passed"]);
    expect(toggleOwnership(["passed", "owned"], "wanted")).toEqual(["owned", "wanted", "passed"]);
    expect(toggleOwnership(["owned", "wanted"], "owned")).toEqual(["wanted"]);
    expect(toggleOwnership(["wanted"], "wanted")).toEqual(["wanted"]);
  });

  it("names a filter for its chip", () => {
    expect(ownershipChipLabel(["wanted"])).toBe("Wanted");
    expect(ownershipChipLabel(["passed", "owned"])).toBe("Owned + passed");
    expect(ownershipChipLabel(["owned", "wanted", "passed"])).toBe("All ownership");
  });
});
