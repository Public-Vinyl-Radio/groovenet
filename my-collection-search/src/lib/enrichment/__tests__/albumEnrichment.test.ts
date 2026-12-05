import { describe, expect, it } from "vitest";
import type { Track } from "@/types/track";
import {
  applyAiResult,
  applyAppleMatch,
  applyAppleSearch,
  applyDiscogsVideos,
  applyYouTubeSearch,
  appleOption,
  chooseLink,
  durationMismatch,
  initialRows,
  markAiFailed,
  rowNeedsReview,
  rowSettled,
} from "../albumEnrichment";

const ALL = { llm: true, appleMusic: true, youtube: true, fetchAudio: false };
const LINKS = { llm: false, appleMusic: true, youtube: true, fetchAudio: false };
const GENRE = { id: "g", name: "Dub", slug: "dub", parent_id: null, parent_name: null };

const track = (id: string, title: string, extra: Partial<Track> = {}): Track =>
  ({
    track_id: id,
    title,
    artist: "Artist",
    track_genres: [],
    descriptors: [],
    notes: "",
    duration_seconds: 200,
    ...extra,
  }) as Track;
const TRACKS = [
  track("a", "First"),
  track("b", "Second", {
    apple_music_url: "https://am/b",
    youtube_url: "https://yt/b",
    notes: "kept",
  }),
];
const usage = { model_calls: 1, input_tokens: 0, output_tokens: 0, web_search_calls: 1 };

describe("initialRows", () => {
  it("starts from the track and marks existing links", () => {
    const rows = initialRows(TRACKS, ALL);
    expect(rows.a).toMatchObject({
      include: true,
      ai: "loading",
      apple: { confidence: "none", options: [], loading: true },
    });
    expect(rows.b.apple).toEqual({
      confidence: "existing",
      options: [{ url: "https://am/b", label: "Current link" }],
      loading: false,
    });
    expect(rows.b.draft.notes).toBe("kept");
    expect(initialRows(TRACKS, LINKS).a.ai).toBe("off");
    expect(initialRows([track("c", "C")], { ...LINKS, appleMusic: false }).c.apple.loading).toBe(
      false,
    );
  });
});

describe("applyAiResult", () => {
  it("fills ok tracks and flags unsure or missing ones", () => {
    const rows = applyAiResult(initialRows(TRACKS, ALL), {
      tracks: {
        a: { genres: [GENRE], descriptors: ["warm"], notes: "Dubby.", status: "ok" },
        b: { genres: [], descriptors: [], notes: "", status: "low_confidence" },
      },
      usage,
    });
    expect(rows.a.ai).toBe("done");
    expect(rows.a.draft).toMatchObject({ genres: [GENRE], descriptors: ["warm"], notes: "Dubby." });
    expect(rows.b.ai).toBe("unsure");
    expect(rows.b.draft.notes).toBe("kept");
  });

  it("keeps existing values where the suggestion is empty", () => {
    const rows = applyAiResult(initialRows(TRACKS, ALL), {
      tracks: { b: { genres: [], descriptors: [], notes: "", status: "ok" } },
      usage,
    });
    expect(rows.b.draft.notes).toBe("kept");
    expect(rows.a.ai).toBe("unsure");
  });

  it("marks every row failed", () => {
    expect(
      Object.values(markAiFailed(initialRows(TRACKS, ALL))).every((r) => r.ai === "error"),
    ).toBe(true);
  });
});

