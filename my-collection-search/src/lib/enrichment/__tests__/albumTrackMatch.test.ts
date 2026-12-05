import { describe, expect, it } from "vitest";
import {
  matchTracks,
  normaliseTitle,
  parseDurationText,
  titleSimilarity,
  videoTrackTitle,
} from "../albumTrackMatch";

describe("normaliseTitle", () => {
  it("drops edition notes, featured credits, accents and punctuation", () => {
    expect(normaliseTitle("Café Olé (Remastered 2011)")).toBe("cafe ole");
    expect(normaliseTitle("Song [Bonus Track]")).toBe("song");
    expect(normaliseTitle("Rock & Roll feat. Someone")).toBe("rock and roll");
    expect(normaliseTitle("Track - 2009 Remaster")).toBe("track");
  });
});

describe("titleSimilarity", () => {
  it("scores equal, contained and overlapping titles", () => {
    expect(titleSimilarity("Song (Remastered)", "song")).toBe(1);
    expect(titleSimilarity("Song", "Song Part Two")).toBe(0.8);
    expect(titleSimilarity("Blue Night Drive", "Red Night Drive")).toBe(0.5);
    expect(titleSimilarity("", "x")).toBe(0);
  });
});

describe("matchTracks", () => {
  const tracks = [
    { index: 0, title: "Intro", durationSeconds: 60 },
    { index: 1, title: "Main Theme", durationSeconds: 300 },
    { index: 2, title: "Outro", durationSeconds: null },
  ];

  it("pre-selects titles confirmed by position or duration", () => {
    const out = matchTracks(tracks, [
      { index: 0, title: "Intro", durationSeconds: 61 },
      { index: 1, title: "Main Theme (Remastered)", durationSeconds: 302 },
      { index: 2, title: "Outro", durationSeconds: 90 },
    ]);
    expect(out).toEqual([
      { candidate: 0, confidence: "high" },
      { candidate: 1, confidence: "high" },
      { candidate: 2, confidence: "high" },
    ]);
  });

  it("flags a title match the duration contradicts", () => {
    const out = matchTracks(
      [{ index: 0, title: "Song", durationSeconds: 200 }],
      [{ index: 4, title: "Song", durationSeconds: 400 }],
    );
    expect(out[0]).toEqual({ candidate: 0, confidence: "low" });
  });

  it("trusts an exact title with nothing to contradict it", () => {
    const out = matchTracks([{ index: 0, title: "Song" }], [{ index: null, title: "Song" }]);
    expect(out[0].confidence).toBe("high");
  });

  it("flags a partial title and leaves unrelated tracks unmatched", () => {
    const out = matchTracks(
      [
        { index: 0, title: "Blue Night Drive" },
        { index: 1, title: "Nothing Alike" },
      ],
      [{ index: 3, title: "Red Night Drive" }],
    );
    expect(out[0]).toEqual({ candidate: 0, confidence: "low" });
    expect(out[1]).toEqual({ candidate: null, confidence: "none" });
  });

  it("gives each candidate to one track only", () => {
    const out = matchTracks(
      [
        { index: 0, title: "Song" },
        { index: 1, title: "Song" },
      ],
      [{ index: 1, title: "Song" }],
    );
    expect(out[1].candidate).toBe(0);
    expect(out[0].candidate).toBeNull();
  });
});

describe("videoTrackTitle", () => {
  it("strips a leading artist", () => {
    expect(videoTrackTitle("The Artist - Song Title", "Artist")).toBe("Song Title");
    expect(videoTrackTitle("Artist – Song - Live", "Artist")).toBe("Song - Live");
  });
  it("keeps titles without an artist prefix", () => {
    expect(videoTrackTitle("Song Title", "Artist")).toBe("Song Title");
    expect(videoTrackTitle("Other - Song", "Artist")).toBe("Other - Song");
  });
});

describe("parseDurationText", () => {
  it("parses minutes and hours", () => {
    expect(parseDurationText("4:05")).toBe(245);
    expect(parseDurationText("1:02:03")).toBe(3723);
  });
  it("rejects anything else", () => {
    expect(parseDurationText(null)).toBeNull();
    expect(parseDurationText("245")).toBeNull();
    expect(parseDurationText("4:xx")).toBeNull();
  });
});

describe("matchTracks ties (#1390)", () => {
  it("breaks equal scores by track, then by candidate order", () => {
    const out = matchTracks(
      [
        { index: 5, title: "Song" },
        { index: 6, title: "Song" },
      ],
      [
        { index: null, title: "Song" },
        { index: null, title: "Song" },
      ],
    );
    expect(out.map((m) => m.candidate)).toEqual([0, 1]);
  });
});
