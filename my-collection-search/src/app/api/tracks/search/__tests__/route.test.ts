import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockDbQuery = vi.hoisted(() => vi.fn());
const mockSemanticSearch = vi.hoisted(() => vi.fn());
const mockResolveGenreFilter = vi.hoisted(() => vi.fn());
const mockResolveArtistFilter = vi.hoisted(() => vi.fn());

vi.mock("@/server/services/artistCreditService", () => ({
  // A plain function, so resetAllMocks keeps it: every row gets one credit.
  withArtistCredits: async (albums: object[], tracks: object[]) => {
    const artists = [
      {
        id: 4,
        name: "A",
        slug: "a",
        is_placeholder: false,
        role: "primary",
        position: 0,
        credited_as: "A",
      },
    ];
    return {
      albums: albums.map((a) => ({ ...a, artists })),
      tracks: tracks.map((t) => ({ ...t, artists })),
    };
  },
}));
vi.mock("@/lib/serverDb", () => ({ dbQuery: mockDbQuery }));
vi.mock("@/server/services/semanticTrackSearchService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/semanticTrackSearchService")>()),
  semanticTrackSearch: mockSemanticSearch,
}));

vi.mock("@/server/genres/genreFilter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/genres/genreFilter")>()),
  resolveGenreFilter: mockResolveGenreFilter,
}));

vi.mock("@/server/artists/artistFilter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/artists/artistFilter")>()),
  resolveArtistFilter: mockResolveArtistFilter,
}));

import { GET, parseTrackFilter } from "../route";
import { QueryRateLimitError } from "@/server/services/queryEmbeddingService";
import { VIEWER } from "@/test/trackRatingMock";

vi.mock(
  "@/server/services/trackRatingService",
  async () => (await import("@/test/trackRatingMock")).trackRatingServiceMock,
);

// ─── Helpers ──────────────────────────────────────────────────────────────────

function req(query = "") {
  return new NextRequest(`http://localhost/api/tracks/search${query}`);
}

// Default: data query returns no rows, count query returns 0.
function stubDb(rows: unknown[] = [], total = "0") {
  mockDbQuery.mockResolvedValueOnce({ rows }).mockResolvedValueOnce({ rows: [{ total }] });
}

beforeEach(() => {
  mockDbQuery.mockReset();
  mockSemanticSearch.mockReset();
  mockResolveGenreFilter.mockReset().mockResolvedValue({ filter: undefined });
  mockResolveArtistFilter.mockReset().mockResolvedValue({ ids: undefined, artists: [] });
});

// ─── parseTrackFilter (pure) ────────────────────────────────────────────────

describe("parseTrackFilter", () => {
  it("returns empty clauses for an undefined filter", () => {
    expect(parseTrackFilter(undefined)).toEqual({ where: [], params: [] });
  });

  it("extracts a friend_id equality with a bound parameter", () => {
    const { where, params } = parseTrackFilter("friend_id = 7");
    expect(params).toEqual([7]);
    expect(where).toEqual(["friend_id = $1"]);
  });

  it("adds a raw clause for missing local audio", () => {
    const { where, params } = parseTrackFilter("local_audio_url IS NULL");
    expect(where).toEqual(["local_audio_url IS NULL"]);
    expect(params).toEqual([]);
  });

  it("adds a clause for missing bpm or key", () => {
    const { where } = parseTrackFilter("(bpm IS NULL OR key IS NULL)");
    expect(where).toEqual(["(bpm IS NULL OR key IS NULL)"]);
  });

  it("adds the combined no-platform-links clause", () => {
    const clause = "(apple_music_url IS NULL AND youtube_url IS NULL AND soundcloud_url IS NULL)";
    const { where } = parseTrackFilter(clause);
    expect(where).toContain(clause);
  });

  it("adds individual platform-url clauses", () => {
    const { where } = parseTrackFilter(
      "apple_music_url IS NULL youtube_url IS NULL soundcloud_url IS NULL",
    );
    expect(where).toEqual(
      expect.arrayContaining([
        "apple_music_url IS NULL",
        "youtube_url IS NULL",
        "soundcloud_url IS NULL",
      ]),
    );
  });

  it("combines friend_id with a raw clause, keeping the param index correct", () => {
    const { where, params } = parseTrackFilter("friend_id = 3 local_audio_url IS NULL");
    expect(params).toEqual([3]);
    expect(where).toEqual(["friend_id = $1", "local_audio_url IS NULL"]);
  });
});

