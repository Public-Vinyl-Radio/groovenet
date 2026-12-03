/**
 * Pure matching rules for album context from open sources (#1371). No I/O: the
 * service fetches, these functions decide. Tested on recorded Wikidata and
 * Wikipedia payloads in `__tests__/fixtures/`.
 *
 * Discogs release and master files carry no links, so the only route is the
 * artist's confident Wikidata item → its discography (items whose performer,
 * P175, is that artist) → the one item that lists this Discogs master (P1954),
 * else the one whose title matches exactly once normalised. Anything else is a
 * hint: stored, never shown.
 */
import type { AlbumExternalIdMatchMethod } from "@groovenet/contracts";
import {
  claimValues,
  entitySitelinks,
  itemIds,
  strings,
  wikidataUrl,
  type WikidataEntity,
} from "./matching";

/** Instance-of values that make an item a release: album kinds, EP, single. */
export const ALBUM_TYPES = [
  "Q482994", // album
  "Q208569", // studio album
  "Q209939", // live album
  "Q222910", // compilation album
  "Q169930", // extended play
  "Q134556", // single
  "Q4176708", // soundtrack album
  "Q1242743", // remix album
] as const;
const ALBUM_TYPE_SET = new Set<string>(ALBUM_TYPES);

/** Labels and aliases asked for: English, the language-neutral `mul`, and the library's usual ones. */
export const TITLE_LANGUAGES = ["en", "mul", "es", "pt", "fr", "de", "it"] as const;
const SITEFILTER = TITLE_LANGUAGES.filter((l) => l !== "mul").map((l) => `${l}wiki`);
/** `wbgetentities` takes at most 50 ids a request. */
export const ENTITY_BATCH = 50;
/** Discography items read per artist; a larger discography is cut here. */
export const DISCOGRAPHY_LIMIT = 200;

const QID = /^Q\d+$/;

/** CirrusSearch for the artist's releases: one request, no SPARQL endpoint needed. */
export function discographySearchUrl(artistQid: string): string {
  if (!QID.test(artistQid)) throw new Error(`Not a Wikidata item: ${artistQid}`);
  const query = `haswbstatement:P175=${artistQid} haswbstatement:${ALBUM_TYPES.map((t) => `P31=${t}`).join("|")}`;
  return (
    "https://www.wikidata.org/w/api.php?action=query&format=json&formatversion=2&list=search" +
    `&srnamespace=0&srlimit=${DISCOGRAPHY_LIMIT}&srprop=&srsearch=${encodeURIComponent(query)}`
  );
}

export type DiscographySearchPayload = { query?: { search?: { title?: unknown }[] } };

/** Item ids from a discography search, deduplicated, in the order returned. */
export function discographyIds(payload: DiscographySearchPayload | null): string[] {
  const ids = (payload?.query?.search ?? [])
    .map((hit) => hit.title)
    .filter((title): title is string => typeof title === "string" && QID.test(title));
  return [...new Set(ids)];
}

export function entitiesUrl(ids: string[]): string {
  if (ids.length === 0 || ids.length > ENTITY_BATCH || !ids.every((id) => QID.test(id)))
    throw new Error("Expected 1 to 50 Wikidata item ids");
  return (
    "https://www.wikidata.org/w/api.php?action=wbgetentities&format=json" +
    `&props=labels%7Caliases%7Cclaims%7Csitelinks&languages=${TITLE_LANGUAGES.join("%7C")}` +
    `&sitefilter=${SITEFILTER.join("%7C")}&ids=${ids.join("%7C")}`
  );
}

