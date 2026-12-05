import { beforeEach, describe, expect, it, vi } from "vitest";

const { fetchTrackMetadata, fetchAppleMusicAISearch, fetchYouTubeMusicSearch } = vi.hoisted(() => ({
  fetchTrackMetadata: vi.fn(),
  fetchAppleMusicAISearch: vi.fn(),
  fetchYouTubeMusicSearch: vi.fn(),
}));
vi.mock("@/services/internalApi/tracks", () => ({ fetchTrackMetadata }));
vi.mock("@/services/aiService", () => ({ fetchAppleMusicAISearch, fetchYouTubeMusicSearch }));

import {
  cachedLookup,
  clearEnrichmentLookups,
  lookupAppleMusic,
  lookupTrackMetadata,
  lookupYouTube,
  prefetchTrackLookups,
  trackMetadataArgs,
} from "../lookups";

const TRACK = {
  track_id: "t1",
  friend_id: 2,
  title: "Song",
  artist: "Artist",
  album: "Album",
  year: "1999",
  duration: "4:05",
  duration_seconds: 245,
  isrc: null,
  release_id: "100",
  discogs_url: "",
  apple_music_url: null,
  youtube_url: null,
  soundcloud_url: null,
} as never;

beforeEach(() => {
  clearEnrichmentLookups();
  vi.clearAllMocks();
  fetchTrackMetadata.mockResolvedValue({ genres: [], descriptors: [], notes: "" });
  fetchAppleMusicAISearch.mockResolvedValue({ results: [] });
  fetchYouTubeMusicSearch.mockResolvedValue({ results: [] });
});

describe("cachedLookup", () => {
  it("shares one promise per key and forgets failures", async () => {
    const run = vi.fn().mockResolvedValue(1);
    await cachedLookup("k", run);
    await cachedLookup("k", run);
    expect(run).toHaveBeenCalledTimes(1);

    const failing = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValueOnce(2);
    await expect(cachedLookup("f", failing)).rejects.toThrow("x");
    await Promise.resolve();
    await expect(cachedLookup("f", failing)).resolves.toBe(2);
  });
});

describe("track lookups", () => {
  it("builds the per-track prompt", () => {
    const args = trackMetadataArgs(TRACK, "PRE");
    expect(args).toMatchObject({ friend_id: 2, track_id: "t1" });
    expect(args.prompt).toContain("Title: Song");
  });

  it("prefetches each enabled source once, and the step reuses it", async () => {
    prefetchTrackLookups(
      TRACK,
      { llm: true, appleMusic: true, youtube: true, fetchAudio: false },
      "P",
    );
    await lookupTrackMetadata(TRACK, "P");
    await lookupAppleMusic(TRACK);
    await lookupYouTube(TRACK);
    expect(fetchTrackMetadata).toHaveBeenCalledTimes(1);
    expect(fetchAppleMusicAISearch).toHaveBeenCalledWith({
      title: "Song",
      artist: "Artist",
      album: "Album",
    });
    expect(fetchYouTubeMusicSearch).toHaveBeenCalledWith({ title: "Song", artist: "Artist" });
  });

  it("skips the AI without a prompt and sources that are off", () => {
    prefetchTrackLookups(
      TRACK,
      { llm: true, appleMusic: false, youtube: false, fetchAudio: false },
      "",
    );
    expect(fetchTrackMetadata).not.toHaveBeenCalled();
    expect(fetchAppleMusicAISearch).not.toHaveBeenCalled();
  });

  it("swallows a prefetch failure", async () => {
    fetchYouTubeMusicSearch.mockRejectedValueOnce(new Error("quota"));
    prefetchTrackLookups(
      TRACK,
      { llm: false, appleMusic: false, youtube: true, fetchAudio: false },
      "",
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(lookupYouTube(TRACK)).resolves.toEqual({ results: [] });
  });
});

describe("cachedLookup after a reset (#1390)", () => {
  it("keeps a newer lookup when an older one for the same key fails", async () => {
    let rejectOld: (error: Error) => void = () => {};
    const old = cachedLookup("k2", () => new Promise((_, reject) => (rejectOld = reject)));
    clearEnrichmentLookups();
    const fresh = vi.fn().mockResolvedValue("new");
    await cachedLookup("k2", fresh);
    rejectOld(new Error("late"));
    await expect(old).rejects.toThrow("late");
    await cachedLookup("k2", fresh);
    expect(fresh).toHaveBeenCalledTimes(1);
  });
});
