import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportOfferFile } from "@groovenet/contracts";

const repo = vi.hoisted(() => ({
  tracksOfRelease: vi.fn(),
  tracksByIsrc: vi.fn(),
  tracksOfAlbum: vi.fn(),
  tracksByTitle: vi.fn(),
}));
vi.mock("@/server/repositories/importOfferRepository", () => ({ importOfferRepository: repo }));

import { importMatchService, normalise, parseTrackNumber } from "../importMatchService";

const track = (over: Record<string, unknown> = {}) => ({
  track_id: "100-1",
  title: "Song One",
  artist: "The Band",
  album: "The Album",
  position: "A1",
  duration_seconds: 200,
  release_id: "100",
  has_audio: false,
  ...over,
});

const file = (tags: ImportOfferFile["tags"], duration: number | null = 200): ImportOfferFile => ({
  sha256: "a".repeat(64),
  path: "x.flac",
  size_bytes: 1,
  duration_seconds: duration,
  format: "flac",
  tags,
});

beforeEach(() => {
  vi.resetAllMocks();
  repo.tracksOfRelease.mockResolvedValue([]);
  repo.tracksByIsrc.mockResolvedValue([]);
  repo.tracksOfAlbum.mockResolvedValue([]);
  repo.tracksByTitle.mockResolvedValue([]);
});

describe("helpers", () => {
  it("normalises accents, case and punctuation", () => {
    expect(normalise("Café (Remix)!")).toBe("caferemix");
    expect(normalise(undefined)).toBe("");
  });
  it("parses track numbers", () => {
    expect(parseTrackNumber("03/12")).toBe("3");
    expect(parseTrackNumber("a2")).toBe("A2");
    expect(parseTrackNumber("")).toBeNull();
    expect(parseTrackNumber(undefined)).toBeNull();
  });
});

