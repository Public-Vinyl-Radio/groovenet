import type { AlbumContextStatus, AlbumExternalId } from "@groovenet/contracts";
import {
  assessAlbumCandidates,
  discographyIds,
  discographySearchUrl,
  ENTITY_BATCH,
  entitiesUrl,
  musicBrainzReleaseGroupUrl,
  wikidataUrl,
  type AlbumMatchInput,
  type DiscographySearchPayload,
} from "@/lib/openData/albumMatching";
import {
  parseWikipediaSummary,
  preferredArticle,
  wikipediaSummaryUrl,
  type WikidataEntity,
  type WikipediaSummary,
  type WikipediaSummaryPayload,
} from "@/lib/openData/matching";
import type { OpenDataHttp } from "./openDataHttp";

export type AlbumContextInput = AlbumMatchInput;
export type AlbumExternalIdInput = AlbumExternalId;
export type AlbumContextResult = {
  status: AlbumContextStatus;
  ids: AlbumExternalIdInput[];
  summary: WikipediaSummary | null;
  /** Why the match came out as it did: shown in run errors and tests, never on the page. */
  reason: string;
};

type Http = Pick<OpenDataHttp, "json">;
/** Discographies already read in this run, by artist item: several albums share one artist. */
export type DiscographyCache = Map<string, Promise<WikidataEntity[]>>;

/** At most this many album artists are looked up per album (a split LP has two). */
const ARTISTS_PER_ALBUM = 3;

async function readDiscography(http: Http, artistQid: string): Promise<WikidataEntity[]> {
  const ids = discographyIds(
    await http.json<DiscographySearchPayload>(discographySearchUrl(artistQid)),
  );
  const entities: WikidataEntity[] = [];
  for (let i = 0; i < ids.length; i += ENTITY_BATCH) {
    const payload = await http.json<{ entities?: Record<string, WikidataEntity> }>(
      entitiesUrl(ids.slice(i, i + ENTITY_BATCH)),
    );
    entities.push(...Object.values(payload?.entities ?? {}));
  }
  return entities;
}

function discography(http: Http, cache: DiscographyCache, artistQid: string) {
  let entry = cache.get(artistQid);
  if (!entry) {
    entry = readDiscography(http, artistQid);
    // A failed read is retried by the next album rather than cached.
    entry.catch(() => cache.delete(artistQid));
    cache.set(artistQid, entry);
  }
  return entry;
}

/**
 * Matches one album work (#1371). Only for albums whose artist already has a
 * confident Wikidata item (the artist backfill, #1333): the artist's
 * discography is read from Wikidata, and the album is the item listing its
 * Discogs master, else the single exact title match. A Wikipedia summary is
 * fetched only for a confident match, and kept only when the article is a
 * standard page about that same item: a disambiguation page or an article on
 * another item shows nothing.
 */
export async function matchAlbumContext(
  album: AlbumContextInput,
  http: Http,
  cache: DiscographyCache = new Map(),
): Promise<AlbumContextResult> {
  const artists = [...new Set(album.artist_wikidata)].slice(0, ARTISTS_PER_ALBUM);
  if (artists.length === 0) {
    return {
      status: "no_match",
      ids: [],
      summary: null,
      reason: "No album artist has a confident Wikidata item",
    };
  }
  const entities = (await Promise.all(artists.map((qid) => discography(http, cache, qid)))).flat();
  const assessment = assessAlbumCandidates(entities, { ...album, artist_wikidata: artists });
  if (assessment.status === "no_match") {
    return { status: "no_match", ids: [], summary: null, reason: assessment.reason };
  }

  const { candidate, confident, confidence, method } = assessment;
  const ids: AlbumExternalIdInput[] = [
    {
      source: "wikidata",
      external_id: candidate.id,
      url: wikidataUrl(candidate.id),
      match_method: method,
      confidence,
      confident,
    },
  ];
  if (!confident) {
    return { status: "unconfirmed", ids, summary: null, reason: assessment.reason };
  }

  if (candidate.musicbrainz_release_group) {
    ids.push({
      source: "musicbrainz",
      external_id: candidate.musicbrainz_release_group,
      url: musicBrainzReleaseGroupUrl(candidate.musicbrainz_release_group),
      match_method: "wikidata",
      confidence,
      confident: true,
    });
  }

  let summary: WikipediaSummary | null = null;
  let reason = assessment.reason;
  const article = preferredArticle(candidate, null);
  if (article) {
    const parsed = parseWikipediaSummary(
      await http.json<WikipediaSummaryPayload>(wikipediaSummaryUrl(article)),
      article,
    );
    if (parsed.kind === "disambiguation") {
      reason = `${reason}; its article is a disambiguation page`;
    } else if (parsed.kind === "article" && parsed.wikidata && parsed.wikidata !== candidate.id) {
      reason = `${reason}; its article is about ${parsed.wikidata}`;
    } else if (parsed.kind === "article") {
      summary = parsed.summary;
      ids.push({
        source: "wikipedia",
        external_id: `${summary.lang}:${summary.title}`,
        url: summary.article_url,
        match_method: "wikidata",
        confidence,
        confident: true,
      });
    }
  }
  return { status: "matched", ids, summary, reason };
}
