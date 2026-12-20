import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockCreate, mockGetPrompt, mockListFlat, mockFindTrack, mockFindRefs, mockReleaseCounts } =
  vi.hoisted(() => ({
    mockCreate: vi.fn(),
    mockGetPrompt: vi.fn(),
    mockListFlat: vi.fn(),
    mockFindTrack: vi.fn(),
    mockFindRefs: vi.fn(),
    mockReleaseCounts: vi.fn(),
  }));

vi.mock("openai", () => ({
  default: class {
    responses = { create: mockCreate };
  },
}));
vi.mock("@/lib/serverPrompts", () => ({ getTrackMetadataPromptForFriend: mockGetPrompt }));
vi.mock("@/server/repositories/genreRepository", () => ({
  genreRepository: { listFlat: mockListFlat },
}));
vi.mock("@/server/repositories/trackRepository", () => ({
  trackRepository: {
    findTrackWithAlbumMetadata: mockFindTrack,
    findTracksByRefsPreservingOrder: mockFindRefs,
  },
}));
vi.mock("@/server/repositories/trackGenreRepository", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/repositories/trackGenreRepository")>()),
  trackGenreRepository: { listReleaseGenreCounts: mockReleaseCounts },
}));

import {
  buildAlbumMetadataSchema,
  buildAlbumPrompt,
  generateAlbumMetadata,
  mapChunkResult,
  MAX_TRACKS_PER_CALL,
  splitIntoChunks,
} from "../albumMetadataAiService";

const ELECTRONIC = "00000000-0000-4000-8000-000000000001";
const DEEP_HOUSE = "00000000-0000-4000-8000-000000000002";
const TAXONOMY = [
  {
    id: DEEP_HOUSE,
    name: "Deep House",
    slug: "deep-house",
    parent_id: ELECTRONIC,
    source: "discogs" as const,
    track_count: 4,
    album_count: 0,
  },
  {
    id: ELECTRONIC,
    name: "Electronic",
    slug: "electronic",
    parent_id: null,
    source: "discogs" as const,
    track_count: 0,
    album_count: 0,
  },
];
const CHOICES = TAXONOMY.map((row) => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  parent_id: row.parent_id,
  parent_name: row.parent_id ? "Electronic" : null,
  track_count: row.track_count,
}));

const track = (n: number, extra: Record<string, unknown> = {}) => ({
  track_id: `100-A${n}`,
  title: `Song ${n}`,
  artist: "Artist",
  album: "Album",
  year: "1999",
  position: `A${n}`,
  duration_seconds: 245,
  release_id: "100",
  ...extra,
});

const item = (id: string, extra: Record<string, unknown> = {}) => ({
  track_id: id,
  genres: ["Deep House"],
  descriptors: ["Late-Night"],
  notes: `Notes for ${id}`,
  artist_match_confidence: "high",
  ...extra,
});

const reply = (tracks: unknown[], extra: Record<string, unknown> = {}) => ({
  output_text: JSON.stringify({ needs_search: false, tracks }),
  output: [{ type: "web_search_call" }],
  usage: { input_tokens: 1000, output_tokens: 200 },
  ...extra,
});

/** Replies to each call with an entry for every track_id its schema allows. */
function answerEveryTrack() {
  mockCreate.mockImplementation(async (req: { text: { format: { schema: unknown } } }) => {
    const schema = req.text.format.schema as {
      properties: { tracks: { items: { properties: { track_id: { enum: string[] } } } } };
    };
    return reply(schema.properties.tracks.items.properties.track_id.enum.map((id) => item(id)));
  });
}

const ORIGINAL_KEY = process.env.OPENAI_API_KEY;

beforeEach(() => {
  vi.clearAllMocks();
  mockCreate.mockReset();
  process.env.OPENAI_API_KEY = "test-key";
  mockGetPrompt.mockResolvedValue("SYSTEM PROMPT");
  mockListFlat.mockResolvedValue(TAXONOMY);
  mockFindTrack.mockResolvedValue({
    ...track(1),
    album_genres: ["Electronic"],
    album_styles: ["Deep House"],
    album_label: "Label",
    album_country: "UK",
  });
  mockReleaseCounts.mockResolvedValue([{ name: "Deep House", track_count: 2 }]);
});

afterEach(() => {
  process.env.OPENAI_API_KEY = ORIGINAL_KEY;
});

describe("splitIntoChunks", () => {
  it("keeps an album at or under the cap in one call", () => {
    expect(splitIntoChunks([1, 2, 3])).toEqual([[1, 2, 3]]);
    expect(splitIntoChunks(Array.from({ length: MAX_TRACKS_PER_CALL }, (_, i) => i))).toHaveLength(
      1,
    );
  });

  it("splits a longer album into even chunks", () => {
    const chunks = splitIntoChunks(Array.from({ length: 16 }, (_, i) => i));
    expect(chunks.map((chunk) => chunk.length)).toEqual([8, 8]);
    expect(splitIntoChunks(Array.from({ length: 31 }, (_, i) => i)).map((c) => c.length)).toEqual([
      11, 11, 9,
    ]);
  });

  it("returns nothing for nothing", () => {
    expect(splitIntoChunks([])).toEqual([]);
  });
});

