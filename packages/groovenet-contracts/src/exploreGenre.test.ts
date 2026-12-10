import { describe, expect, it } from "vitest";
import {
  exploreBuildRequestSchema,
  exploreJsonSchemas,
  exploreQuerySchema,
  exploreResponseSchema,
  exploreWantRequestSchema,
  exploreWeightsSchema,
} from "./exploreGenre.js";

describe("Explore contracts (#1438)", () => {
  it("takes a genre or a style, never both or neither", () => {
    expect(exploreQuerySchema.parse({ genre: "afrobeat", limit: "12" })).toEqual({
      genre: "afrobeat",
      limit: 12,
    });
    expect(exploreQuerySchema.safeParse({ genre: "a", style: "b" }).success).toBe(false);
    expect(exploreQuerySchema.safeParse({}).success).toBe(false);
    expect(
      exploreBuildRequestSchema.parse({ style: "Afrobeat", wait: true, request_cap: 30 }),
    ).toEqual({
      style: "Afrobeat",
      wait: true,
      request_cap: 30,
    });
    expect(exploreBuildRequestSchema.safeParse({ style: "A", extra: 1 }).success).toBe(false);
  });

  it("needs a master or a release to want", () => {
    expect(exploreWantRequestSchema.safeParse({ topic: "A", master_id: 1 }).success).toBe(true);
    expect(exploreWantRequestSchema.safeParse({ topic: "A" }).success).toBe(false);
  });

  it("bounds weights and describes the response", () => {
    expect(
      exploreWeightsSchema.safeParse({ affinity: 0.4, significance: 0.3, fit: 0.2, novelty: 0.1 })
        .success,
    ).toBe(true);
    expect(
      exploreWeightsSchema.safeParse({ affinity: -1, significance: 0, fit: 0, novelty: 0 }).success,
    ).toBe(false);
    const empty = {
      topic: "Afrobeat",
      genre: null,
      styles: ["Afrobeat"],
      state: "not_built",
      picks: [],
      total: 0,
      offset: 0,
      limit: 24,
      has_more: false,
      excluded: { owned: 0, wanted: 0, passed: 0, dismissed: 0, already_have: 0, ignored: 0 },
      build: null,
      building: null,
      weights: { affinity: 0.4, significance: 0.3, fit: 0.2, novelty: 0.1 },
    };
    expect(exploreResponseSchema.parse(empty)).toEqual(empty);
    expect(Object.keys(exploreJsonSchemas)).toEqual([
      "ExploreResponse",
      "ExploreBuildRequest",
      "ExploreWantRequest",
    ]);
  });
});
