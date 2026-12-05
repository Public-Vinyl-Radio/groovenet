import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const trackFacets = vi.hoisted(() => vi.fn());
const resolveArtistFilter = vi.hoisted(() => vi.fn());
vi.mock("@/server/repositories/genreRepository", () => ({ genreRepository: { trackFacets } }));
vi.mock("@/server/artists/artistFilter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/artists/artistFilter")>()),
  resolveArtistFilter,
}));

import { GET } from "../route";

function req(query = "") {
  return new NextRequest(`http://localhost/api/tracks/search/facets${query}`);
}

describe("GET /api/tracks/search/facets", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    trackFacets.mockResolvedValue([{ id: "id-latin", track_count: 4 }]);
    resolveArtistFilter.mockResolvedValue({ ids: undefined, artists: [] });
  });

  it("counts within the artist filter (#709)", async () => {
    resolveArtistFilter.mockResolvedValue({ ids: [9], artists: [] });
    const res = await GET(req("?friend_id=6&artist=meridian-brothers"));
    expect(res.status).toBe(200);
    expect(resolveArtistFilter).toHaveBeenCalledWith(["meridian-brothers"]);
    const [where, params] = trackFacets.mock.calls[0];
    expect(where[2]).toContain("ta.artist_id = ANY($2::int[])");
    expect(params).toEqual([6, [9]]);
  });

  it("rejects an unknown artist", async () => {
    resolveArtistFilter.mockResolvedValue({ unknown: ["nobody"] });
    const res = await GET(req("?artist=nobody"));
    expect(res.status).toBe(400);
    expect((await res.json()).unknown).toEqual(["nobody"]);
    expect(trackFacets).not.toHaveBeenCalled();
  });

  it("counts over the search's filters and words, ignoring genre and paging", async () => {
    const res = await GET(
      req(
        "?q=dub&friend_id=6&bpm_min=100&filter=local_audio_url%20IS%20NULL&genre=latin&limit=5&offset=10",
      ),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ genres: [{ id: "id-latin", track_count: 4 }] });
    const [where, params] = trackFacets.mock.calls[0];
    expect(where[0]).toBe("local_audio_url IS NULL");
    expect(where[2]).toBe("friend_id = $1");
    expect(where[3]).toBe("t.bpm >= $2");
    expect(where[4]).toContain("plainto_tsquery('simple', $3)");
    expect(where.join(" ")).not.toContain("track_genres");
    expect(params).toEqual([6, 100, "dub"]);
  });

  it("lists every track without words, in any mode", async () => {
    const res = await GET(req("?mode=semantic&friend_id=6"));
    expect(res.status).toBe(200);
    expect(trackFacets).toHaveBeenCalledWith(
      [expect.stringContaining("hidden.ownership = 'passed'"), "friend_id = $1"],
      [6],
    );
  });

  it("narrows the counts to playable tracks with has_audio", async () => {
    await GET(req("?has_audio=1"));
    expect(trackFacets).toHaveBeenCalledWith(
      [
        expect.stringContaining("hidden.ownership = 'passed'"),
        "NULLIF(BTRIM(t.local_audio_url), '') IS NOT NULL",
      ],
      [],
    );
  });

  it("refuses semantic or hybrid words, which a count can't describe", async () => {
    const res = await GET(req("?mode=hybrid&q=dusty%20cumbia"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("keyword search");
    expect(trackFacets).not.toHaveBeenCalled();
  });

  it("counts within a year range (#1338)", async () => {
    await GET(req("?friend_id=6&year_min=1960&year_max=1969"));
    const [where, params] = trackFacets.mock.calls[0];
    expect(where.join(" ")).toContain("album_pressing_year(t.year)) >= $2");
    expect(params).toEqual([6, 1960, 1969]);
  });

  it.each([["?star_rating=9"], ["?bpm_min=130&bpm_max=120"], ["?year_min=1970&year_max=1960"]])(
    "rejects %s",
    async (query) => {
      const res = await GET(req(query));
      expect(res.status).toBe(400);
      expect(trackFacets).not.toHaveBeenCalled();
    },
  );

  it("returns 500 when counting fails", async () => {
    trackFacets.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("boom");
  });

  it("names a generic error for a non-Error throw", async () => {
    trackFacets.mockRejectedValue("nope");
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await (await GET(req())).json()).error).toBe("Genre facets failed");
  });
});