describe("Apple Music", () => {
  const albumTrack = { id: "s1", title: "First", url: "https://am/1", duration: 125_000 };

  it("labels an option with its duration", () => {
    expect(appleOption(albumTrack)).toMatchObject({
      url: "https://am/1",
      label: "First · 2:05",
      title: "First",
      duration: 125,
    });
    expect(
      appleOption({
        ...albumTrack,
        artist: "Artist",
        album: "LP",
        artwork: "https://a/{w}x{h}.jpg",
      }),
    ).toMatchObject({ artist: "Artist", album: "LP", thumbnail: "https://a/120x120.jpg" });
    expect(appleOption({ id: "x" })).toBeNull();
    expect(appleOption({ id: "y", url: "u" })).toMatchObject({ url: "u", label: "Untitled" });
  });

  it("pre-selects a match and leaves existing links alone", () => {
    const { rows, unmatched } = applyAppleMatch(initialRows(TRACKS, LINKS), {
      album: { id: "1", title: "Album", artist: "Artist" },
      matches: [
        { track_id: "a", result: albumTrack, confidence: "high" },
        { track_id: "b", result: albumTrack, confidence: "high" },
        { track_id: "gone", result: null, confidence: "none" },
      ],
      tracks: [albumTrack],
    });
    expect(unmatched).toEqual([]);
    expect(rows.a.draft.appleMusicUrl).toBe("https://am/1");
    expect(rows.a.apple).toMatchObject({ confidence: "high", loading: false });
    expect(rows.b.draft.appleMusicUrl).toBe("https://am/b");
  });

  it("sends unmatched tracks to a search, which pre-selects but flags", () => {
    const applied = applyAppleMatch(initialRows(TRACKS, LINKS), {
      album: null,
      matches: [{ track_id: "a", result: null, confidence: "none" }],
      tracks: [],
    });
    expect(applied.unmatched).toEqual(["a"]);
    expect(applied.rows.a.apple.loading).toBe(true);
    const searched = applyAppleSearch(applied.rows, "a", [albumTrack, albumTrack]);
    expect(searched.a.draft.appleMusicUrl).toBe("https://am/1");
    expect(searched.a.apple).toMatchObject({ confidence: "low", loading: false });
    expect(searched.a.apple.options).toHaveLength(1);
    expect(applyAppleSearch(applied.rows, "a", null).a.apple.confidence).toBe("none");
    expect(applyAppleSearch(applied.rows, "nope", [])).toBe(applied.rows);
  });
});

describe("YouTube", () => {
  const videos = [
    { uri: "https://yt/1", title: "Artist - First", duration: 201 },
    { uri: "https://yt/2", title: "Artist - Something Else", duration: "30" },
    { title: "no url" },
  ];

  it("pre-selects a confident Discogs video and searches for the rest", () => {
    const tracks = [...TRACKS, track("c", "Third", { duration_seconds: undefined })];
    const { rows, unmatched } = applyDiscogsVideos(initialRows(tracks, LINKS), tracks, videos);
    expect(rows.a.draft.youtubeUrl).toBe("https://yt/1");
    expect(rows.a.youtube).toMatchObject({ confidence: "high", loading: false });
    expect(rows.a.youtube.options).toHaveLength(2);
    expect(rows.b.youtube.confidence).toBe("existing");
    expect(unmatched).toEqual(["c"]);
    expect(rows.c.youtube).toMatchObject({ confidence: "none", loading: true });

    const searched = applyYouTubeSearch(rows, "c", [
      { title: "Third", channel: "Artist", url: "https://yt/3" },
      { title: "No url" },
    ]);
    expect(searched.c.draft.youtubeUrl).toBe("https://yt/3");
    expect(searched.c.youtube.confidence).toBe("low");
    expect(searched.c.youtube.options.map((o) => o.label)).toContain("Third · Artist");
  });

  it("keeps a Discogs guess when the search runs", () => {
    const tracks = [track("a", "First Song", { duration_seconds: 500 })];
    const { rows, unmatched } = applyDiscogsVideos(initialRows(tracks, LINKS), tracks, [
      { url: "https://yt/g", title: "First Song Live", duration: 30 },
    ]);
    expect(unmatched).toEqual(["a"]);
    expect(rows.a.youtube.confidence).toBe("low");
    const searched = applyYouTubeSearch(rows, "a", [{ title: "x", url: "https://yt/other" }]);
    expect(searched.a.draft.youtubeUrl).toBe("https://yt/g");
    expect(applyYouTubeSearch(rows, "a", null).a.youtube.confidence).toBe("low");
    const none = applyYouTubeSearch(initialRows(tracks, LINKS), "a", null);
    expect(none.a.youtube.confidence).toBe("none");
    expect(applyYouTubeSearch(rows, "nope", [])).toBe(rows);
  });
});

