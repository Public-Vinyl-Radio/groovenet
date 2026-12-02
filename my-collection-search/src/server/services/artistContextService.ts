import {
  assessWikidataEntity,
  decideCommonsLicence,
  musicBrainzRelations,
  musicBrainzUrl,
  nameSearchConfidence,
  parseDiscogsLinks,
  parseWikipediaSummary,
  preferredArticle,
  searchableName,
  topSearchHit,
  wikidataUrl,
  wikipediaSummaryUrl,
  type CommonsImage,
  type CommonsImageInfo,
  type ExternalIdInput,
  type MusicBrainzArtistPayload,
  type MusicBrainzSearchPayload,
  type WikidataEntity,
  type WikidataFacts,
  type WikipediaLink,
  type WikipediaSummary,
  type WikipediaSummaryPayload,
} from "@/lib/openData/matching";
import type { OpenDataHttp } from "./openDataHttp";

export type ArtistContextInput = {
  name: string;
  discogs_artist_id: string | null;
  urls: unknown;
};
export type ArtistContextStatus = "matched" | "unconfirmed" | "no_match" | "disambiguation";
export type ArtistContextResult = {
  status: ArtistContextStatus;
  ids: ExternalIdInput[];
  summary: WikipediaSummary | null;
  image: CommonsImage | null;
  /** Why a Commons file was not used, when there was one. */
  image_skipped: string | null;
};

type Http = Pick<OpenDataHttp, "json">;
type Method = ExternalIdInput["match_method"];

async function fetchSummary(http: Http, link: WikipediaLink) {
  return parseWikipediaSummary(
    await http.json<WikipediaSummaryPayload>(wikipediaSummaryUrl(link)),
    link,
  );
}

