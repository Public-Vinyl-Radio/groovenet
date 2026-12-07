import { describe, expect, it } from "vitest";
import {
  WANTLIST_ADD_OUTCOMES,
  WANTLIST_REMOVE_OUTCOMES,
  wantlistAddRequestSchema,
  wantlistAddResponseSchema,
  wantlistJsonSchemas,
  wantlistReleaseIdSchema,
  wantlistRemoveParamsSchema,
  wantlistRemoveResponseSchema,
} from "./wantlist.js";

describe("wantlist contracts (#1416)", () => {
  it("accepts a Discogs release id and nothing that could escape a path", () => {
    expect(wantlistReleaseIdSchema.parse("249504")).toBe("249504");
    for (const bad of ["", "0", "012", "12a", "../1", "1 2", "-5"]) {
      expect(wantlistReleaseIdSchema.safeParse(bad).success).toBe(false);
    }
    expect(wantlistRemoveParamsSchema.parse({ releaseId: "7" })).toEqual({ releaseId: "7" });
  });

  it("takes optional, trimmed, bounded notes on an add", () => {
    expect(wantlistAddRequestSchema.parse({ release_id: "7" })).toEqual({ release_id: "7" });
    expect(wantlistAddRequestSchema.parse({ release_id: "7", notes: "  first press  " })).toEqual({
      release_id: "7",
      notes: "first press",
    });
    expect(
      wantlistAddRequestSchema.safeParse({ release_id: "7", notes: "x".repeat(4001) }).success,
    ).toBe(false);
    expect(wantlistAddRequestSchema.safeParse({ notes: "x" }).success).toBe(false);
  });

  it("answers an add with its outcome, ownership and the reason it was not imported", () => {
    expect(WANTLIST_ADD_OUTCOMES).toEqual(["added", "restored", "unchanged", "not_imported"]);
    const ok = { release_id: "7", outcome: "added", ownership: "wanted", error: null };
    expect(wantlistAddResponseSchema.parse(ok)).toEqual(ok);
    const late = { ...ok, outcome: "not_imported", ownership: null, error: "boom" };
    expect(wantlistAddResponseSchema.parse(late)).toEqual(late);
    expect(wantlistAddResponseSchema.safeParse({ ...ok, outcome: "done" }).success).toBe(false);
  });

  it("answers a remove with its outcome and ownership", () => {
    expect(WANTLIST_REMOVE_OUTCOMES).toEqual(["removed", "unchanged"]);
    const body = { release_id: "7", outcome: "removed", ownership: "passed" };
    expect(wantlistRemoveResponseSchema.parse(body)).toEqual(body);
    expect(
      wantlistRemoveResponseSchema.parse({ ...body, outcome: "unchanged", ownership: null })
        .ownership,
    ).toBeNull();
    expect(wantlistRemoveResponseSchema.safeParse({ ...body, outcome: "added" }).success).toBe(
      false,
    );
  });

  it("exports JSON schemas for the OpenAPI components", () => {
    expect(Object.keys(wantlistJsonSchemas)).toEqual([
      "WantlistAddRequest",
      "WantlistAddResponse",
      "WantlistRemoveResponse",
    ]);
  });
});
