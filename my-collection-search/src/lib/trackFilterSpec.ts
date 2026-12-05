import { effectiveAlbumTaxonomySql } from "@/lib/genres/albumTaxonomySql";
/**
 * The `filter` string `/api/tracks/search` accepts, parsed into what it
 * actually means: an optional friend and a list of "missing X" checks. Both
 * the lexical query and the vector scan (#409) build their SQL from this, so
 * the filter chips mean the same thing in every search mode.
 */

export type TrackMissingFilter =
  | "local_audio"
  | "bpm_or_key"
  | "all_streaming_urls"
  | "apple_music_url"
  | "youtube_url"
  | "soundcloud_url";

export type TrackFilterSpec = {
  friendId?: number;
  missing: TrackMissingFilter[];
};

const ALL_STREAMING_URLS =
  "(apple_music_url IS NULL AND youtube_url IS NULL AND soundcloud_url IS NULL)";

/** Recognised substrings, in the order their clauses are emitted. */
const MISSING_MARKERS: [TrackMissingFilter, string][] = [
  ["local_audio", "local_audio_url IS NULL"],
  ["bpm_or_key", "(bpm IS NULL OR key IS NULL)"],
  ["all_streaming_urls", ALL_STREAMING_URLS],
  ["apple_music_url", "apple_music_url IS NULL"],
  ["youtube_url", "youtube_url IS NULL"],
  ["soundcloud_url", "soundcloud_url IS NULL"],
];

export function parseTrackFilterSpec(filter: string | undefined): TrackFilterSpec {
  if (!filter) return { missing: [] };
  const friendIdMatch = filter.match(/friend_id\s*=\s*(\d+)/i);
  return {
    ...(friendIdMatch ? { friendId: Number(friendIdMatch[1]) } : {}),
    missing: MISSING_MARKERS.filter(([, marker]) => filter.includes(marker)).map(([name]) => name),
  };
}

/** The SQL for one check, with columns qualified by `alias` when given. */
export function missingFilterClause(name: TrackMissingFilter, alias = ""): string {
  const col = (column: string) => (alias ? `${alias}.${column}` : column);
  switch (name) {
    case "local_audio":
      return `${col("local_audio_url")} IS NULL`;
    case "bpm_or_key":
      return `(${col("bpm")} IS NULL OR ${col("key")} IS NULL)`;
    case "all_streaming_urls":
      return `(${col("apple_music_url")} IS NULL AND ${col("youtube_url")} IS NULL AND ${col("soundcloud_url")} IS NULL)`;
    default:
      return `${col(name)} IS NULL`;
  }
}

/**
 * Attribute filters on `/api/tracks/search` (#412), applied in SQL in every
 * mode: in the lexical `WHERE` and inside the context vector scan.
 */
export type TrackAttributeFilters = {
  bpmMin?: number;
  bpmMax?: number;
  /** Exact, case-insensitive: `A minor` matches `a minor`, not `Am`. */
  key?: string;
  /** At least this many stars, by the viewer's own rating (#1283). */
  minStarRating?: number;
  /** The household profile whose ratings `minStarRating` reads. Required with it. */
  ratingViewerId?: string;
  /** Any of these genres or their subgenres (#375). */
  genreFilter?: GenreFilter;
  /** Credited to any of these artists (#709), already resolved to ids. */
  artistIds?: number[];
  /**
   * Only tracks the player can play: a non-blank `local_audio_url`, the same
   * rule as `audioSource` (@groovenet/player), which fails NO_AUDIO without it.
   */
  hasAudio?: boolean;
  /** Inclusive bounds on the album's original year, else the track's year (#1338). */
  yearMin?: number;
  yearMax?: number;
};

/**
 * The year an album sorts and filters by (#1338): its original year, else its
 * pressing year. Matches `albums_friend_effective_year_idx`, so keep the
 * expression as written.
 */
export function albumYearSql(alias = "a"): string {
  return `COALESCE(${alias}.original_year, album_pressing_year(${alias}.year))`;
}

/** The album's original year for the `tracks` row aliased `alias`, or null. */
export function trackOriginalYearSql(alias: string): string {
  return `(SELECT oy.original_year FROM albums oy
    WHERE oy.release_id = ${alias}.release_id AND oy.friend_id = ${alias}.friend_id)`;
}

/** The year a track filters by: its album's original year, else the track's own year. */
export function trackYearSql(alias: string): string {
  return `COALESCE(${trackOriginalYearSql(alias)}, album_pressing_year(${alias}.year))`;
}