async function fetchEntity(http: Http, id: string, discogsId: string | null) {
  const payload = await http.json<{ entities?: Record<string, WikidataEntity> }>(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${id}&props=claims%7Csitelinks&format=json`,
  );
  return assessWikidataEntity(payload?.entities?.[id], discogsId);
}

async function fetchCommons(http: Http, file: string) {
  const title = `File:${file}`;
  const payload = await http.json<{
    query?: { pages?: { missing?: boolean; imageinfo?: CommonsImageInfo[] }[] };
  }>(
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo" +
      "&iiprop=url%7Cmime%7Cextmetadata&iiurlwidth=1200" +
      "&iiextmetadatafilter=License%7CLicenseShortName%7CLicenseUrl%7CArtist%7CCredit%7CAttributionRequired%7CNonFree" +
      `&titles=${encodeURIComponent(title)}`,
  );
  const page = payload?.query?.pages?.[0];
  return decideCommonsLicence(page && !page.missing ? page.imageinfo?.[0] : null);
}

/**
 * Matches one artist through the links Discogs already has (#1330: 59% link
 * Wikipedia, almost none link Wikidata or MusicBrainz):
 *
 * Discogs `urls` → Wikipedia article → its Wikidata item → Commons image (P18)
 * and MusicBrainz ID (P434). Text and images come only from a confident item.
 * Without one, a MusicBrainz name search is the fallback: confident only when
 * that MusicBrainz artist links back to this Discogs artist, otherwise stored
 * as a hint. Never fetches Bandcamp.
 */
export async function matchArtistContext(
  artist: ArtistContextInput,
  http: Http,
): Promise<ArtistContextResult> {
  const links = parseDiscogsLinks(artist.urls);
  const ids: ExternalIdInput[] = [];
  const add = (id: ExternalIdInput) => {
    if (!ids.some((existing) => existing.source === id.source)) ids.push(id);
  };
  let summary: WikipediaSummary | null = null;
  let linkedArticle: WikipediaLink | null = null;
  let disambiguation = false;
  let facts: WikidataFacts | null = null;
  let factsMethod: Method = "discogs_link";
  let factsBase = 1;

  if (links.musicbrainz) {
    add({
      source: "musicbrainz",
      external_id: links.musicbrainz,
      url: musicBrainzUrl(links.musicbrainz),
      match_method: "discogs_link",
      confidence: 0.9,
      confident: true,
    });
  }

  let entityId = links.wikidata;
  const firstLink = links.wikipedia[0];
  if (firstLink) {
    const parsed = await fetchSummary(http, firstLink);
    if (parsed.kind === "disambiguation") disambiguation = true;
    if (parsed.kind === "article") {
      linkedArticle = firstLink;
      summary = parsed.summary;
      entityId ??= parsed.wikidata;
    }
  }
  if (entityId) facts = await fetchEntity(http, entityId, artist.discogs_artist_id);

  const knownMusicBrainz =
    ids.some((id) => id.source === "musicbrainz") ||
    (facts?.assessment.confident === true && facts.musicbrainz !== null);
  if (!knownMusicBrainz) {
    const hit = topSearchHit(
      await http.json<MusicBrainzSearchPayload>(
        `https://musicbrainz.org/ws/2/artist?fmt=json&limit=5&query=${encodeURIComponent(
          `artist:"${searchableName(artist.name)}"`,
        )}`,
      ),
    );
    if (hit && artist.discogs_artist_id && hit.score >= 90) {
      const relations = musicBrainzRelations(
        await http.json<MusicBrainzArtistPayload>(
          `https://musicbrainz.org/ws/2/artist/${hit.id}?inc=url-rels&fmt=json`,
        ),
        artist.discogs_artist_id,
      );
      if (relations.discogsBacklink) {
        add({
          source: "musicbrainz",
          external_id: hit.id,
          url: musicBrainzUrl(hit.id),
          match_method: "musicbrainz_backlink",
          confidence: 0.95,
          confident: true,
        });
        if (!facts && relations.wikidata) {
          facts = await fetchEntity(http, relations.wikidata, artist.discogs_artist_id);
          factsMethod = "musicbrainz_link";
          factsBase = 0.95;
        }
      }
    }
    if (hit && !ids.some((id) => id.source === "musicbrainz")) {
      add({
        source: "musicbrainz",
        external_id: hit.id,
        url: musicBrainzUrl(hit.id),
        match_method: "name_search",
        confidence: nameSearchConfidence(hit),
        confident: false,
      });
    }
  }

  let image: CommonsImage | null = null;
  let imageSkipped: string | null = null;
  if (facts) {
    const { confident } = facts.assessment;
    const confidence = Math.min(factsBase, facts.assessment.confidence);
    add({
      source: "wikidata",
      external_id: facts.id,
      url: wikidataUrl(facts.id),
      match_method: factsMethod,
      confidence,
      confident,
    });
    if (confident) {
      if (facts.musicbrainz) {
        add({
          source: "musicbrainz",
          external_id: facts.musicbrainz,
          url: musicBrainzUrl(facts.musicbrainz),
          match_method: "wikidata",
          confidence,
          confident: true,
        });
      }
      const article = preferredArticle(facts, linkedArticle);
      if (article && !(summary && summary.lang === article.lang)) {
        const parsed = await fetchSummary(http, article);
        summary = parsed.kind === "article" ? parsed.summary : null;
      }
      if (summary) {
        add({
          source: "wikipedia",
          external_id: `${summary.lang}:${summary.title}`,
          url: summary.article_url,
          match_method: summary.lang === linkedArticle?.lang ? "discogs_link" : "wikidata",
          confidence,
          confident: true,
        });
      }
      if (facts.image) {
        const decision = await fetchCommons(http, facts.image);
        if (decision.ok) image = decision.image;
        else imageSkipped = decision.reason;
      }
    } else {
      summary = null;
    }
  } else {
    // A Wikipedia article whose item could not be checked is not shown.
    summary = null;
  }

  const confident = ids.some((id) => id.confident);
  return {
    status: confident
      ? "matched"
      : disambiguation
        ? "disambiguation"
        : ids.length
          ? "unconfirmed"
          : "no_match",
    ids,
    summary,
    image,
    image_skipped: imageSkipped,
  };
}