describe("importMatchService.match", () => {
  it("accepts a title within the tagged Discogs release", async () => {
    repo.tracksOfRelease.mockResolvedValue([
      track(),
      track({ track_id: "100-2", title: "Other", position: "A2" }),
    ]);
    const out = await importMatchService.match(
      1,
      file({ discogs_release_id: "100", title: "song one" }),
    );
    expect(out).toMatchObject({ status: "accepted", method: "discogs_release", track_id: "100-1" });
    expect(repo.tracksOfRelease).toHaveBeenCalledWith(1, "100");
  });

  it("falls back to position within the release when the length agrees", async () => {
    repo.tracksOfRelease.mockResolvedValue([
      track({ title: "Untitled A" }),
      track({ track_id: "100-2", title: "B", position: "A2" }),
    ]);
    const out = await importMatchService.match(
      1,
      file({ discogs_release_id: "100", track_number: "2/2" }, 201),
    );
    expect(out).toMatchObject({ status: "accepted", track_id: "100-2" });
  });

  it("uses the order of the release when positions are letters", async () => {
    repo.tracksOfRelease.mockResolvedValue([
      track({ title: "x", position: "A" }),
      track({ track_id: "100-2", title: "y", position: "B" }),
    ]);
    const out = await importMatchService.match(
      1,
      file({ discogs_release_id: "100", track_number: "2" }),
    );
    expect(out).toMatchObject({ status: "accepted", track_id: "100-2" });
  });

  it("does not accept a position-only guess when the lengths differ", async () => {
    repo.tracksOfRelease.mockResolvedValue([track({ position: "1" })]);
    const out = await importMatchService.match(
      1,
      file({ discogs_release_id: "100", track_number: "1" }, 400),
    );
    expect(out).toMatchObject({ status: "review", reason: "ambiguous" });
    expect(out.candidates).toHaveLength(1);
  });

  it("sends a different edit (duration far off) to review", async () => {
    repo.tracksOfRelease.mockResolvedValue([track()]);
    const out = await importMatchService.match(
      1,
      file({ discogs_release_id: "100", title: "Song One" }, 500),
    );
    expect(out.status).toBe("review");
  });

  it("an ambiguous title in a release goes to review", async () => {
    repo.tracksOfRelease.mockResolvedValue([track(), track({ track_id: "100-2", position: "B1" })]);
    const out = await importMatchService.match(
      1,
      file({ discogs_release_id: "100", title: "Song One" }),
    );
    expect(out).toMatchObject({ status: "review", reason: "ambiguous" });
    expect(out.candidates).toHaveLength(2);
  });

  it("matches by ISRC", async () => {
    repo.tracksByIsrc.mockResolvedValue([track()]);
    const out = await importMatchService.match(1, file({ isrc: "USX1" }));
    expect(out).toMatchObject({ status: "accepted", method: "isrc" });
  });

  it("matches album artist + album + track number within an owned release", async () => {
    repo.tracksOfAlbum.mockResolvedValue([
      track(),
      track({ track_id: "100-2", title: "Two", position: "A2" }),
    ]);
    const out = await importMatchService.match(
      1,
      file({ album: "the album", album_artist: "the band", title: "Two" }),
    );
    expect(out).toMatchObject({ status: "accepted", method: "album_track", track_id: "100-2" });
  });

  it("falls back to the track artist as album artist", async () => {
    repo.tracksOfAlbum.mockResolvedValue([track()]);
    const out = await importMatchService.match(
      1,
      file({ album: "The Album", artist: "The Band", title: "Song One" }),
    );
    expect(out.method).toBe("album_track");
  });

  it("accepts a compilation by Various Artists", async () => {
    repo.tracksOfAlbum.mockResolvedValue([track({ artist: "Someone" })]);
    const out = await importMatchService.match(
      1,
      file({
        album: "The Album",
        album_artist: "Various Artists",
        title: "Song One",
        artist: "Someone",
      }),
    );
    expect(out).toMatchObject({ status: "accepted", method: "album_track" });
  });

  it("two owned copies of the album are ambiguous", async () => {
    repo.tracksOfAlbum.mockResolvedValue([
      track(),
      track({ track_id: "200-1", release_id: "200" }),
    ]);
    const out = await importMatchService.match(
      1,
      file({ album: "The Album", album_artist: "The Band", title: "Song One" }),
    );
    expect(out).toMatchObject({ status: "review", reason: "ambiguous" });
    expect(out.candidates).toHaveLength(2);
  });

  it("another artist's album of the same name does not match", async () => {
    repo.tracksOfAlbum.mockResolvedValue([track({ artist: "Someone Else" })]);
    const out = await importMatchService.match(
      1,
      file({ album: "The Album", album_artist: "The Band", title: "Song One" }),
    );
    expect(out.status).toBe("review");
  });

  it("matches artist + title when the durations agree within 3 s", async () => {
    repo.tracksByTitle.mockResolvedValue([track()]);
    const out = await importMatchService.match(
      1,
      file({ artist: "The Band", title: "Song One" }, 202.5),
    );
    expect(out).toMatchObject({ status: "accepted", method: "artist_title" });
  });

  it("does not match artist + title without a duration, or beyond 3 s", async () => {
    repo.tracksByTitle.mockResolvedValue([track()]);
    expect(
      (await importMatchService.match(1, file({ artist: "The Band", title: "Song One" }, null)))
        .status,
    ).toBe("review");
    const far = await importMatchService.match(
      1,
      file({ artist: "The Band", title: "Song One" }, 210),
    );
    expect(far).toMatchObject({ status: "review", reason: "ambiguous" });
  });

  it("is no_match when nothing is found", async () => {
    const out = await importMatchService.match(1, file({ title: "Nothing" }));
    expect(out).toMatchObject({
      status: "review",
      reason: "no_match",
      candidates: [],
      track_id: null,
    });
  });

  it("an untagged file is no_match without querying", async () => {
    const out = await importMatchService.match(1, file({}));
    expect(out.reason).toBe("no_match");
    expect(repo.tracksByTitle).not.toHaveBeenCalled();
  });

  it("a confident match to a track that has audio goes to review as has_audio", async () => {
    repo.tracksByIsrc.mockResolvedValue([track({ has_audio: true })]);
    const out = await importMatchService.match(1, file({ isrc: "USX1" }));
    expect(out).toMatchObject({
      status: "review",
      reason: "has_audio",
      track_id: "100-1",
      method: "isrc",
    });
    expect(out.candidates[0].has_audio).toBe(true);
  });

  it("lists at most five candidates", async () => {
    repo.tracksByIsrc.mockResolvedValue(
      Array.from({ length: 8 }, (_, i) => track({ track_id: `t${i}` })),
    );
    const out = await importMatchService.match(1, file({ isrc: "USX1" }));
    expect(out.candidates).toHaveLength(5);
  });
});