/**
 * The earlier of the album's original year and the track's own year, ignoring
 * nulls (#1365): `trackYearSql`'s original year, but only where it moves the
 * year earlier. A reissue reads as its original; a track that already carries
 * an earlier year than its album (a compilation such as Kid A Mnesia) keeps it.
 * `LEAST` skips nulls, so either year alone stands. The era signal's opt-in
 * `original_earlier` year; not used to display, sort or filter.
 */
export function trackEarlierYearSql(alias: string): string {
  return `LEAST(${trackOriginalYearSql(alias)}, album_pressing_year(${alias}.year))`;
}

/** `expr` within the inclusive bounds; an unknown year never matches a bound. */
export function yearRangeClauses(
  expr: string,
  { min, max }: { min?: number; max?: number },
  bind: (value: unknown) => string,
): string[] {
  const clauses: string[] = [];
  if (min !== undefined) clauses.push(`${expr} >= ${bind(min)}`);
  if (max !== undefined) clauses.push(`${expr} <= ${bind(max)}`);
  return clauses;
}

/**
 * The viewer's rating of the `tracks` row aliased `alias`, 0 when unrated
 * (#1283): the value the deprecated `tracks.star_rating` held, so filters and
 * ranking keep their meaning. A correlated subquery with its own alias, so
 * the caller's unqualified columns stay unambiguous. `viewerRef` is the `$n`
 * bound to the viewer's user id.
 */
export function viewerRatingSql(alias: string, viewerRef: string): string {
  return `COALESCE((SELECT vr.rating FROM track_ratings vr
    WHERE vr.user_id = ${viewerRef}::uuid AND vr.track_id = ${alias}.track_id
      AND vr.friend_id = ${alias}.friend_id), 0)`;
}

/** Clauses for the set filters, binding each value through `bind` (which returns its `$n`). */
export function attributeFilterClauses(
  filters: TrackAttributeFilters,
  bind: (value: unknown) => string,
  alias = "",
): string[] {
  const col = (column: string) => (alias ? `${alias}.${column}` : column);
  const clauses: string[] = [];
  if (filters.bpmMin !== undefined) clauses.push(`${col("bpm")} >= ${bind(filters.bpmMin)}`);
  if (filters.bpmMax !== undefined) clauses.push(`${col("bpm")} <= ${bind(filters.bpmMax)}`);
  if (filters.key !== undefined) clauses.push(`LOWER(${col("key")}) = LOWER(${bind(filters.key)})`);
  if (filters.minStarRating !== undefined) {
    if (!alias || !filters.ratingViewerId) {
      throw new Error("A rating filter needs the tracks alias and the viewer");
    }
    const viewer = bind(filters.ratingViewerId);
    clauses.push(`${viewerRatingSql(alias, viewer)} >= ${bind(filters.minStarRating)}`);
  }
  if (filters.genreFilter !== undefined) {
    // The genre subqueries correlate with the outer row, so they need its alias.
    if (!alias) throw new Error("A genre filter needs the tracks alias");
    clauses.push(trackGenreFilterClause(filters.genreFilter, bind, alias));
  }
  if (filters.artistIds !== undefined) {
    if (!alias) throw new Error("An artist filter needs the tracks alias");
    clauses.push(trackArtistFilterClause(filters.artistIds, bind, alias));
  }
  if (filters.yearMin !== undefined || filters.yearMax !== undefined) {
    if (!alias) throw new Error("A year filter needs the tracks alias");
    clauses.push(
      ...yearRangeClauses(
        trackYearSql(alias),
        { min: filters.yearMin, max: filters.yearMax },
        bind,
      ),
    );
  }
  if (filters.hasAudio) clauses.push(`NULLIF(BTRIM(${col("local_audio_url")}), '') IS NOT NULL`);
  return clauses;
}

/**
 * A genre filter (#375), already resolved: the requested genres and every
 * genre beneath them, so filtering on `Latin` also finds `Cumbia`.
 */
export type GenreFilter = {
  /** Taxonomy ids, matched against a track's own genre links. */
  ids: string[];
  /** Their normalised names and aliases, matched against raw Discogs values. */
  keys: string[];
};

/** A genre a widened filter added (#485), named for the UI's removable chip. */
export type GenreFilterRef = {
  id: string;
  name: string;
  slug: string;
};

/** Whether `discogs` (an expression yielding text[]) holds a value spelled like one of `keysRef`. */
export function discogsGenreMatchSql(discogs: string, keysRef: string): string {
  return `EXISTS (
    SELECT 1 FROM unnest(${discogs}) AS discogs_genre(name)
    WHERE genre_normalize(discogs_genre.name) = ANY(${keysRef}::text[])
  )`;
}