describe("rowNeedsReview and chooseLink", () => {
  it("flags only what needs a decision", () => {
    const rows = initialRows(TRACKS, ALL);
    expect(rowNeedsReview(rows.b, LINKS)).toBe(false);
    expect(rowNeedsReview(rows.a, LINKS)).toBe(true);
    expect(rowNeedsReview({ ...rows.a, include: false }, LINKS)).toBe(false);
    expect(rowNeedsReview({ ...rows.b, ai: "unsure" }, ALL)).toBe(true);
    expect(
      rowNeedsReview(
        { ...rows.b, ai: "unsure", draft: { ...rows.b.draft, llmInclude: false } },
        ALL,
      ),
    ).toBe(false);
    const youtubeOnly = { ...rows.a, draft: { ...rows.a.draft, appleMusicInclude: false } };
    expect(rowNeedsReview(youtubeOnly, LINKS)).toBe(true);
    expect(
      rowNeedsReview(
        { ...youtubeOnly, draft: { ...youtubeOnly.draft, youtubeInclude: false } },
        LINKS,
      ),
    ).toBe(false);
  });

  it("records the owner's pick, or None as excluding the link", () => {
    const rows = initialRows(TRACKS, LINKS);
    const picked = chooseLink(rows, "a", "apple", "https://am/x");
    expect(picked.a.draft).toMatchObject({
      appleMusicUrl: "https://am/x",
      appleMusicInclude: true,
    });
    expect(picked.a.apple.confidence).toBe("high");
    const none = chooseLink(rows, "a", "youtube", "");
    expect(none.a.draft.youtubeInclude).toBe(false);
    expect(none.a.youtube.confidence).toBe("existing");
    expect(chooseLink(rows, "nope", "apple", "x")).toBe(rows);
  });
});

describe("sparse data (#1390)", () => {
  it("starts a track with no genres, descriptors or notes empty", () => {
    const bare = { track_id: "x", title: "X", artist: "A" } as Track;
    expect(initialRows([bare], LINKS).x.draft).toMatchObject({
      genres: [],
      descriptors: [],
      notes: "",
    });
  });

  it("matches nothing for no tracks, and labels untitled videos by URL", () => {
    expect(applyDiscogsVideos({}, [], [{ uri: "https://yt/1" }])).toEqual({
      rows: {},
      unmatched: [],
    });
    const tracks = [track("a", "First")];
    const { rows } = applyDiscogsVideos(initialRows(tracks, LINKS), tracks, [
      { url: "https://yt/u" },
      { url: "https://yt/v", title: "Artist - Other", duration: "n/a" },
    ]);
    expect(rows.a.youtube.options.map((o) => o.label)).toEqual([
      "Discogs: https://yt/u",
      "Discogs: Artist - Other",
    ]);
  });
});

