import { dbQuery } from "@/lib/serverDb";
import type { AlbumOwnership } from "@groovenet/contracts";
import type {
  DiscographyItem,
  DiscogsEntityProfile,
  ExploreCommunity,
  LabelReleaseItem,
  MasterDetail,
  MasterPressings,
  SearchMasterItem,
} from "@/lib/discogs/explore";
import type { DiscogsMasterVersion } from "@/server/services/discogsApiClient";

/**
 * The Discogs exploration cache (#1418) and the library reads that annotate it.
 * The cache is global (public Discogs data); library status is always joined
 * from one library's `albums` at read time.
 */

/** A cached listing: the parsed rows of every page fetched, with how deep it went. */
export type CachedListing<T> = {
  name: string | null;
  items: T[] | null;
  total_items: number | null;
  pages_fetched: number;
  truncated: boolean;
  fetched_at: Date | null;
};

export type ArtistCacheRow = CachedListing<DiscographyItem> & {
  profile: DiscogsEntityProfile | null;
  profile_fetched_at: Date | null;
};

export type ListingWrite<T> = {
  name: string | null;
  items: T[];
  total_items: number | null;
  pages_fetched: number;
  truncated: boolean;
};

export type SearchCacheRow = {
  query_key: string;
  items: SearchMasterItem[];
  total_items: number | null;
  pages_fetched: number;
  truncated: boolean;
  fetched_at: Date;
};

export type MasterRow = {
  master_id: number;
  status: "found" | "not_found" | "listed";
  year: number | null;
  title: string | null;
  artist: string | null;
  artists: MasterDetail["artists"] | null;
  styles: string[] | null;
  genres: string[] | null;
  thumb: string | null;
  main_release_id: number | null;
  tracklist: MasterDetail["tracklist"] | null;
  num_for_sale: number | null;
  lowest_price: number | null;
  community_have: number | null;
  community_want: number | null;
  community_at: Date | null;
  detail_fetched_at: Date | null;
  versions: DiscogsMasterVersion[] | null;
  versions_fetched_at: Date | null;
};

/** A master seen in a listing: what the listing said about it. */
export type ListedMaster = {
  master_id: number;
  title: string | null;
  artist: string | null;
  styles: string[] | null;
  genres: string[] | null;
  thumb: string | null;
  community: ExploreCommunity;
};

/** One album of a library that a Discogs result may be. */
export type LibraryMatchRow = {
  release_id: string;
  friend_id: number;
  ownership: AlbumOwnership;
  master_id: number | null;
};

export type ArtistLibraryCounts = { owned: number; wanted: number; passed: number };

/** Search rows older than this are deleted when a search is saved; they would never be used. */
const SEARCH_RETENTION_DAYS = 90;

const toNumber = (v: unknown): number | null => (v == null ? null : Number(v));

export class DiscogsExploreRepository {
  async getArtist(artistId: number): Promise<ArtistCacheRow | null> {
    const { rows } = await dbQuery<ArtistCacheRow>(
      `SELECT name, items, total_items, pages_fetched, truncated, fetched_at, profile, profile_fetched_at
         FROM discogs_artist_discography WHERE artist_id = $1`,
      [artistId],
    );
    return rows[0] ?? null;
  }