// ─── GET — validation ─────────────────────────────────────────────────────────

describe("GET /api/tracks/search — validation", () => {
  it("returns 400 for invalid query params", async () => {
    const res = await GET(req("?friend_id=abc"));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/invalid query/i);
    expect(body.details).toBeDefined();
    expect(mockDbQuery).not.toHaveBeenCalled();
  });

  it("returns 400 for a negative limit", async () => {
    const res = await GET(req("?limit=-1"));
    expect(res.status).toBe(400);
    expect(mockDbQuery).not.toHaveBeenCalled();
  });
});

// ─── GET — behavior ─────────────────────────────────────────────────────────

describe("GET /api/tracks/search — behavior", () => {
  it("returns hits and estimatedTotalHits with defaults applied", async () => {
    stubDb([hit("t1", { title: "Song" })], "1");
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    // Hits carry their structured artist credits (#708).
    expect(body.hits).toEqual([
      {
        ...hit("t1", { title: "Song" }),
        artists: [
          {
            id: 4,
            name: "A",
            slug: "a",
            is_placeholder: false,
            role: "primary",
            position: 0,
            credited_as: "A",
          },
        ],
      },
    ]);
    expect(body.estimatedTotalHits).toBe(1);
    expect(body.limit).toBe(20);
    expect(body.offset).toBe(0);
    expect(typeof body.processingTimeMs).toBe("number");
  });

  it("issues a text-search query only when q is present", async () => {
    stubDb([], "0");
    await GET(req("?q=jazz"));
    const [sql, params] = mockDbQuery.mock.calls[0];
    expect(sql).toMatch(/plainto_tsquery/);
    // whereParams (none) + q + limit + offset
    expect(params).toEqual(["jazz", 20, 0]);
  });

  it("selects the album's library identifier without joining albums", async () => {
    stubDb([], "0");
    await GET(req("?q=jazz"));
    const [sql] = mockDbQuery.mock.calls[0];
    expect(sql).toContain("AS library_identifier");
    expect(sql).not.toMatch(/JOIN albums/i);
  });

  it("omits the ranking/text clause when q is empty", async () => {
    stubDb([], "0");
    await GET(req());
    const [sql, params] = mockDbQuery.mock.calls[0];
    expect(sql).not.toMatch(/plainto_tsquery/);
    expect(sql).toMatch(/ORDER BY t\.id DESC/);
    expect(params).toEqual([20, 0]);
  });

  it("appends friend_id from the query as a bound where param", async () => {
    stubDb([], "0");
    await GET(req("?friend_id=5&q=abc"));
    const [dataSql, dataParams] = mockDbQuery.mock.calls[0];
    expect(dataSql).toMatch(/friend_id = \$1/);
    // friend_id + q + limit + offset
    expect(dataParams).toEqual([5, "abc", 20, 0]);
  });

  it("passes filter-derived clauses into both data and count queries", async () => {
    stubDb([], "0");
    await GET(req("?filter=local_audio_url%20IS%20NULL"));
    const [dataSql] = mockDbQuery.mock.calls[0];
    const [countSql] = mockDbQuery.mock.calls[1];
    expect(dataSql).toMatch(/local_audio_url IS NULL/);
    expect(countSql).toMatch(/local_audio_url IS NULL/);
    expect(countSql).toMatch(/COUNT\(\*\)/);
  });

  it("always filters out soft-deleted rows", async () => {
    stubDb([], "0");
    await GET(req());
    const [dataSql] = mockDbQuery.mock.calls[0];
    expect(dataSql).toMatch(/deleted_at IS NULL/);
  });

  it("returns 500 when the database query throws", async () => {
    mockDbQuery.mockRejectedValueOnce(new Error("connection refused"));
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("connection refused");
  });
});

