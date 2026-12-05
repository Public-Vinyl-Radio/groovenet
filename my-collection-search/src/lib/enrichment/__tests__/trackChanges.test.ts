import { describe, expect, it } from "vitest";
import { buildEnrichmentChanges, descriptorsChanged } from "../trackChanges";

const GENRE = { id: "g", name: "Dub", slug: "dub", parent_id: null, parent_name: null };
const ALL = { llm: true, appleMusic: true, youtube: true, fetchAudio: false };
const DRAFT = {
  genres: [GENRE],
  descriptors: ["warm"],
  notes: "n",
  llmInclude: true,
  appleMusicUrl: "https://am",
  appleMusicInclude: true,
  youtubeUrl: "https://yt",
  youtubeInclude: true,
};

describe("buildEnrichmentChanges", () => {
  it("writes what changed and was included", () => {
    expect(buildEnrichmentChanges({ track_genres: [], descriptors: [] }, DRAFT, ALL)).toEqual({
      genres: ["g"],
      genre_source: "enrichment",
      descriptors: ["warm"],
      notes: "n",
      apple_music_url: "https://am",
      youtube_url: "https://yt",
    });
  });

  it("leaves out unchanged, excluded and switched-off fields", () => {
    expect(
      buildEnrichmentChanges(
        { track_genres: [GENRE], descriptors: ["warm"] },
        { ...DRAFT, notes: "", appleMusicInclude: false, youtubeUrl: "" },
        ALL,
      ),
    ).toEqual({});
    expect(
      buildEnrichmentChanges({}, DRAFT, {
        llm: false,
        appleMusic: false,
        youtube: false,
        fetchAudio: false,
      }),
    ).toEqual({});
    expect(buildEnrichmentChanges({}, { ...DRAFT, llmInclude: false }, ALL)).not.toHaveProperty(
      "notes",
    );
    expect(
      buildEnrichmentChanges(
        { apple_music_url: "https://am", youtube_url: "https://yt" },
        { ...DRAFT, llmInclude: false },
        ALL,
      ),
    ).toEqual({});
  });

  it("compares descriptors in order", () => {
    expect(descriptorsChanged(["a"], ["a"])).toBe(false);
    expect(descriptorsChanged(["a", "b"], ["b", "a"])).toBe(true);
    expect(descriptorsChanged([], ["a"])).toBe(true);
  });
});
