import { describe, expect, it } from "vitest";
import { ALBUM_OWNERSHIPS, albumOwnershipSchema } from "./ownership.js";

describe("album ownership (#1384)", () => {
  it("is owned, wanted or passed, and nothing else", () => {
    expect(ALBUM_OWNERSHIPS).toEqual(["owned", "wanted", "passed"]);
    for (const value of ALBUM_OWNERSHIPS) expect(albumOwnershipSchema.parse(value)).toBe(value);
    expect(albumOwnershipSchema.safeParse("borrowed").success).toBe(false);
  });
});