// ─── GET — semantic and hybrid modes (#409) ─────────────────────────────────

const hit = (track_id: string, extra: Record<string, unknown> = {}) => ({
  track_id,
  friend_id: 1,
  title: `Title ${track_id}`,
  artist: "Artist",
  album: null,
  release_id: `r-${track_id}`,
  ...extra,
});

function semanticResult(hits: unknown[], extra: Record<string, unknown> = {}) {
  return { hits, cacheHit: false, embedMs: 3, vectorMs: 4, ...extra };
}

describe("GET /api/tracks/search — semantic and hybrid", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("rejects an unknown mode", async () => {
    const res = await GET(req("?mode=vibes&q=x"));
    expect(res.status).toBe(400);
  });

  it.each(["?mode=semantic&q=x&offset=20", "?mode=hybrid&q=x&limit=51"])(
    "returns 400 for paging past the single page: %s",
    async (query) => {
      const res = await GET(req(query));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toMatch(/single page/);
      expect(mockSemanticSearch).not.toHaveBeenCalled();
    },
  );

  it("ranks by meaning alone in semantic mode, honouring friend and chips", async () => {
    mockSemanticSearch.mockResolvedValue(semanticResult([hit("a"), hit("b")]));

    const res = await GET(
      req(
        "?mode=semantic&q=%20late%20night%20cumbia%20&limit=10&filter=" +
          encodeURIComponent("friend_id = 1 AND local_audio_url IS NULL"),
      ),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.hits.map((h: { track_id: string }) => h.track_id)).toEqual(["a", "b"]);
    expect(body).toMatchObject({ mode: "semantic", estimatedTotalHits: 2, offset: 0, limit: 10 });
    expect(body.degraded).toBeUndefined();
    expect(mockSemanticSearch).toHaveBeenCalledWith({
      q: "late night cumbia",
      limit: 10,
      friendId: 1,
      missing: ["local_audio"],
      attributes: {},
      caller: "friend:1:ip:unknown",
    });
    expect(mockDbQuery).not.toHaveBeenCalled();
    const logged = JSON.parse((console.info as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(logged).toMatchObject({
      component: "track-search",
      mode: "semantic",
      query_length: 17,
      results: 2,
    });
    expect(JSON.stringify(logged)).not.toContain("cumbia");
  });

  it("rate-limits by the friend_id param and the forwarded client IP", async () => {
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    await GET(
      new NextRequest("http://localhost/api/tracks/search?mode=semantic&q=x&friend_id=3", {
        headers: { "x-forwarded-for": "10.0.0.4, 172.16.0.1" },
      }),
    );
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      expect.objectContaining({ friendId: 3, caller: "friend:3:ip:10.0.0.4" }),
    );

    await GET(
      new NextRequest("http://localhost/api/tracks/search?mode=semantic&q=x", {
        headers: { "x-real-ip": "10.0.0.9" },
      }),
    );
    expect(mockSemanticSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ friendId: undefined, caller: "friend:all:ip:10.0.0.9" }),
    );
  });

  it("returns nothing when the filter and the param name different friends", async () => {
    const res = await GET(
      req("?mode=semantic&q=x&friend_id=2&filter=" + encodeURIComponent("friend_id = 1")),
    );
    const body = await res.json();
    expect(body).toMatchObject({ hits: [], estimatedTotalHits: 0, mode: "semantic" });
    expect(mockSemanticSearch).not.toHaveBeenCalled();
  });

  it("lists lexically when the query is empty, whatever the mode", async () => {
    stubDb([hit("t1")], "1");
    const res = await GET(req("?mode=hybrid&q=%20%20"));
    const body = await res.json();
    expect(body).toMatchObject({ mode: "lexical", estimatedTotalHits: 1 });
    expect(mockSemanticSearch).not.toHaveBeenCalled();
  });

  it("serialises Date columns as ISO strings and rejects a row that breaks the contract", async () => {
    stubDb([hit("t1", { date_added: new Date("2024-03-04T05:06:07Z") })], "1");
    const ok = await (await GET(req("?q=x"))).json();
    expect(ok.hits[0].date_added).toBe("2024-03-04T05:06:07.000Z");

    stubDb([{ track_id: "t1" }], "1");
    const bad = await GET(req("?q=x"));
    expect(bad.status).toBe(500);
  });

  it("omits mode from a plain lexical response", async () => {
    stubDb([], "0");
    const body = await (await GET(req("?q=x&mode=lexical"))).json();
    expect(body.mode).toBeUndefined();
  });

  it("fuses both legs in hybrid mode, with known items first", async () => {
    stubDb([hit("lex"), hit("known", { title: "Ritmo" })], "2");
    mockSemanticSearch.mockResolvedValue(
      semanticResult([hit("vibe"), hit("lex")], { cacheHit: true }),
    );

    const res = await GET(req("?mode=hybrid&q=ritmo&friend_id=1&limit=3"));

    const body = await res.json();
    expect(body.hits.map((h: { track_id: string }) => h.track_id)).toEqual([
      "known",
      "lex",
      "vibe",
    ]);
    expect(body).toMatchObject({ mode: "hybrid", estimatedTotalHits: 3, limit: 3 });
    // The lexical leg asks for the full leg size at offset 0, with the friend bound.
    const [, lexParams] = mockDbQuery.mock.calls[0];
    expect(lexParams).toEqual([1, "ritmo", 50, 0]);
    expect(mockSemanticSearch).toHaveBeenCalledWith(expect.objectContaining({ limit: 50 }));
    const logged = JSON.parse((console.info as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(logged).toMatchObject({
      mode: "hybrid",
      degraded: false,
      cache_hit: true,
      lexical_results: 2,
      semantic_results: 2,
      results: 3,
    });
  });

  it("degrades hybrid to lexical when the semantic leg fails", async () => {
    stubDb([hit("lex")], "1");
    mockSemanticSearch.mockRejectedValue(new Error("openai down"));

    const res = await GET(req("?mode=hybrid&q=x"));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ mode: "hybrid", degraded: true, estimatedTotalHits: 1 });
    expect(console.warn).toHaveBeenCalledWith(
      "[search] hybrid fell back to lexical:",
      "openai down",
    );
  });

  it("degrades hybrid on a rate limit too, rather than refusing", async () => {
    stubDb([], "0");
    mockSemanticSearch.mockRejectedValue(new QueryRateLimitError(12));
    const res = await GET(req("?mode=hybrid&q=x"));
    expect(res.status).toBe(200);
    expect((await res.json()).degraded).toBe(true);
  });

  it("returns 429 with Retry-After when semantic mode is rate-limited", async () => {
    mockSemanticSearch.mockRejectedValue(new QueryRateLimitError(12));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await GET(req("?mode=semantic&q=x"));

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("12");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("returns 500 when semantic mode fails", async () => {
    mockSemanticSearch.mockRejectedValue(new Error("openai down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(req("?mode=semantic&q=x"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("openai down");
  });
});

// ─── GET — BPM, key and rating filters (#412) ───────────────────────────────

describe("GET /api/tracks/search — attribute filters", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("binds every filter into the lexical query and its count, after friend_id", async () => {
    stubDb([], "0");
    await GET(req("?q=house&friend_id=6&bpm_min=120.5&bpm_max=126&key=A%20minor&star_rating=4"));

    const [dataSql, dataParams] = mockDbQuery.mock.calls[0];
    expect(dataSql).toContain("t.bpm >= $2");
    expect(dataSql).toContain("t.bpm <= $3");
    expect(dataSql).toContain("LOWER(t.key) = LOWER($4)");
    // The viewer's rating (#1283), never tracks.star_rating.
    expect(dataSql).toContain("vr.user_id = $5::uuid");
    expect(dataSql).toContain("t.friend_id), 0) >= $6");
    expect(dataSql).not.toContain("t.star_rating");
    // friend + filters (viewer before its minimum) + q + limit + offset
    expect(dataParams).toEqual([6, 120.5, 126, "A minor", VIEWER.id, 4, "house", 20, 0]);
    const [countSql, countParams] = mockDbQuery.mock.calls[1];
    expect(countSql).toContain("t.friend_id), 0) >= $6");
    expect(countParams).toEqual([6, 120.5, 126, "A minor", VIEWER.id, 4, "house"]);
  });

  it("filters by the album's original year, else the track's (#1338)", async () => {
    stubDb([], "0");
    await GET(req("?friend_id=6&year_min=1958&year_max=1959"));
    const [dataSql, dataParams] = mockDbQuery.mock.calls[0];
    expect(dataSql).toContain("album_pressing_year(t.year)) >= $2");
    expect(dataSql).toContain("album_pressing_year(t.year)) <= $3");
    expect(dataParams).toEqual([6, 1958, 1959, 20, 0]);
  });

  it("returns 400 when year_min exceeds year_max", async () => {
    const res = await GET(req("?year_min=1970&year_max=1960"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("year_min must not exceed year_max");
  });

  it("keeps only tracks with a playable source when has_audio is set", async () => {
    stubDb([], "0");
    await GET(req("?q=house&has_audio=1"));
    const [dataSql, dataParams] = mockDbQuery.mock.calls[0];
    expect(dataSql).toContain("NULLIF(BTRIM(t.local_audio_url), '') IS NOT NULL");
    expect(dataParams).toEqual(["house", 20, 0]);
    expect(mockDbQuery.mock.calls[1][0]).toContain("NULLIF(BTRIM(t.local_audio_url), '')");
  });

  it("does not filter on audio unless has_audio is on", async () => {
    stubDb([], "0");
    await GET(req("?q=house&has_audio=0"));
    expect(mockDbQuery.mock.calls[0][0]).not.toContain("local_audio_url");
  });

  it("passes has_audio to the semantic leg", async () => {
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    await GET(req("?mode=semantic&q=dub&has_audio=true"));
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      expect.objectContaining({ attributes: expect.objectContaining({ hasAudio: true }) }),
    );
  });

  it("filters an empty-query listing too", async () => {
    stubDb([], "0");
    await GET(req("?key=%20Eb%20major%20"));
    const [sql, params] = mockDbQuery.mock.calls[0];
    expect(sql).toContain("LOWER(t.key) = LOWER($1)");
    expect(params).toEqual(["Eb major", 20, 0]);
  });

  it("passes the filters to the semantic leg", async () => {
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    await GET(req("?mode=semantic&q=dub&bpm_min=70&star_rating=3"));
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      expect.objectContaining({
        attributes: {
          bpmMin: 70,
          bpmMax: undefined,
          key: undefined,
          minStarRating: 3,
          ratingViewerId: VIEWER.id,
        },
      }),
    );
  });

  it("applies them to both hybrid legs", async () => {
    stubDb([], "0");
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    await GET(req("?mode=hybrid&q=dub&bpm_max=90"));

    const [lexSql, lexParams] = mockDbQuery.mock.calls[0];
    expect(lexSql).toContain("bpm <= $1");
    expect(lexParams).toEqual([90, "dub", 50, 0]);
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      expect.objectContaining({ attributes: expect.objectContaining({ bpmMax: 90 }) }),
    );
  });

  it.each([
    ["?bpm_min=fast", "a non-numeric BPM"],
    ["?bpm_min=120abc", "a partly numeric BPM"],
    ["?star_rating=6", "a rating above 5"],
    ["?star_rating=-1", "a negative rating"],
    ["?key=%20%20", "a blank key"],
  ])("returns 400 for %s (%s)", async (query) => {
    const res = await GET(req(query));
    expect(res.status).toBe(400);
    expect(mockDbQuery).not.toHaveBeenCalled();
  });

  it("returns 400 when bpm_min exceeds bpm_max", async () => {
    const res = await GET(req("?bpm_min=130&bpm_max=120"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/bpm_min must not exceed bpm_max/);
    expect(mockDbQuery).not.toHaveBeenCalled();
  });
});

// ─── GET — genre filter (#375) ──────────────────────────────────────────────

describe("GET /api/tracks/search — genre filter", () => {
  const filter = { ids: ["id-latin", "id-cumbia"], keys: ["cumbia", "latin"] };

  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("resolves every repeated genre and binds it into the query and its count", async () => {
    mockResolveGenreFilter.mockResolvedValue({ filter });
    stubDb([], "0");
    await GET(req("?genre=latin&genre=Salsa&friend_id=6"));

    expect(mockResolveGenreFilter).toHaveBeenCalledWith(["latin", "Salsa"], {
      includeSimilar: false,
      similarLimit: undefined,
      excludeSimilarIds: undefined,
    });
    const [dataSql, dataParams] = mockDbQuery.mock.calls[0];
    expect(dataSql).toContain("tg.genre_id = ANY($2::uuid[])");
    expect(dataParams).toEqual([6, filter.ids, filter.keys, 20, 0]);
    const [countSql, countParams] = mockDbQuery.mock.calls[1];
    expect(countSql).toContain("FROM tracks t");
    expect(countSql).toContain("tg.track_id = t.track_id");
    expect(countParams).toEqual([6, filter.ids, filter.keys]);
  });

  it("passes the resolved filter to the semantic leg", async () => {
    mockResolveGenreFilter.mockResolvedValue({ filter });
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    await GET(req("?mode=semantic&q=dub&genre=latin"));
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      expect.objectContaining({ attributes: expect.objectContaining({ genreFilter: filter }) }),
    );
  });

  it("rejects an unknown genre with 400 and names it", async () => {
    mockResolveGenreFilter.mockResolvedValue({ unknown: ["cumbiaa"] });
    const res = await GET(req("?genre=cumbiaa"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Unknown genre: cumbiaa", unknown: ["cumbiaa"] });
    expect(mockDbQuery).not.toHaveBeenCalled();
  });

  it("rejects more than 20 genres", async () => {
    const res = await GET(req("?" + Array.from({ length: 21 }, (_, i) => `genre=g${i}`).join("&")));
    expect(res.status).toBe(400);
    expect(mockResolveGenreFilter).not.toHaveBeenCalled();
  });

  it("adds no genre clause without a genre", async () => {
    stubDb([], "0");
    await GET(req("?q=dub"));
    expect(mockResolveGenreFilter).toHaveBeenCalledWith([], {
      includeSimilar: false,
      similarLimit: undefined,
      excludeSimilarIds: undefined,
    });
    expect(mockDbQuery.mock.calls[0][0]).not.toContain("tg.genre_id = ANY");
  });
});

// ─── GET — include_similar (#485) ───────────────────────────────────────────

const PORRO_ID = "11111111-1111-4111-8111-111111111111";

describe("GET /api/tracks/search — include_similar", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("passes include_similar, similar_limit and similar_exclude through to resolveGenreFilter", async () => {
    mockResolveGenreFilter.mockResolvedValue({
      filter: { ids: ["id-cumbia"], keys: ["cumbia"] },
      added: [],
    });
    stubDb([], "0");
    await GET(req(`?genre=cumbia&include_similar=1&similar_limit=3&similar_exclude=${PORRO_ID}`));

    expect(mockResolveGenreFilter).toHaveBeenCalledWith(["cumbia"], {
      includeSimilar: true,
      similarLimit: 3,
      excludeSimilarIds: [PORRO_ID],
    });
  });

  it("is off by default", async () => {
    mockResolveGenreFilter.mockResolvedValue({
      filter: { ids: ["id-cumbia"], keys: ["cumbia"] },
      added: [],
    });
    stubDb([], "0");
    await GET(req("?genre=cumbia"));

    expect(mockResolveGenreFilter).toHaveBeenCalledWith(["cumbia"], {
      includeSimilar: false,
      similarLimit: undefined,
      excludeSimilarIds: undefined,
    });
  });

  it("names the added genres in the response", async () => {
    mockResolveGenreFilter.mockResolvedValue({
      filter: { ids: ["id-cumbia", PORRO_ID], keys: ["cumbia", "porro"] },
      added: [{ id: PORRO_ID, name: "Porro", slug: "porro" }],
    });
    stubDb([], "0");
    const res = await GET(req("?genre=cumbia&include_similar=1"));
    const body = await res.json();
    expect(body.added_genres).toEqual([{ id: PORRO_ID, name: "Porro", slug: "porro" }]);
  });

  it("omits added_genres when widening added nothing", async () => {
    mockResolveGenreFilter.mockResolvedValue({
      filter: { ids: ["id-cumbia"], keys: ["cumbia"] },
      added: [],
    });
    stubDb([], "0");
    const res = await GET(req("?genre=cumbia&include_similar=1"));
    const body = await res.json();
    expect(body.added_genres).toBeUndefined();
  });

  it("names the added genres in the semantic leg's response too", async () => {
    mockResolveGenreFilter.mockResolvedValue({
      filter: { ids: ["id-cumbia", PORRO_ID], keys: ["cumbia", "porro"] },
      added: [{ id: PORRO_ID, name: "Porro", slug: "porro" }],
    });
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    const res = await GET(req("?mode=semantic&q=dub&genre=cumbia&include_similar=1"));
    const body = await res.json();
    expect(body.added_genres).toEqual([{ id: PORRO_ID, name: "Porro", slug: "porro" }]);
  });
});

// ─── GET — artist filter (#709) ─────────────────────────────────────────────

describe("GET /api/tracks/search — artist", () => {
  const meridian = { id: 9, name: "Meridian Brothers", slug: "meridian-brothers" };

  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("filters by credit, reading every artist value, and names the artists", async () => {
    mockResolveArtistFilter.mockResolvedValue({ ids: [9, 4], artists: [meridian] });
    stubDb([], "0");
    const res = await GET(req("?artist=meridian-brothers&artist=4&friend_id=6"));
    expect(res.status).toBe(200);
    expect(mockResolveArtistFilter).toHaveBeenCalledWith(["meridian-brothers", "4"]);
    const [dataSql, dataParams] = mockDbQuery.mock.calls[0];
    expect(dataSql).toContain("ta.artist_id = ANY($2::int[])");
    expect(dataParams).toEqual([6, [9, 4], 20, 0]);
    expect((await res.json()).filter_artists).toEqual([meridian]);
  });

  it("leaves filter_artists out without an artist filter", async () => {
    stubDb([], "0");
    const res = await GET(req("?q=dub"));
    expect(mockResolveArtistFilter).toHaveBeenCalledWith([]);
    expect(await res.json()).not.toHaveProperty("filter_artists");
    expect(mockDbQuery.mock.calls[0][0]).not.toContain("track_artists");
  });

  it("passes the artists to the semantic leg and echoes them", async () => {
    mockResolveArtistFilter.mockResolvedValue({ ids: [9], artists: [meridian] });
    mockSemanticSearch.mockResolvedValue(semanticResult([]));
    const res = await GET(req("?mode=semantic&q=dub&artist=meridian-brothers"));
    expect(mockSemanticSearch).toHaveBeenCalledWith(
      expect.objectContaining({ attributes: expect.objectContaining({ artistIds: [9] }) }),
    );
    expect((await res.json()).filter_artists).toEqual([meridian]);
  });

  it("rejects an unknown artist with 400 and names it", async () => {
    mockResolveArtistFilter.mockResolvedValue({ unknown: ["nobody"] });
    const res = await GET(req("?artist=nobody"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Unknown artist: nobody", unknown: ["nobody"] });
    expect(mockDbQuery).not.toHaveBeenCalled();
  });
});
