import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecommendationCandidateRow } from "@/server/repositories/recommendationRepository";

const {
  findIdentitySimilar,
  findAudioSimilar,
  findIdentitySimilarByCentroid,
  findAudioSimilarByCentroid,
  findTrackRow,
  listEmbeddingTypesForTrack,
  listEmbeddingTypesForTrackPairs,
} = vi.hoisted(() => ({
  findTrackRow: vi.fn(),
  findIdentitySimilar: vi.fn(),
  findAudioSimilar: vi.fn(),
  findIdentitySimilarByCentroid: vi.fn(),
  findAudioSimilarByCentroid: vi.fn(),
  listEmbeddingTypesForTrack: vi.fn(),
  listEmbeddingTypesForTrackPairs: vi.fn(),
}));

vi.mock("@/server/repositories/recommendationRepository", () => ({
  recommendationRepository: {
    findIdentitySimilar,
    findAudioSimilar,
    findIdentitySimilarByCentroid,
    findAudioSimilarByCentroid,
    findTrackRow,
  },
}));

vi.mock("@/server/repositories/embeddingsRepository", () => ({
  embeddingsRepository: {
    listEmbeddingTypesForTrack,
    listEmbeddingTypesForTrackPairs,
  },
}));

const { forTracks } = vi.hoisted(() => ({ forTracks: vi.fn() }));
vi.mock("@/server/repositories/trackRatingRepository", () => ({
  ratingKey: (trackId: string, friendId: number) => `${friendId}:${trackId}`,
  trackRatingRepository: { forTracks },
}));

vi.mock("@/lib/embeddings/config", () => ({
  getServingModel: vi.fn(async () => ({ model: "text-embedding-3-small", dims: 1536 })),
}));

import {
  hasEmbeddings,
  hasEmbeddingsForSeedTracks,
  retrieveCandidates,
  retrieveCandidatesForSeedTracks,
  retrieveSeedMetadata,
} from "../recommendation-candidate-retriever";

function makeRow(overrides: Partial<RecommendationCandidateRow> = {}): RecommendationCandidateRow {
  return {
    track_id: "track-1",
    friend_id: 1,
    distance: 0.4,
    title: "Track title",
    artist: "Artist",
    album: "Album",
    year: "1997",
    effective_year: 1997,
    earlier_year: 1997,
    bpm: 128,
    key: "C Major",
    genres: ["Electronic"],
    styles: ["House"],
    local_tags: "house, peak time, ",
    track_genre_ids: [{ id: "house-id", parent_id: "electronic-id" }],
    danceability: 0.7,
    mood_happy: 0.1,
    mood_sad: 0.2,
    mood_relaxed: 0.3,
    mood_aggressive: 0.2,
    album_thumbnail: "https://example.test/cover.jpg",
    ...overrides,
  };
}