  /** Save a fetched discography, and the profile fetched with it when there is one. */
  async saveArtistDiscography(
    artistId: number,
    listing: ListingWrite<DiscographyItem>,
    profile: DiscogsEntityProfile | null,
  ): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_artist_discography
         (artist_id, name, items, total_items, pages_fetched, truncated, fetched_at, profile, profile_fetched_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, now(), $7::jsonb, CASE WHEN $7::jsonb IS NULL THEN NULL ELSE now() END)
       ON CONFLICT (artist_id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, discogs_artist_discography.name),
         items = EXCLUDED.items,
         total_items = EXCLUDED.total_items,
         pages_fetched = EXCLUDED.pages_fetched,
         truncated = EXCLUDED.truncated,
         fetched_at = now(),
         profile = COALESCE(EXCLUDED.profile, discogs_artist_discography.profile),
         profile_fetched_at = COALESCE(EXCLUDED.profile_fetched_at, discogs_artist_discography.profile_fetched_at)`,
      [
        artistId,
        listing.name,
        JSON.stringify(listing.items),
        listing.total_items,
        listing.pages_fetched,
        listing.truncated,
        profile ? JSON.stringify(profile) : null,
      ],
    );
  }

  /** Save an artist's profile alone; a cached discography is untouched. */
  async saveArtistProfile(profile: DiscogsEntityProfile): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_artist_discography (artist_id, name, profile, profile_fetched_at)
       VALUES ($1, $2, $3::jsonb, now())
       ON CONFLICT (artist_id) DO UPDATE SET
         name = EXCLUDED.name, profile = EXCLUDED.profile, profile_fetched_at = now()`,
      [profile.id, profile.name, JSON.stringify(profile)],
    );
  }

  async getLabel(labelId: number): Promise<CachedListing<LabelReleaseItem> | null> {
    const { rows } = await dbQuery<CachedListing<LabelReleaseItem>>(
      `SELECT name, items, total_items, pages_fetched, truncated, fetched_at
         FROM discogs_label_releases WHERE label_id = $1`,
      [labelId],
    );
    return rows[0] ?? null;
  }

  async saveLabel(labelId: number, listing: ListingWrite<LabelReleaseItem>): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_label_releases (label_id, name, items, total_items, pages_fetched, truncated, fetched_at)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, now())
       ON CONFLICT (label_id) DO UPDATE SET
         name = COALESCE(EXCLUDED.name, discogs_label_releases.name),
         items = EXCLUDED.items,
         total_items = EXCLUDED.total_items,
         pages_fetched = EXCLUDED.pages_fetched,
         truncated = EXCLUDED.truncated,
         fetched_at = now()`,
      [
        labelId,
        listing.name,
        JSON.stringify(listing.items),
        listing.total_items,
        listing.pages_fetched,
        listing.truncated,
      ],
    );
  }

  async getSearch(queryKey: string): Promise<SearchCacheRow | null> {
    const { rows } = await dbQuery<SearchCacheRow>(
      `SELECT query_key, items, total_items, pages_fetched, truncated, fetched_at
         FROM discogs_search_cache WHERE query_key = $1`,
      [queryKey],
    );
    return rows[0] ?? null;
  }

  /** Save a search, and drop searches too old to ever be used again. */
  async saveSearch(
    queryKey: string,
    query: Record<string, unknown>,
    listing: Omit<ListingWrite<SearchMasterItem>, "name">,
  ): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_search_cache (query_key, query, items, total_items, pages_fetched, truncated, fetched_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4, $5, $6, now())
       ON CONFLICT (query_key) DO UPDATE SET
         query = EXCLUDED.query,
         items = EXCLUDED.items,
         total_items = EXCLUDED.total_items,
         pages_fetched = EXCLUDED.pages_fetched,
         truncated = EXCLUDED.truncated,
         fetched_at = now()`,
      [
        queryKey,
        JSON.stringify(query),
        JSON.stringify(listing.items),
        listing.total_items,
        listing.pages_fetched,
        listing.truncated,
      ],
    );
    await dbQuery(
      `DELETE FROM discogs_search_cache WHERE fetched_at < now() - make_interval(days => $1)`,
      [SEARCH_RETENTION_DAYS],
    );
  }

  /**
   * The stored pressings of these masters (#1438), for settling a formatless
   * discography row by its main release. Only masters whose pressings were fetched.
   */
  async masterPressings(masterIds: number[]): Promise<Map<number, MasterPressings>> {
    if (masterIds.length === 0) return new Map();
    const { rows } = await dbQuery<{
      master_id: string;
      main_release_id: string | null;
      versions: DiscogsMasterVersion[];
    }>(
      `SELECT master_id, main_release_id, versions FROM discogs_masters
        WHERE master_id = ANY($1::bigint[]) AND versions IS NOT NULL`,
      [masterIds],
    );
    return new Map(
      rows.map((r) => [
        Number(r.master_id),
        { main_release_id: toNumber(r.main_release_id), versions: r.versions },
      ]),
    );
  }

  async getMaster(masterId: number): Promise<MasterRow | null> {
    const { rows } = await dbQuery<MasterRow>(
      `SELECT master_id, status, year, title, artist, artists, styles, genres, thumb,
              main_release_id, tracklist, num_for_sale, lowest_price, community_have,
              community_want, community_at, detail_fetched_at, versions, versions_fetched_at
         FROM discogs_masters WHERE master_id = $1`,
      [masterId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      ...row,
      master_id: Number(row.master_id),
      main_release_id: toNumber(row.main_release_id),
      lowest_price: toNumber(row.lowest_price),
    };
  }

  /**
   * Save a fetched master. It is a `/masters/{id}` read, so it writes the year
   * and `found` exactly as the year backfill does (#1331), plus the detail.
   * Community counts are left alone: masters do not carry them.
   */
  async saveMasterDetail(detail: MasterDetail): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_masters
         (master_id, year, status, fetched_at, title, artist, artists, styles, genres, thumb,
          main_release_id, tracklist, num_for_sale, lowest_price, detail_fetched_at)
       VALUES ($1, $2, 'found', now(), $3, $4, $5::jsonb, $6, $7, $8, $9, $10::jsonb, $11, $12, now())
       ON CONFLICT (master_id) DO UPDATE SET
         year = EXCLUDED.year, status = 'found', fetched_at = now(),
         title = EXCLUDED.title, artist = EXCLUDED.artist, artists = EXCLUDED.artists,
         styles = EXCLUDED.styles, genres = EXCLUDED.genres, thumb = EXCLUDED.thumb,
         main_release_id = EXCLUDED.main_release_id, tracklist = EXCLUDED.tracklist,
         num_for_sale = EXCLUDED.num_for_sale, lowest_price = EXCLUDED.lowest_price,
         detail_fetched_at = now()`,
      [
        detail.master_id,
        detail.year,
        detail.title,
        detail.artist,
        JSON.stringify(detail.artists),
        detail.styles,
        detail.genres,
        detail.thumb,
        detail.main_release_id,
        JSON.stringify(detail.tracklist),
        detail.num_for_sale,
        detail.lowest_price,
      ],
    );
  }

  /** A master Discogs no longer has, as the year backfill records it, so neither asks again soon. */
  async saveMasterNotFound(masterId: number): Promise<void> {
    await dbQuery(
      `INSERT INTO discogs_masters (master_id, year, status, fetched_at, detail_fetched_at)
       VALUES ($1, NULL, 'not_found', now(), now())
       ON CONFLICT (master_id) DO UPDATE SET
         year = NULL, status = 'not_found', fetched_at = now(), detail_fetched_at = now()`,
      [masterId],
    );
  }

  async saveMasterVersions(masterId: number, versions: DiscogsMasterVersion[]): Promise<void> {
    await dbQuery(
      `UPDATE discogs_masters SET versions = $2::jsonb, versions_fetched_at = now() WHERE master_id = $1`,
      [masterId, JSON.stringify(versions)],
    );
  }

  /**
   * Record masters seen in a listing (search, discography). A new one is
   * `listed`, with no year, so the year backfill still fetches it. An existing
   * one keeps its own fields and status and only takes counts the listing had.
   */
  async upsertListedMasters(masters: ListedMaster[]): Promise<void> {
    const unique = [...new Map(masters.map((m) => [m.master_id, m])).values()];
    if (unique.length === 0) return;
    await dbQuery(
      `INSERT INTO discogs_masters
         (master_id, status, fetched_at, title, artist, styles, genres, thumb,
          community_have, community_want, community_at)
       SELECT r.master_id, 'listed', now(), r.title, r.artist, r.styles, r.genres, r.thumb,
              r.have, r.want,
              CASE WHEN r.have IS NULL AND r.want IS NULL THEN NULL ELSE now() END
         FROM jsonb_to_recordset($1::jsonb) AS r(
           master_id bigint, title text, artist text, styles text[], genres text[],
           thumb text, have integer, want integer)
       ON CONFLICT (master_id) DO UPDATE SET
         title = COALESCE(discogs_masters.title, EXCLUDED.title),
         artist = COALESCE(discogs_masters.artist, EXCLUDED.artist),
         styles = COALESCE(discogs_masters.styles, EXCLUDED.styles),
         genres = COALESCE(discogs_masters.genres, EXCLUDED.genres),
         thumb = COALESCE(discogs_masters.thumb, EXCLUDED.thumb),
         community_have = COALESCE(EXCLUDED.community_have, discogs_masters.community_have),
         community_want = COALESCE(EXCLUDED.community_want, discogs_masters.community_want),
         community_at = COALESCE(EXCLUDED.community_at, discogs_masters.community_at)`,
      [
        JSON.stringify(
          unique.map((m) => ({
            master_id: m.master_id,
            title: m.title,
            artist: m.artist,
            styles: m.styles,
            genres: m.genres,
            thumb: m.thumb,
            have: m.community.have,
            want: m.community.want,
          })),
        ),
      ],
    );
  }

  /**
   * The albums of one library that are any of these masters or releases. A
   * master is known only for albums whose release was parsed
   * (`album_release_facts`); the caller falls back to the release id.
   */
  async libraryMatches(
    friendId: number,
    masterIds: number[],
    releaseIds: number[],
  ): Promise<LibraryMatchRow[]> {
    if (masterIds.length === 0 && releaseIds.length === 0) return [];
    const { rows } = await dbQuery<LibraryMatchRow>(
      `SELECT a.release_id, a.friend_id, a.ownership, f.master_id
         FROM albums a
         LEFT JOIN album_release_facts f ON f.album_id = a.id
        WHERE a.friend_id = $1
          AND (f.master_id = ANY($2::bigint[]) OR a.release_id = ANY($3::text[]))`,
      [friendId, masterIds, releaseIds.map(String)],
    );
    return rows.map((r) => ({ ...r, master_id: toNumber(r.master_id) }));
  }

  /** Masters of these releases, from any library's parsed facts: Discogs data, so global. */
  async mastersForReleases(releaseIds: number[]): Promise<Map<number, number>> {
    if (releaseIds.length === 0) return new Map();
    const { rows } = await dbQuery<{ release_id: string; master_id: string }>(
      `SELECT DISTINCT a.release_id, f.master_id
         FROM albums a JOIN album_release_facts f ON f.album_id = a.id
        WHERE a.release_id = ANY($1::text[]) AND f.master_id IS NOT NULL`,
      [releaseIds.map(String)],
    );
    return new Map(rows.map((r) => [Number(r.release_id), Number(r.master_id)]));
  }

  /** Albums per ownership in one library credited (as primary) to each Discogs artist. */
  async artistLibraryCounts(
    friendId: number,
    discogsArtistIds: number[],
  ): Promise<Map<number, ArtistLibraryCounts>> {
    if (discogsArtistIds.length === 0) return new Map();
    const { rows } = await dbQuery<{
      discogs_artist_id: string;
      owned: number;
      wanted: number;
      passed: number;
    }>(
      `SELECT ar.discogs_artist_id,
              COUNT(DISTINCT a.id) FILTER (WHERE a.ownership = 'owned')::int AS owned,
              COUNT(DISTINCT a.id) FILTER (WHERE a.ownership = 'wanted')::int AS wanted,
              COUNT(DISTINCT a.id) FILTER (WHERE a.ownership = 'passed')::int AS passed
         FROM artists ar
         JOIN album_artists aa ON aa.artist_id = ar.id AND aa.role = 'primary'
         JOIN albums a ON a.id = aa.album_id AND a.friend_id = $1
        WHERE ar.discogs_artist_id = ANY($2::bigint[])
        GROUP BY ar.discogs_artist_id`,
      [friendId, discogsArtistIds],
    );
    return new Map(
      rows.map((r) => [
        Number(r.discogs_artist_id),
        { owned: r.owned, wanted: r.wanted, passed: r.passed },
      ]),
    );
  }

  /** The Discogs id of a library artist, by slug; null when unknown or without one. */
  async findArtistDiscogsIdBySlug(slug: string): Promise<number | null> {
    const { rows } = await dbQuery<{ discogs_artist_id: string | null }>(
      `SELECT discogs_artist_id FROM artists WHERE slug = $1`,
      [slug],
    );
    return toNumber(rows[0]?.discogs_artist_id ?? null);
  }

  /** Every label name in one library, with a few of its releases, to resolve a label slug. */
  async listLibraryLabels(friendId: number): Promise<{ label: string; release_ids: string[] }[]> {
    const { rows } = await dbQuery<{ label: string; release_ids: string[] }>(
      `SELECT label, (array_agg(release_id ORDER BY release_id))[1:5] AS release_ids
         FROM albums
        WHERE friend_id = $1 AND label IS NOT NULL AND btrim(label) <> ''
        GROUP BY label`,
      [friendId],
    );
    return rows;
  }
}

export const discogsExploreRepository = new DiscogsExploreRepository();