/** Edition and remaster wording that names a pressing, not a different album. */
const EDITION_WORDS =
  /\b(remaster(ed)?|deluxe|expanded|anniversary|edition|reissue|re-issue|bonus|mono|stereo|version|special|collector'?s|legacy|definitive|super|limited)\b/i;
const BRACKETED = /\s*[([{]([^()[\]{}]*)[)\]}]\s*/g;
const TRAILING_EDITION = /\s+[-–—:]\s+([^-–—:]*)$/;

/** A bracket worth dropping: an edition note, a year, or a remaster year range. */
function isEditionNote(inner: string): boolean {
  const text = inner.trim();
  return (
    !text ||
    /^\d{4}(\s*[-–/]\s*\d{2,4})?$/.test(text) ||
    (EDITION_WORDS.test(text) && text.split(/\s+/).length <= 6)
  );
}

/**
 * The comparable form of an album title: case, diacritics and punctuation
 * folded; edition notes ("(Remastered 2011)", "[Deluxe Edition]",
 * " - 40th Anniversary Edition") and bracketed years dropped; "&" read as
 * "and"; a leading "The" ignored. Never strips a subtitle that isn't an
 * edition note, so "Eldorado - A Symphony…" stays distinct from "Eldorado".
 */
export function normaliseAlbumTitle(title: string): string {
  let text = title.normalize("NFKC").trim();
  text = text.replace(BRACKETED, (whole, inner: string) => (isEditionNote(inner) ? " " : whole));
  for (;;) {
    const trailing = TRAILING_EDITION.exec(text);
    if (!trailing || !isEditionNote(trailing[1])) break;
    text = text.slice(0, trailing.index);
  }
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`´.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the\s+/, "")
    .replace(/\s+/g, " ");
}

/** "Abraxas (album)", "Santana (1969 album)", "Corazón (álbum de Santana)" → the bare title. */
export function stripWikiQualifier(title: string): string {
  return title
    .replace(
      /\s*\((?:[^()]*\s)?(?:album|álbum|albüm|disco|ep|single|soundtrack|mixtape)(?:\s[^()]*)?\)$/i,
      "",
    )
    .trim();
}

/** Every title an item goes by: labels, aliases and Wikipedia titles without their qualifier. */
export function entityTitles(entity: WikidataEntity): Set<string> {
  const raw = [
    ...Object.values(entity.labels ?? {}).map((term) => term?.value),
    ...Object.values(entity.aliases ?? {}).flatMap((terms) => (terms ?? []).map((t) => t?.value)),
    ...Object.values(entitySitelinks(entity)).map(stripWikiQualifier),
  ];
  return new Set(
    raw
      .filter((value): value is string => typeof value === "string" && value.trim() !== "")
      .map(normaliseAlbumTitle)
      .filter(Boolean),
  );
}

export type AlbumMatchInput = {
  title: string;
  /** The Discogs master, null for a release without one. */
  master_id: number | null;
  /** The album artists' confident Wikidata items. */
  artist_wikidata: string[];
};

export type AlbumCandidate = {
  id: string;
  /** Discogs master IDs the item lists (P1954). */
  masters: string[];
  /** MusicBrainz release group (P436), when exactly one. */
  musicbrainz_release_group: string | null;
  sitelinks: Record<string, string>;
};

export type AlbumAssessment =
  | { status: "no_match"; reason: string }
  | {
      status: "matched" | "unconfirmed";
      candidate: AlbumCandidate;
      method: Extract<AlbumExternalIdMatchMethod, "discogs_master" | "title">;
      confidence: number;
      confident: boolean;
      reason: string;
    };

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toCandidate(entity: WikidataEntity): AlbumCandidate {
  const groups = strings(claimValues(entity, "P436")).filter((id) => MBID.test(id));
  return {
    id: entity.id!,
    masters: strings(claimValues(entity, "P1954")).map((id) => id.trim()),
    musicbrainz_release_group: groups.length === 1 ? groups[0].toLowerCase() : null,
    sitelinks: entitySitelinks(entity),
  };
}

/** A release by one of these artists: performer P175 and an album kind in P31. */
function isArtistRelease(entity: WikidataEntity, artists: Set<string>): boolean {
  if (!entity.id || !QID.test(entity.id) || entity.missing !== undefined) return false;
  const performers = itemIds(claimValues(entity, "P175"));
  const types = itemIds(claimValues(entity, "P31"));
  return performers.some((p) => artists.has(p)) && types.some((t) => ALBUM_TYPE_SET.has(t));
}

/**
 * Which discography item, if any, is this album.
 *
 * - 1.0, confident: exactly one item lists this Discogs master (P1954).
 * - 0.9, confident: no item lists it, and exactly one item's title matches
 *   once normalised, and that item lists no other master.
 * - 0.3, not confident: the single title match lists a different master
 *   (a same-named album: a debut and a later self-titled record).
 * - 0.4, not confident: several items list the master, or several titles match.
 * - no match: nothing matches.
 */
export function assessAlbumCandidates(
  entities: WikidataEntity[],
  album: AlbumMatchInput,
): AlbumAssessment {
  const artists = new Set(album.artist_wikidata);
  const releases = entities.filter((e) => isArtistRelease(e, artists));
  const unique = [...new Map(releases.map((e) => [e.id!, e])).values()];
  const master = album.master_id === null ? null : String(album.master_id);

  if (master) {
    const byMaster = unique.filter((e) => toCandidate(e).masters.includes(master));
    if (byMaster.length === 1) {
      return {
        status: "matched",
        candidate: toCandidate(byMaster[0]),
        method: "discogs_master",
        confidence: 1,
        confident: true,
        reason: "Wikidata lists this Discogs master",
      };
    }
    if (byMaster.length > 1) {
      return {
        status: "unconfirmed",
        candidate: toCandidate(byMaster[0]),
        method: "discogs_master",
        confidence: 0.4,
        confident: false,
        reason: `${byMaster.length} Wikidata items list this Discogs master`,
      };
    }
  }

  const wanted = normaliseAlbumTitle(album.title);
  if (!wanted) return { status: "no_match", reason: "No usable title" };
  const byTitle = unique.filter((e) => entityTitles(e).has(wanted));
  if (byTitle.length === 0)
    return { status: "no_match", reason: "No title in the discography matches" };
  const first = toCandidate(byTitle[0]);
  if (byTitle.length > 1) {
    return {
      status: "unconfirmed",
      candidate: first,
      method: "title",
      confidence: 0.4,
      confident: false,
      reason: `${byTitle.length} items in the discography have this title`,
    };
  }
  if (master && first.masters.length > 0) {
    return {
      status: "unconfirmed",
      candidate: first,
      method: "title",
      confidence: 0.3,
      confident: false,
      reason: "The title matches an item that lists a different Discogs master",
    };
  }
  return {
    status: "matched",
    candidate: first,
    method: "title",
    confidence: 0.9,
    confident: true,
    reason: "Exactly one item in the discography has this title",
  };
}

export const musicBrainzReleaseGroupUrl = (id: string) =>
  `https://musicbrainz.org/release-group/${id}`;
export { wikidataUrl };