describe("recommendation candidate retriever", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forTracks.mockResolvedValue(new Map());
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("merges embedding results, converts distances, and normalizes metadata", async () => {
    findIdentitySimilar.mockResolvedValue([
      makeRow({ track_id: "shared", distance: 0, year: "1997" }),
      makeRow({ track_id: "identity-only", friend_id: 2, distance: 0.5, year: "bad-year" }),
    ]);
    findAudioSimilar.mockResolvedValue([
      makeRow({ track_id: "shared", distance: 0.8 }),
      makeRow({
        track_id: "audio-only",
        friend_id: 3,
        distance: 1.5,
        danceability: null,
        mood_aggressive: null,
        track_genre_ids: undefined,
      }),
    ]);

    const result = await retrieveCandidates("seed", 9);

    expect(findIdentitySimilar).toHaveBeenCalledWith({
      seedTrackId: "seed",
      seedFriendId: 9,
      model: "text-embedding-3-small",
      dims: 1536,
      limit: 200,
      ivfflatProbes: 10,
    });
    expect(findAudioSimilar).toHaveBeenCalledWith({
      seedTrackId: "seed",
      seedFriendId: 9,
      model: "text-embedding-3-small",
      dims: 1536,
      limit: 200,
      ivfflatProbes: 10,
    });
    expect(result.stats).toMatchObject({ identityCount: 2, audioCount: 2, unionCount: 3 });
    expect(result.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ trackId: "shared", friendId: 1, simIdentity: 1, simAudio: 0.6 }),
        expect.objectContaining({
          trackId: "identity-only",
          friendId: 2,
          simIdentity: 0.75,
          simAudio: null,
        }),
        expect.objectContaining({
          trackId: "audio-only",
          friendId: 3,
          simIdentity: null,
          simAudio: 0.25,
        }),
      ]),
    );

    const shared = result.candidates.find((candidate) => candidate.trackId === "shared");
    expect(shared?.metadata).toMatchObject({
      eraBucket: "1990s",
      tags: ["house", "peak time"],
      genreRefs: [{ id: "house-id", parentId: "electronic-id" }],
      energy: 0.5,
      albumThumbnail: "https://example.test/cover.jpg",
    });
    expect(
      result.candidates.find((candidate) => candidate.trackId === "identity-only")?.metadata
        .eraBucket,
    ).toBeNull();
    expect(
      result.candidates.find((candidate) => candidate.trackId === "audio-only")?.metadata.energy,
    ).toBeNull();
    expect(
      result.candidates.find((candidate) => candidate.trackId === "audio-only")?.metadata.genreRefs,
    ).toEqual([]);
  });

  it("passes custom limits and IVFFlat probes to both queries", async () => {
    findIdentitySimilar.mockResolvedValue([]);
    findAudioSimilar.mockResolvedValue([]);

    await retrieveCandidates("seed", 9, { limitIdentity: 20, limitAudio: 30, ivfflatProbes: 4 });

    expect(findIdentitySimilar).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 20, ivfflatProbes: 4 }),
    );
    expect(findAudioSimilar).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 30, ivfflatProbes: 4 }),
    );
  });

  it("hands the library scope to every similarity query", async () => {
    findIdentitySimilar.mockResolvedValue([]);
    findAudioSimilar.mockResolvedValue([]);
    findIdentitySimilarByCentroid.mockResolvedValue([]);
    findAudioSimilarByCentroid.mockResolvedValue([]);

    await retrieveCandidates("seed", 9, { libraryFriendId: 6 });
    await retrieveCandidatesForSeedTracks([{ trackId: "seed", friendId: 9 }], {
      libraryFriendId: 6,
    });

    for (const query of [
      findIdentitySimilar,
      findAudioSimilar,
      findIdentitySimilarByCentroid,
      findAudioSimilarByCentroid,
    ]) {
      expect(query).toHaveBeenCalledWith(expect.objectContaining({ libraryFriendId: 6 }));
    }
  });

  it("deduplicates valid seed tracks before querying centroids", async () => {
    findIdentitySimilarByCentroid.mockResolvedValue([makeRow({ track_id: "identity-only" })]);
    findAudioSimilarByCentroid.mockResolvedValue([
      makeRow({ track_id: "audio-only", friend_id: 2 }),
    ]);

    const result = await retrieveCandidatesForSeedTracks(
      [
        { trackId: "seed-a", friendId: 1 },
        { trackId: "seed-a", friendId: 1 },
        { trackId: "seed-b", friendId: 2 },
        { trackId: "", friendId: 3 },
        { trackId: "invalid", friendId: Number.NaN },
      ],
      { limitIdentity: 10, limitAudio: 15, ivfflatProbes: 7 },
    );

    const seedTracks = [
      { trackId: "seed-a", friendId: 1 },
      { trackId: "seed-b", friendId: 2 },
    ];
    expect(findIdentitySimilarByCentroid).toHaveBeenCalledWith({
      seedTracks,
      model: "text-embedding-3-small",
      dims: 1536,
      limit: 10,
      ivfflatProbes: 7,
    });
    expect(findAudioSimilarByCentroid).toHaveBeenCalledWith({
      seedTracks,
      model: "text-embedding-3-small",
      dims: 1536,
      limit: 15,
      ivfflatProbes: 7,
    });
    expect(result).toMatchObject({ seedTrackId: "seed-a", seedFriendId: 1 });
    expect(result.candidates).toHaveLength(2);
  });

  it("rejects missing or wholly invalid seed tracks without querying repositories", async () => {
    await expect(retrieveCandidatesForSeedTracks([])).rejects.toThrow(
      "At least one seed track is required",
    );
    await expect(
      retrieveCandidatesForSeedTracks([{ trackId: "", friendId: Number.NaN }]),
    ).rejects.toThrow("No valid seed tracks provided");
    expect(findIdentitySimilarByCentroid).not.toHaveBeenCalled();
    expect(findAudioSimilarByCentroid).not.toHaveBeenCalled();
  });

  it("reports available embedding types for individual and multiple seed tracks", async () => {
    listEmbeddingTypesForTrack.mockResolvedValue(["identity"]);
    listEmbeddingTypesForTrackPairs.mockResolvedValue(["audio_vibe"]);

    await expect(hasEmbeddings("track", 1)).resolves.toEqual({ identity: true, audio: false });
    await expect(
      hasEmbeddingsForSeedTracks([
        { trackId: "seed", friendId: 1 },
        { trackId: "seed", friendId: 1 },
      ]),
    ).resolves.toEqual({ identity: false, audio: true });
    expect(listEmbeddingTypesForTrackPairs).toHaveBeenCalledWith([
      { trackId: "seed", friendId: 1 },
    ]);
  });

  it("returns no embedding types for an empty or invalid seed collection", async () => {
    await expect(hasEmbeddingsForSeedTracks([])).resolves.toEqual({
      identity: false,
      audio: false,
    });
    await expect(hasEmbeddingsForSeedTracks([{ trackId: "", friendId: 1 }])).resolves.toEqual({
      identity: false,
      audio: false,
    });
    expect(listEmbeddingTypesForTrackPairs).not.toHaveBeenCalled();
  });
});

