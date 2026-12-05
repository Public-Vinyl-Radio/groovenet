import { describe, expect, it } from "vitest";
import {
  decodeHtmlEntities,
  parseIsoDuration,
  parseTopicAlbum,
  youtubeThumbnail,
  youtubeVideoId,
} from "../youtubeVideo";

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

describe("decodeHtmlEntities", () => {
  it("undoes the escaping the Data API applies to snippet text", () => {
    expect(decodeHtmlEntities("Orlando Julius &amp; His Modern Aces")).toBe(
      "Orlando Julius & His Modern Aces",
    );
    expect(decodeHtmlEntities("It&#39;s &quot;Solo&quot; &lt;Hit&gt; &#x26; &apos;x&apos;")).toBe(
      `It's "Solo" <Hit> & 'x'`,
    );
    expect(decodeHtmlEntities("plain")).toBe("plain");
  });
});

describe("youtubeVideoId", () => {
  it("reads the id from watch, short and embed URLs", () => {
    expect(youtubeVideoId("https://www.youtube.com/watch?v=abcdefghijk")).toBe("abcdefghijk");
    expect(youtubeVideoId("https://youtube.com/watch?list=x&v=abcdefghijk&t=1")).toBe(
      "abcdefghijk",
    );
    expect(youtubeVideoId("https://youtu.be/abcdefghijk")).toBe("abcdefghijk");
    expect(youtubeVideoId("https://m.youtube.com/embed/abcdefghijk")).toBe("abcdefghijk");
  });

  it("is undefined for other URLs", () => {
    expect(youtubeVideoId("https://example.com/watch?v=abcdefghijk")).toBeUndefined();
    expect(youtubeVideoId("")).toBeUndefined();
    expect(youtubeVideoId(null)).toBeUndefined();
  });

  it("builds the static thumbnail URL", () => {
    expect(youtubeThumbnail("https://youtu.be/abcdefghijk")).toBe(
      "https://i.ytimg.com/vi/abcdefghijk/default.jpg",
    );
    expect(youtubeThumbnail("https://example.com")).toBeUndefined();
  });
});