describe("buildAlbumMetadataSchema", () => {
  it("constrains track ids to the chunk and genres to the taxonomy", () => {
    const schema = buildAlbumMetadataSchema(["Deep House"], ["a", "b"]);
    const items = schema.schema.properties.tracks.items;
    expect(schema.strict).toBe(true);
    expect(schema.schema.properties.tracks.maxItems).toBe(2);
    expect(items.properties.track_id.enum).toEqual(["a", "b"]);
    expect(items.properties.genres.items).toEqual({ type: "string", enum: ["Deep House"] });
    expect(items.required).toContain("artist_match_confidence");
  });

  it("allows no genres when the taxonomy is empty", () => {
    const items = buildAlbumMetadataSchema([], ["a"]).schema.properties.tracks.items;
    expect(items.properties.genres.items).toEqual({ type: "string" });
    expect(items.properties.genres.maxItems).toBe(0);
  });
});

describe("buildAlbumPrompt", () => {
  it("lists the album once and each track of the chunk", () => {
    const tracks = [
      track(1),
      track(2, { artist: "Guest", duration_seconds: null, duration: "3:10" }),
    ];
    const prompt = buildAlbumPrompt({
      tracks,
      chunk: tracks,
      context: { albumGenres: ["Electronic"], albumStyles: [], releaseGenres: [] },
      albumMeta: { label: "Label", country: "UK" },
    });
    expect(prompt).not.toMatch(/JSON/);
    expect(prompt.startsWith("Album: Album")).toBe(true);
    expect(prompt).toContain("Album: Album");
    expect(prompt).toContain("Year: 1999");
    expect(prompt).toContain("Label: Label");
    expect(prompt).toContain("Country: UK");
    expect(prompt).toContain("Discogs Release ID: 100");
    expect(prompt).toContain("Album Discogs genres: Electronic");
    expect(prompt).toContain("track_id: 100-A1 | position: A1 | title: Song 1 | duration: 4:05");
    expect(prompt).toContain("title: Song 2 | artist: Guest | duration: 3:10");
  });

  it("leaves out what is unknown", () => {
    const tracks = [
      track(1, { year: "0", release_id: null, position: null, duration_seconds: null }),
    ];
    const prompt = buildAlbumPrompt({
      tracks,
      chunk: tracks,
      context: { albumGenres: [], albumStyles: [], releaseGenres: [] },
      albumMeta: {},
    });
    expect(prompt).not.toContain("Year:");
    expect(prompt).not.toContain("Discogs Release ID");
    expect(prompt).toContain("- track_id: 100-A1 | title: Song 1");
  });
});

describe("mapChunkResult", () => {
  it("maps entries by track_id and flags missing and low-confidence tracks", () => {
    const chunk = [track(1), track(2), track(3)];
    const out = mapChunkResult(
      chunk,
      {
        needs_search: false,
        tracks: [
          item("100-A1"),
          item("100-A1", { notes: "duplicate ignored" }),
          item("100-A2", { artist_match_confidence: "low" }),
          item("not-in-chunk"),
        ] as never,
      },
      CHOICES,
    );
    expect(out["100-A1"]).toEqual({
      genres: [expect.objectContaining({ id: DEEP_HOUSE, name: "Deep House" })],
      descriptors: ["late-night"],
      notes: "Notes for 100-A1",
      status: "ok",
    });
    expect(out["100-A2"]).toMatchObject({ status: "low_confidence", genres: [], notes: "" });
    expect(out["100-A3"]).toMatchObject({ status: "missing" });
    expect(out).not.toHaveProperty("not-in-chunk");
  });

  it("tolerates a reply with no tracks array", () => {
    const out = mapChunkResult([track(1)], { needs_search: true } as never, CHOICES);
    expect(out["100-A1"].status).toBe("missing");
  });
});

