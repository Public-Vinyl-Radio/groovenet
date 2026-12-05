import { describe, expect, it } from "vitest";
import {
  albumYearSql,
  trackEarlierYearSql,
  trackOriginalYearSql,
  trackYearSql,
  yearRangeClauses,
  albumArtistFilterClause,
  albumGenreFilterClause,
  attributeFilterClauses,
  missingFilterClause,
  parseTrackFilterSpec,
  trackArtistFilterClause,
  trackGenreFilterClause,
  viewerRatingSql,
} from "../trackFilterSpec";

describe("parseTrackFilterSpec", () => {
  it("is empty for no filter", () => {
    expect(parseTrackFilterSpec(undefined)).toEqual({ missing: [] });
    expect(parseTrackFilterSpec("")).toEqual({ missing: [] });
  });

  it("reads the friend and every chip, in emission order", () => {
    expect(
      parseTrackFilterSpec(
        "soundcloud_url IS NULL AND friend_id = 4 AND local_audio_url IS NULL AND (bpm IS NULL OR key IS NULL)",
      ),
    ).toEqual({ friendId: 4, missing: ["local_audio", "bpm_or_key", "soundcloud_url"] });
  });

  it("treats the all-streaming chip as also matching each single-url check", () => {
    expect(
      parseTrackFilterSpec(
        "(apple_music_url IS NULL AND youtube_url IS NULL AND soundcloud_url IS NULL)",
      ).missing,
    ).toEqual(["all_streaming_urls", "apple_music_url", "youtube_url", "soundcloud_url"]);
  });
});

describe("missingFilterClause", () => {
  it("leaves columns bare without an alias", () => {
    expect(missingFilterClause("local_audio")).toBe("local_audio_url IS NULL");
    expect(missingFilterClause("youtube_url")).toBe("youtube_url IS NULL");
  });

  it("qualifies every column with an alias", () => {
    expect(missingFilterClause("bpm_or_key", "t")).toBe("(t.bpm IS NULL OR t.key IS NULL)");
    expect(missingFilterClause("all_streaming_urls", "t")).toBe(
      "(t.apple_music_url IS NULL AND t.youtube_url IS NULL AND t.soundcloud_url IS NULL)",
    );
    expect(missingFilterClause("apple_music_url", "t")).toBe("t.apple_music_url IS NULL");
  });
});

describe("attributeFilterClauses", () => {
  const binder = () => {
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };
    return { values, bind };
  };

  it("emits nothing for no filters", () => {
    const { values, bind } = binder();
    expect(attributeFilterClauses({}, bind)).toEqual([]);
    expect(values).toEqual([]);
  });

  it("binds each set filter in order, qualified by the alias", () => {
    const { values, bind } = binder();
    expect(
      attributeFilterClauses(
        { bpmMin: 120, bpmMax: 126, key: "A minor", minStarRating: 4, ratingViewerId: "u1" },
        bind,
        "t",
      ),
    ).toEqual([
      "t.bpm >= $1",
      "t.bpm <= $2",
      "LOWER(t.key) = LOWER($3)",
      `${viewerRatingSql("t", "$4")} >= $5`,
    ]);
    expect(values).toEqual([120, 126, "A minor", "u1", 4]);
  });

  it("keeps only playable tracks: a non-blank local_audio_url, binding nothing", () => {
    const { values, bind } = binder();
    expect(attributeFilterClauses({ hasAudio: true }, bind, "t")).toEqual([
      "NULLIF(BTRIM(t.local_audio_url), '') IS NOT NULL",
    ]);
    expect(attributeFilterClauses({ hasAudio: true }, bind)).toEqual([
      "NULLIF(BTRIM(local_audio_url), '') IS NOT NULL",
    ]);
    expect(attributeFilterClauses({ hasAudio: false }, bind, "t")).toEqual([]);
    expect(values).toEqual([]);
  });

  it("keeps a zero, which is a real bound", () => {
    const { values, bind } = binder();
    expect(attributeFilterClauses({ minStarRating: 0, ratingViewerId: "u1" }, bind, "t")).toEqual([
      `${viewerRatingSql("t", "$1")} >= $2`,
    ]);
    expect(values).toEqual(["u1", 0]);
  });

  it("reads the viewer's rating, 0 when unrated, never tracks.star_rating (#1283)", () => {
    const sql = viewerRatingSql("t", "$9");
    expect(sql).toContain("FROM track_ratings vr");
    expect(sql).toContain("vr.user_id = $9::uuid");
    expect(sql).toContain("vr.track_id = t.track_id");
    expect(sql).toContain("vr.friend_id = t.friend_id), 0)");
    expect(sql).not.toContain("star_rating");
  });

  it.each([
    [{ minStarRating: 3 }, "t"],
    [{ minStarRating: 3, ratingViewerId: "u1" }, ""],
  ])("refuses a rating filter without the viewer and the alias: %j %j", (filters, alias) => {
    const { bind } = binder();
    expect(() => attributeFilterClauses(filters, bind, alias)).toThrow(/viewer/);
  });
});

