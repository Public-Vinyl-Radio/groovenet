import { describe, expect, it } from "vitest";
import { aacFallbackOf } from "./jobFallback";

describe("aacFallbackOf", () => {
  it.each([undefined, null, "text", 3, {}, { fallback: "flac" }])("is null for %j", (result) => {
    expect(aacFallbackOf(result)).toBeNull();
  });

  it("reads a wrapper sign-out", () => {
    expect(aacFallbackOf({ fallback: "aac", fallback_reason: "wrapper_signed_out" })).toEqual({
      reason: "wrapper_signed_out",
    });
  });

  it.each([["download_error"], ["something-new"], [undefined]])(
    "reads %s as a download error",
    (reason) => {
      expect(aacFallbackOf({ fallback: "aac", fallback_reason: reason })).toEqual({
        reason: "download_error",
      });
    },
  );
});
