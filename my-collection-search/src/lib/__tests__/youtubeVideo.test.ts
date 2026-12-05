import { describe, expect, it } from "vitest";
import { parseIsoDuration, parseTopicAlbum } from "../youtubeVideo";

describe("parseTopicAlbum", () => {
  it("reads the album from a line-broken Topic description", () => {
    const description =
      "Provided to YouTube by Tommy Boy\n\nPlanet Rock · Afrika Bambaataa & Soulsonic Force\n\nPlanet Rock - The Album\n\n℗ 1986 Tommy Boy Music\n\nReleased on: 1986-01-01";
    expect(parseTopicAlbum(description)).toBe("Planet Rock - The Album");
  });

  it("reads the album from a flattened snippet", () => {
    expect(
      parseTopicAlbum(
        "Provided to YouTube by Soul Jazz Records Sunny · Los Destellos · Constelación · ℗ 1970 Soul Jazz",
      ),
    ).toBe("Constelación");
  });

  it("is undefined for ordinary descriptions, truncated snippets and missing text", () => {
    expect(parseTopicAlbum("Official video of the single. Subscribe!")).toBeUndefined();
    expect(parseTopicAlbum("Provided to YouTube by Tommy Boy\n\nPlanet Rock · Afrika")).toBe(
      undefined,
    );
    expect(parseTopicAlbum("Provided to YouTube by Label ℗ 2020")).toBeUndefined();
    expect(parseTopicAlbum("")).toBeUndefined();
    expect(parseTopicAlbum(undefined)).toBeUndefined();
  });
});

describe("parseIsoDuration", () => {
  it("converts ISO 8601 durations to seconds", () => {
    expect(parseIsoDuration("PT4M13S")).toBe(253);
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT45S")).toBe(45);
    expect(parseIsoDuration("PT10M")).toBe(600);
    expect(parseIsoDuration("P1DT1H")).toBe(90000);
  });

  it("is undefined for live, malformed or missing values", () => {
    expect(parseIsoDuration("P0D")).toBeUndefined();
    expect(parseIsoDuration("4:13")).toBeUndefined();
    expect(parseIsoDuration(undefined)).toBeUndefined();
  });
});