describe("retrieveSeedMetadata", () => {
  beforeEach(() => findTrackRow.mockReset());

  it("builds the seed's metadata the way candidates' is built", async () => {
    findTrackRow.mockResolvedValueOnce(makeRow({ track_id: "seed", year: "2004", bpm: 122 }));
    forTracks.mockResolvedValueOnce(new Map([["1:seed", { rating: 4, others: [] }]]));
    const metadata = await retrieveSeedMetadata({ trackId: "seed", friendId: 1 }, "viewer");
    expect(findTrackRow).toHaveBeenCalledWith({ trackId: "seed", friendId: 1 });
    expect(forTracks).toHaveBeenCalledWith([{ track_id: "seed", friend_id: 1 }], "viewer");
    expect(metadata).toMatchObject({
      bpm: 122,
      eraBucket: "2000s",
      genreRefs: [{ id: "house-id", parentId: "electronic-id" }],
      starRating: 4,
    });
  });

  it("leaves the seed unrated without a viewer", async () => {
    findTrackRow.mockResolvedValueOnce(makeRow({ track_id: "seed" }));
    const metadata = await retrieveSeedMetadata({ trackId: "seed", friendId: 1 });
    expect(forTracks).not.toHaveBeenCalled();
    expect(metadata?.starRating).toBeNull();
  });

  it("is null when the seed is missing", async () => {
    findTrackRow.mockResolvedValueOnce(null);
    expect(await retrieveSeedMetadata({ trackId: "gone", friendId: 1 })).toBeNull();
  });

  it("takes the seed's era from its original year when asked (#1338)", async () => {
    findTrackRow.mockResolvedValueOnce(makeRow({ year: "2024", effective_year: 1959 }));
    const metadata = await retrieveSeedMetadata(
      { trackId: "seed", friendId: 1 },
      undefined,
      "original",
    );
    expect(metadata).toMatchObject({ eraBucket: "1950s", year: "2024" });
  });

  it("takes the seed's era from its earlier year when asked (#1365)", async () => {
    findTrackRow.mockResolvedValueOnce(
      makeRow({ year: "2000", effective_year: 2021, earlier_year: 2000 }),
    );
    const metadata = await retrieveSeedMetadata(
      { trackId: "seed", friendId: 1 },
      undefined,
      "original_earlier",
    );
    expect(metadata).toMatchObject({ eraBucket: "2000s" });
  });
});