/**
 * Track match for a genre filter. A track with genres of its own matches only
 * on those; one without falls back to its album's effective genres and styles
 * (or source copies for a track without an album row), so a reconciled `Cumbia` track on a `Salsa`
 * album is found by `cumbia`, not `salsa`. `alias` is the `tracks` alias.
 */
export function trackGenreFilterClause(
  filter: GenreFilter,
  bind: (value: unknown) => string,
  alias: string,
): string {
  const ownGenres = `FROM track_genres tg
      WHERE tg.track_id = ${alias}.track_id AND tg.friend_id = ${alias}.friend_id`;
  return `(
    EXISTS (SELECT 1 ${ownGenres} AND tg.genre_id = ANY(${bind(filter.ids)}::uuid[]))
    OR (
      NOT EXISTS (SELECT 1 ${ownGenres})
      AND ${discogsGenreMatchSql(effectiveAlbumTaxonomySql(alias), bind(filter.keys))}
    )
  )`;
}

/**
 * The share of an album's genre-tagged tracks that must carry the genre for
 * the album to match on them (#448): one Cumbia track among ten shouldn't
 * make the whole album Cumbia. As a fraction, so the SQL stays in integers.
 */
const ALBUM_TRACK_SHARE = { numerator: 1, denominator: 3 };

/**
 * Album match for a genre filter: the album's effective genres and styles,
 * or at least `ALBUM_TRACK_SHARE` of its live tracks with genre links linked
 * to one of the genres. Tracks with no links don't count either way. `alias`
 * is the `albums` alias.
 */
export function albumGenreFilterClause(
  filter: GenreFilter,
  bind: (value: unknown) => string,
  alias: string,
): string {
  const discogs = discogsGenreMatchSql(effectiveAlbumTaxonomySql(alias), bind(filter.keys));
  // DISTINCT: a track linked to two of the genres still counts once.
  const matching = `count(DISTINCT gt.track_id) FILTER (WHERE tg.genre_id = ANY(${bind(filter.ids)}::uuid[]))`;
  const tagged = "count(DISTINCT gt.track_id)";
  return `(
    ${discogs}
    OR EXISTS (
      SELECT 1
      FROM tracks gt
      JOIN track_genres tg ON tg.track_id = gt.track_id AND tg.friend_id = gt.friend_id
      WHERE gt.release_id = ${alias}.release_id
        AND gt.friend_id = ${alias}.friend_id
        AND gt.deleted_at IS NULL
      HAVING ${matching} > 0
        AND ${matching} * ${ALBUM_TRACK_SHARE.denominator} >= ${tagged} * ${ALBUM_TRACK_SHARE.numerator}
    )
  )`;
}

/**
 * Track match for an artist filter (#709), by artist id rather than the
 * artist string: the artist page's rule. A track with credits of its own
 * matches only on those; one without matches on its album's credits, so
 * `Meridian Brothers` finds every track of an album credited to
 * `Mexican Institute of Sound & Meridian Brothers`. `alias` is the `tracks` alias.
 */
export function trackArtistFilterClause(
  artistIds: number[],
  bind: (value: unknown) => string,
  alias: string,
): string {
  const ids = bind(artistIds);
  const ownCredits = `FROM track_artists ta
      WHERE ta.track_id = ${alias}.track_id AND ta.friend_id = ${alias}.friend_id`;
  return `(
    EXISTS (SELECT 1 ${ownCredits} AND ta.artist_id = ANY(${ids}::int[]))
    OR (
      NOT EXISTS (SELECT 1 ${ownCredits})
      AND EXISTS (
        SELECT 1 FROM albums fa JOIN album_artists aa ON aa.album_id = fa.id
        WHERE fa.release_id = ${alias}.release_id AND fa.friend_id = ${alias}.friend_id
          AND aa.artist_id = ANY(${ids}::int[])
      )
    )
  )`;
}

/**
 * Album match for an artist filter (#709): credited on the album, or on any
 * of its live tracks, so a `Various` compilation is found through the artists
 * its tracks credit (release 26715224). `alias` is the `albums` alias.
 */
export function albumArtistFilterClause(
  artistIds: number[],
  bind: (value: unknown) => string,
  alias: string,
): string {
  const ids = bind(artistIds);
  return `(
    EXISTS (SELECT 1 FROM album_artists aa
            WHERE aa.album_id = ${alias}.id AND aa.artist_id = ANY(${ids}::int[]))
    OR EXISTS (
      SELECT 1 FROM tracks ft
      JOIN track_artists ta ON ta.track_id = ft.track_id AND ta.friend_id = ft.friend_id
      WHERE ft.release_id = ${alias}.release_id AND ft.friend_id = ${alias}.friend_id
        AND ft.deleted_at IS NULL AND ta.artist_id = ANY(${ids}::int[])
    )
  )`;
}