describe("YouTube option details", () => {
  it("keeps thumbnail, channel, album and duration from a search", () => {
    const tracks = [track("a", "First")];
    const rows = applyYouTubeSearch(initialRows(tracks, LINKS), "a", [
      {
        title: "First",
        channel: "Artist - Topic",
        url: "https://yt/1",
        thumbnail: "https://i/1.jpg",
        album: "LP",
        duration: 201,
      },
    ]);
    expect(rows.a.youtube.options[0]).toEqual({
      url: "https://yt/1",
      label: "First · Artist - Topic",
      title: "First",
      channel: "Artist - Topic",
      thumbnail: "https://i/1.jpg",
      source: "search",
      album: "LP",
      duration: 201,
    });
  });

  it("marks Discogs videos with their source and duration", () => {
    const tracks = [track("a", "First", { duration_seconds: 500 })];
    const { rows } = applyDiscogsVideos(initialRows(tracks, LINKS), tracks, [
      { url: "https://yt/g", title: "First Live", duration: 30 },
      { url: "https://yt/h" },
    ]);
    expect(rows.a.youtube.options).toEqual([
      expect.objectContaining({
        url: "https://yt/g",
        title: "First Live",
        source: "discogs",
        duration: 30,
      }),
      expect.objectContaining({ url: "https://yt/h", title: "https://yt/h", duration: undefined }),
    ]);
  });

  it("flags a duration more than 10% off the track's", () => {
    expect(durationMismatch(200, 200)).toBe(false);
    expect(durationMismatch(219, 200)).toBe(false);
    expect(durationMismatch(222, 200)).toBe(true);
    expect(durationMismatch(150, 200)).toBe(true);
    expect(durationMismatch(undefined, 200)).toBe(false);
    expect(durationMismatch(200, null)).toBe(false);
  });
});

describe("the owner's own search", () => {
  const tracks = [track("a", "First", { duration_seconds: 500 })];

  it("replaces a YouTube guess with the top result and re-includes the link", () => {
    const { rows } = applyDiscogsVideos(initialRows(tracks, LINKS), tracks, [
      { url: "https://yt/g", title: "First Live", duration: 30 },
    ]);
    const excluded = {
      ...rows,
      a: { ...rows.a, draft: { ...rows.a.draft, youtubeInclude: false } },
    };
    const results = [{ title: "Mine", url: "https://yt/mine" }];
    expect(applyYouTubeSearch(excluded, "a", results).a.draft.youtubeUrl).toBe("https://yt/g");
    const searched = applyYouTubeSearch(excluded, "a", results, true);
    expect(searched.a.draft).toMatchObject({ youtubeUrl: "https://yt/mine", youtubeInclude: true });
    // Nothing found leaves the include flag alone.
    expect(applyYouTubeSearch(excluded, "a", [], true).a.draft.youtubeInclude).toBe(false);
  });

  it("re-includes an Apple Music link when its search finds something", () => {
    const rows = initialRows(tracks, LINKS);
    const excluded = {
      ...rows,
      a: { ...rows.a, draft: { ...rows.a.draft, appleMusicInclude: false } },
    };
    const result = { id: "s", title: "Mine", url: "https://am/mine" };
    expect(applyAppleSearch(excluded, "a", [result]).a.draft.appleMusicInclude).toBe(false);
    expect(applyAppleSearch(excluded, "a", [result], true).a.draft).toMatchObject({
      appleMusicUrl: "https://am/mine",
      appleMusicInclude: true,
    });
    expect(applyAppleSearch(excluded, "a", [], true).a.draft.appleMusicInclude).toBe(false);
  });
});

describe("rowSettled", () => {
  const tracks = [track("a", "First")];
  const settled = () => {
    const row = initialRows(tracks, LINKS).a;
    return {
      ...row,
      apple: { ...row.apple, confidence: "high" as const, loading: false },
      youtube: { ...row.youtube, confidence: "high" as const, loading: false },
    };
  };

  it("is true for an included, confident row with nothing loading", () => {
    expect(rowSettled(settled(), LINKS)).toBe(true);
  });

  it("is false when excluded, loading, or in need of a check", () => {
    expect(rowSettled({ ...settled(), include: false }, LINKS)).toBe(false);
    expect(rowSettled({ ...settled(), ai: "loading" }, LINKS)).toBe(false);
    const row = settled();
    expect(rowSettled({ ...row, apple: { ...row.apple, loading: true } }, LINKS)).toBe(false);
    expect(rowSettled({ ...row, youtube: { ...row.youtube, loading: true } }, LINKS)).toBe(false);
    expect(rowSettled({ ...row, youtube: { ...row.youtube, confidence: "low" } }, LINKS)).toBe(
      false,
    );
  });
});
