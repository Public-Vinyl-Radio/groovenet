import { describe, expect, it } from "vitest";
import { defaultShadowId, resolveShadows, shadowIds } from "./shadows";

describe("shadows", () => {
  it("defaults to on, the first choice", () => {
    expect(defaultShadowId).toBe("on");
    expect(shadowIds[0]).toBe(defaultShadowId);
  });

  it("resolves a known id and falls back for anything else, null included", () => {
    expect(resolveShadows("off")).toBe("off");
    expect(resolveShadows("on")).toBe("on");
    expect(resolveShadows(null)).toBe("on");
    expect(resolveShadows("blur")).toBe("on");
  });
});