describe("genre filter clauses (#375)", () => {
  const filter = { ids: ["id-latin", "id-cumbia"], keys: ["cumbia", "latin"] };
  const binder = () => {
    const values: unknown[] = [];
    return {
      values,
      bind: (value: unknown) => {
        values.push(value);
        return `$${values.length}`;
      },
    };
  };

  it("matches a track on its own genres, else on its Discogs genres and styles", () => {
    const { values, bind } = binder();
    const sql = trackGenreFilterClause(filter, bind, "t");
    expect(values).toEqual([filter.ids, filter.keys]);
    expect(sql).toContain("tg.track_id = t.track_id AND tg.friend_id = t.friend_id");
    expect(sql).toContain("tg.genre_id = ANY($1::uuid[])");
    // The Discogs fallback applies only to a track with no genre links at all.
    expect(sql).toMatch(/OR \(\s*NOT EXISTS \(SELECT 1 FROM track_genres tg/);
    expect(sql).toContain(
      "unnest(effective_album_taxonomy_values(t.release_id::text, t.friend_id, 'genres', t.genres) || effective_album_taxonomy_values(t.release_id::text, t.friend_id, 'styles', t.styles))",
    );
    expect(sql).toContain("genre_normalize(discogs_genre.name) = ANY($2::text[])");
  });

  it("matches an album on its Discogs values or a third of its tagged live tracks", () => {
    const { values, bind } = binder();
    const sql = albumGenreFilterClause(filter, bind, "a");
    expect(values).toEqual([filter.keys, filter.ids]);
    expect(sql).toContain(
      "unnest(effective_album_taxonomy_values(a.release_id::text, a.friend_id, 'genres', a.genres) || effective_album_taxonomy_values(a.release_id::text, a.friend_id, 'styles', a.styles))",
    );
    expect(sql).toContain("genre_normalize(discogs_genre.name) = ANY($1::text[])");
    expect(sql).toContain("gt.release_id = a.release_id");
    expect(sql).toContain("gt.deleted_at IS NULL");
    expect(sql).toContain("tg.genre_id = ANY($2::uuid[])");
    // The inner join leaves untagged tracks out of the share.
    expect(sql).toContain("JOIN track_genres tg");
    const matching = "count(DISTINCT gt.track_id) FILTER (WHERE tg.genre_id = ANY($2::uuid[]))";
    expect(sql).toContain(`HAVING ${matching} > 0`);
    expect(sql).toContain(`${matching} * 3 >= count(DISTINCT gt.track_id) * 1`);
  });

  it("is emitted with the other attribute filters, after them", () => {
    const { values, bind } = binder();
    const clauses = attributeFilterClauses({ bpmMin: 120, genreFilter: filter }, bind, "t");
    expect(clauses).toHaveLength(2);
    expect(clauses[0]).toBe("t.bpm >= $1");
    expect(clauses[1]).toContain("tg.genre_id = ANY($2::uuid[])");
    expect(values).toEqual([120, filter.ids, filter.keys]);
  });

  it("needs the tracks alias, since its subqueries correlate with the row", () => {
    expect(() => attributeFilterClauses({ genreFilter: filter }, () => "$1")).toThrow(
      "needs the tracks alias",
    );
  });
});

describe("artist filter clauses (#709)", () => {
  const binder = () => {
    const values: unknown[] = [];
    return { values, bind: (value: unknown) => `$${values.push(value)}` };
  };

  it("matches a track's own credits, else its album's, binding the ids once", () => {
    const { values, bind } = binder();
    const sql = trackArtistFilterClause([4, 9], bind, "t");
    expect(values).toEqual([[4, 9]]);
    expect(sql).toContain("ta.track_id = t.track_id AND ta.friend_id = t.friend_id");
    expect(sql).toContain("ta.artist_id = ANY($1::int[])");
    expect(sql).toContain("NOT EXISTS (SELECT 1 FROM track_artists ta");
    expect(sql).toContain("fa.release_id = t.release_id AND fa.friend_id = t.friend_id");
    expect(sql).toContain("aa.artist_id = ANY($1::int[])");
  });

  it("matches an album's credits, or any live track's", () => {
    const { values, bind } = binder();
    const sql = albumArtistFilterClause([4], bind, "a");
    expect(values).toEqual([[4]]);
    expect(sql).toContain("aa.album_id = a.id AND aa.artist_id = ANY($1::int[])");
    expect(sql).toContain("ft.release_id = a.release_id AND ft.friend_id = a.friend_id");
    expect(sql).toContain("ft.deleted_at IS NULL");
  });

  it("is one of the attribute clauses, and needs the tracks alias", () => {
    const { bind } = binder();
    const clauses = attributeFilterClauses({ artistIds: [4] }, bind, "t");
    expect(clauses).toHaveLength(1);
    expect(clauses[0]).toContain("track_artists");
    expect(() => attributeFilterClauses({ artistIds: [4] }, () => "$1")).toThrow(
      "An artist filter needs the tracks alias",
    );
  });
});

describe("year filters (#1338)", () => {
  const binder = () => {
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };
    return { values, bind };
  };

  it("sorts and filters an album by its original year, else its pressing year", () => {
    expect(albumYearSql()).toBe("COALESCE(a.original_year, album_pressing_year(a.year))");
    expect(albumYearSql("x")).toBe("COALESCE(x.original_year, album_pressing_year(x.year))");
  });

  it("reads a track's year from its album's original year, else its own", () => {
    expect(trackOriginalYearSql("t")).toContain(
      "oy.release_id = t.release_id AND oy.friend_id = t.friend_id",
    );
    expect(trackYearSql("t")).toBe(
      `COALESCE(${trackOriginalYearSql("t")}, album_pressing_year(t.year))`,
    );
  });

  it("takes the earlier of the album's original year and the track's own (#1365)", () => {
    expect(trackEarlierYearSql("t")).toBe(
      `LEAST(${trackOriginalYearSql("t")}, album_pressing_year(t.year))`,
    );
  });

  it("binds the bounds that are set, inclusive", () => {
    const { values, bind } = binder();
    expect(yearRangeClauses("y", { min: 1960, max: 1969 }, bind)).toEqual(["y >= $1", "y <= $2"]);
    expect(values).toEqual([1960, 1969]);
    expect(yearRangeClauses("y", {}, bind)).toEqual([]);
    expect(yearRangeClauses("y", { max: 1979 }, bind)).toEqual(["y <= $3"]);
  });

  it("is one of the attribute clauses, and needs the tracks alias", () => {
    const { values, bind } = binder();
    expect(attributeFilterClauses({ yearMin: 1958, yearMax: 1959 }, bind, "t")).toEqual([
      `${trackYearSql("t")} >= $1`,
      `${trackYearSql("t")} <= $2`,
    ]);
    expect(values).toEqual([1958, 1959]);
    expect(() => attributeFilterClauses({ yearMin: 1958 }, () => "$1")).toThrow(
      "A year filter needs the tracks alias",
    );
  });
});