describe("the era signal's year (#1338)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    findIdentitySimilar.mockResolvedValue([
      makeRow({ track_id: "reissue", year: "2024", effective_year: 1959 }),
      makeRow({ track_id: "unknown-pressing", year: "0", effective_year: 1944 }),
      makeRow({ track_id: "unknown", year: "0", effective_year: null }),
    ]);
    findAudioSimilar.mockResolvedValue([
      makeRow({ track_id: "audio-reissue", year: "2017", effective_year: 1961 }),
    ]);
    findIdentitySimilarByCentroid.mockResolvedValue([
      makeRow({ track_id: "reissue", year: "2024", effective_year: 1959 }),
    ]);
    findAudioSimilarByCentroid.mockResolvedValue([
      makeRow({ track_id: "audio-reissue", year: "2017", effective_year: 1961 }),
    ]);
  });

  const eras = (result: Awaited<ReturnType<typeof retrieveCandidates>>) =>
    Object.fromEntries(result.candidates.map((c) => [c.trackId, c.metadata.eraBucket]));

  it("reads the pressing year by default", async () => {
    expect(eras(await retrieveCandidates("seed", 9))).toEqual({
      reissue: "2020s",
      "unknown-pressing": null,
      unknown: null,
      "audio-reissue": "2010s",
    });
  });

  it("reads the original year, else the pressing year, when asked", async () => {
    const result = await retrieveCandidates("seed", 9, { eraYear: "original" });
    expect(eras(result)).toEqual({
      reissue: "1950s",
      "unknown-pressing": "pre-1950s",
      unknown: null,
      "audio-reissue": "1960s",
    });
    // The year shown is still the pressing year; only the era moves.
    expect(result.candidates[0].metadata.year).toBe("2024");
  });

  it("reads the earlier of the original and the track's own year when asked (#1365)", async () => {
    findIdentitySimilar.mockResolvedValueOnce([
      makeRow({ track_id: "reissue", year: "2024", effective_year: 1959, earlier_year: 1959 }),
      // Kid A Mnesia: a 2021 album of 2000 tracks keeps the track's year.
      makeRow({ track_id: "compilation", year: "2000", effective_year: 2021, earlier_year: 2000 }),
      makeRow({
        track_id: "unknown-pressing",
        year: "0",
        effective_year: 1944,
        earlier_year: 1944,
      }),
      makeRow({ track_id: "unknown", year: "0", effective_year: null, earlier_year: null }),
    ]);
    findAudioSimilar.mockResolvedValueOnce([
      makeRow({
        track_id: "audio-reissue",
        year: "2017",
        effective_year: 1961,
        earlier_year: 1961,
      }),
    ]);
    const result = await retrieveCandidates("seed", 9, { eraYear: "original_earlier" });
    expect(eras(result)).toEqual({
      reissue: "1950s",
      compilation: "2000s",
      "unknown-pressing": "pre-1950s",
      unknown: null,
      "audio-reissue": "1960s",
    });
    expect(result.candidates[0].metadata.year).toBe("2024");
  });

  it("does the same for a playlist's candidates", async () => {
    const seeds = [{ trackId: "s", friendId: 1 }];
    expect(eras(await retrieveCandidatesForSeedTracks(seeds))).toEqual({
      reissue: "2020s",
      "audio-reissue": "2010s",
    });
    expect(eras(await retrieveCandidatesForSeedTracks(seeds, { eraYear: "original" }))).toEqual({
      reissue: "1950s",
      "audio-reissue": "1960s",
    });
  });
});

describe("candidates carry the viewer's ratings (#1283)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("rates each candidate by the viewer, 0 when the viewer has not rated it", async () => {
    findIdentitySimilar.mockResolvedValue([makeRow({ track_id: "a" }), makeRow({ track_id: "b" })]);
    findAudioSimilar.mockResolvedValue([]);
    forTracks.mockResolvedValue(new Map([["1:a", { rating: 5, others: [] }]]));

    const result = await retrieveCandidates("seed", 1, { ratingViewerId: "viewer" });

    expect(forTracks).toHaveBeenCalledWith(
      [
        { track_id: "a", friend_id: 1 },
        { track_id: "b", friend_id: 1 },
      ],
      "viewer",
    );
    const rating = Object.fromEntries(
      result.candidates.map((c) => [c.trackId, c.metadata.starRating]),
    );
    expect(rating).toEqual({ a: 5, b: 0 });
  });

  it("does the same for a playlist's candidates", async () => {
    findIdentitySimilarByCentroid.mockResolvedValue([makeRow({ track_id: "a" })]);
    findAudioSimilarByCentroid.mockResolvedValue([makeRow({ track_id: "c", friend_id: 2 })]);
    forTracks.mockResolvedValue(new Map([["2:c", { rating: 3, others: [] }]]));

    const result = await retrieveCandidatesForSeedTracks([{ trackId: "s", friendId: 1 }], {
      ratingViewerId: "viewer",
    });

    const rating = Object.fromEntries(
      result.candidates.map((c) => [c.trackId, c.metadata.starRating]),
    );
    expect(rating).toEqual({ a: 0, c: 3 });
  });

  it("asks for no ratings without a viewer, or without candidates", async () => {
    findIdentitySimilar.mockResolvedValue([makeRow({ track_id: "a" })]);
    findAudioSimilar.mockResolvedValue([]);
    const unrated = await retrieveCandidates("seed", 1);
    expect(unrated.candidates[0].metadata.starRating).toBeNull();

    findIdentitySimilar.mockResolvedValue([]);
    await retrieveCandidates("seed", 1, { ratingViewerId: "viewer" });
    expect(forTracks).not.toHaveBeenCalled();
  });
});