describe("generateAlbumMetadata", () => {
  it("makes one search-backed call for a short album and reports its cost", async () => {
    mockFindRefs.mockResolvedValue([track(1), track(2)]);
    answerEveryTrack();
    const result = await generateAlbumMetadata({
      friendId: 1,
      trackIds: ["100-A1", "100-A2", "100-A1"],
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    const req = mockCreate.mock.calls[0][0];
    expect(req.tools).toEqual([{ type: "web_search" }]);
    expect(req.max_tool_calls).toBe(1);
    expect(req.input[0].content).toContain("Album rules:");
    expect(req.input[1].content).not.toMatch(/JSON/);
    expect(req.input[0].content).toContain("SYSTEM PROMPT");
    expect(req.input[1].content).not.toContain("SYSTEM PROMPT");
    expect(Object.keys(result.tracks)).toEqual(["100-A1", "100-A2"]);
    expect(result.tracks["100-A2"].status).toBe("ok");
    expect(result.usage).toEqual({
      model_calls: 1,
      input_tokens: 1000,
      output_tokens: 200,
      web_search_calls: 1,
    });
    expect(mockReleaseCounts).toHaveBeenCalledWith("100", 1, "");
  });

  it("splits a long album into capped calls", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => track(i + 1));
    mockFindRefs.mockResolvedValue(rows);
    answerEveryTrack();
    const result = await generateAlbumMetadata({
      friendId: 1,
      trackIds: rows.map((row) => row.track_id),
    });
    expect(mockCreate).toHaveBeenCalledTimes(2);
    for (const [req] of mockCreate.mock.calls) {
      expect(req.text.format.schema.properties.tracks.maxItems).toBe(10);
    }
    expect(Object.values(result.tracks).every((t) => t.status === "ok")).toBe(true);
    expect(result.usage.web_search_calls).toBe(2);
  });

  it("retries a chunk without search when the search pass fails", async () => {
    mockFindRefs.mockResolvedValue([track(1)]);
    mockCreate
      .mockRejectedValueOnce(Object.assign(new Error("boom"), { status: 500 }))
      .mockResolvedValueOnce(reply([item("100-A1")], { output: [] }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] });
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(mockCreate.mock.calls[1][0].tools).toBeUndefined();
    expect(result.tracks["100-A1"].status).toBe("ok");
    expect(result.usage.web_search_calls).toBe(0);
    warn.mockRestore();
  });

  it("warns when the model still needs a search", async () => {
    mockFindRefs.mockResolvedValue([track(1)]);
    mockCreate.mockResolvedValue({
      output_text: JSON.stringify({ needs_search: true, tracks: [item("100-A1")] }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] });
    expect(warn).toHaveBeenCalledWith("[album-metadata] model signaled unresolved uncertainty");
    warn.mockRestore();
  });

  it("marks requested tracks that do not exist as missing", async () => {
    mockFindRefs.mockResolvedValue([track(1)]);
    answerEveryTrack();
    const result = await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1", "gone"] });
    expect(result.tracks.gone.status).toBe("missing");
  });

  it("works without album context", async () => {
    mockFindTrack.mockResolvedValue(null);
    mockFindRefs.mockResolvedValue([track(1, { release_id: null })]);
    answerEveryTrack();
    await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] });
    expect(mockReleaseCounts).not.toHaveBeenCalled();
  });

  it("reads album genres from the track when the album has none", async () => {
    mockFindTrack.mockResolvedValue({
      ...track(1),
      genres: ["Electronic"],
      styles: ["Dub"],
      release_id: null,
    });
    mockFindRefs.mockResolvedValue([track(1)]);
    answerEveryTrack();
    await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] });
    expect(mockCreate.mock.calls[0][0].input[1].content).toContain("Album Discogs styles: Dub");
  });

  it("rejects a missing key, no tracks, too many tracks and unknown tracks", async () => {
    delete process.env.OPENAI_API_KEY;
    await expect(generateAlbumMetadata({ friendId: 1, trackIds: ["a"] })).rejects.toMatchObject({
      status: 500,
    });
    process.env.OPENAI_API_KEY = "k";
    await expect(generateAlbumMetadata({ friendId: 1, trackIds: [] })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      generateAlbumMetadata({
        friendId: 1,
        trackIds: Array.from({ length: 101 }, (_, i) => `t${i}`),
      }),
    ).rejects.toMatchObject({ status: 400 });
    mockFindRefs.mockResolvedValue([]);
    await expect(generateAlbumMetadata({ friendId: 1, trackIds: ["a"] })).rejects.toMatchObject({
      status: 404,
    });
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe("generateAlbumMetadata — reply shapes and sparse data (#1390)", () => {
  it("takes a pre-parsed reply, and reads the text when the parsed one isn't the album shape", async () => {
    mockFindRefs.mockResolvedValue([track(1)]);
    mockCreate.mockResolvedValueOnce({
      output: [
        {
          type: "message",
          content: [
            { type: "output_text", parsed: { needs_search: false, tracks: [item("100-A1")] } },
          ],
        },
      ],
    });
    expect(
      (await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] })).tracks["100-A1"].status,
    ).toBe("ok");

    mockCreate.mockResolvedValueOnce({
      output: [
        {
          type: "message",
          content: [
            { type: "output_text", parsed: { genre: "old shape" } },
            {
              type: "output_text",
              text: JSON.stringify({ needs_search: false, tracks: [item("100-A1")] }),
            },
          ],
        },
      ],
    });
    expect(
      (await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] })).tracks["100-A1"].status,
    ).toBe("ok");
  });

  it("builds a prompt for an album with no year or title, and context with no genres", async () => {
    mockFindTrack.mockResolvedValue({ ...track(1), release_id: null });
    mockFindRefs.mockResolvedValue([track(1, { year: undefined, album: undefined })]);
    answerEveryTrack();
    await generateAlbumMetadata({ friendId: 1, trackIds: ["100-A1"] });
    const prompt = mockCreate.mock.calls[0][0].input[1].content as string;
    expect(prompt).toContain("Album: \n");
    expect(prompt).not.toContain("Year:");
    expect(prompt).not.toContain("Album Discogs");
  });
});
