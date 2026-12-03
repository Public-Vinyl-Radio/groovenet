/**
 * Pure matching rules for artist context from open sources (#1333). No I/O:
 * the service fetches, these functions decide. Each rule is tested against
 * recorded Wikipedia, Wikidata, Commons and MusicBrainz payloads.
 */
import type { ExternalIdMatchMethod } from "@groovenet/contracts";

export const WIKIPEDIA_LICENSE = "CC BY-SA 4.0";
export const WIKIPEDIA_LICENSE_URL = "https://creativecommons.org/licenses/by-sa/4.0/";

/** The outside sites this feature may contact, shown in Settings. */
export const OPEN_DATA_SITES = [
  { name: "Wikipedia", host: "*.wikipedia.org", purpose: "Artist and album summaries" },
  {
    name: "Wikidata",
    host: "www.wikidata.org",
    purpose: "Matching artists and albums, identifiers",
  },
  {
    name: "Wikimedia Commons",
    host: "commons.wikimedia.org, upload.wikimedia.org",
    purpose: "Freely licensed artist photos",
  },
  { name: "MusicBrainz", host: "musicbrainz.org", purpose: "Artist identifiers" },
] as const;

export type WikipediaLink = { lang: string; title: string };
export type DiscogsLinks = {
  wikipedia: WikipediaLink[];
  wikidata: string | null;
  musicbrainz: string | null;
  bandcamp: string | null;
};

const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseUrl(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/** Title from a `/wiki/<Title>` path: decoded, underscores as spaces, no fragment. */
function wikiTitle(url: URL): string | null {
  const match = /^\/wiki\/(.+)$/.exec(url.pathname);
  if (!match) return null;
  let title: string;
  try {
    title = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  title = title.replace(/_/g, " ").trim();
  return title && !/^(Special|File|Category|Help|Talk|User|Wikipedia):/i.test(title) ? title : null;
}

/**
 * The links a Discogs artist lists that this feature can use. English
 * Wikipedia first, then the order Discogs gave. Bandcamp is kept as a link only.
 */
export function parseDiscogsLinks(urls: unknown): DiscogsLinks {
  const links: DiscogsLinks = { wikipedia: [], wikidata: null, musicbrainz: null, bandcamp: null };
  for (const raw of Array.isArray(urls) ? urls : []) {
    const url = parseUrl(raw);
    if (!url) continue;
    const host = url.hostname.toLowerCase();
    const wiki = /^([a-z][a-z-]{1,11})(?:\.m)?\.wikipedia\.org$/.exec(host);
    if (wiki) {
      const title = wikiTitle(url);
      if (title && !links.wikipedia.some((l) => l.lang === wiki[1])) {
        links.wikipedia.push({ lang: wiki[1], title });
      }
    } else if (
      host === "www.wikidata.org" ||
      host === "wikidata.org" ||
      host === "m.wikidata.org"
    ) {
      const q = /^\/(?:wiki|entity)\/(Q\d+)$/.exec(url.pathname);
      if (q && !links.wikidata) links.wikidata = q[1];
    } else if (host === "musicbrainz.org" || host === "www.musicbrainz.org") {
      const id = /^\/artist\/([^/]+)\/?$/.exec(url.pathname)?.[1];
      if (id && MBID.test(id) && !links.musicbrainz) links.musicbrainz = id.toLowerCase();
    } else if ((host === "bandcamp.com" || host.endsWith(".bandcamp.com")) && !links.bandcamp) {
      url.protocol = "https:";
      links.bandcamp = url.toString();
    }
  }
  links.wikipedia.sort((a, b) => Number(b.lang === "en") - Number(a.lang === "en"));
  return links;
}

export function wikipediaArticleUrl(link: WikipediaLink): string {
  return `https://${link.lang}.wikipedia.org/wiki/${encodeURIComponent(link.title.replace(/ /g, "_"))}`;
}

export function wikipediaSummaryUrl(link: WikipediaLink): string {
  return `https://${link.lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(link.title.replace(/ /g, "_"))}`;
}

/** The REST `page/summary` fields used here. */
export type WikipediaSummaryPayload = {
  type?: string;
  title?: string;
  description?: string;
  extract?: string;
  revision?: string | number;
  lang?: string;
  wikibase_item?: string;
  content_urls?: { desktop?: { page?: string } };
};

export type WikipediaSummary = {
  lang: string;
  title: string;
  description: string | null;
  extract: string;
  article_url: string;
  revision_id: number;
  license: string;
  license_url: string;
};

export type ParsedSummary =
  | { kind: "article"; summary: WikipediaSummary; wikidata: string | null }
  | { kind: "disambiguation" }
  | { kind: "empty" };

/** A standard article with text and a revision; a disambiguation page never matches. */
export function parseWikipediaSummary(
  payload: WikipediaSummaryPayload | null,
  link: WikipediaLink,
): ParsedSummary {
  if (!payload) return { kind: "empty" };
  if (payload.type === "disambiguation") return { kind: "disambiguation" };
  const extract = typeof payload.extract === "string" ? payload.extract.trim() : "";
  const revision = Number(payload.revision);
  const wikidata =
    typeof payload.wikibase_item === "string" && /^Q\d+$/.test(payload.wikibase_item)
      ? payload.wikibase_item
      : null;
  if (payload.type !== "standard" || !extract || !Number.isSafeInteger(revision) || revision <= 0) {
    return { kind: "empty" };
  }
  const title = typeof payload.title === "string" && payload.title ? payload.title : link.title;
  const page = payload.content_urls?.desktop?.page;
  const article = parseUrl(page);
  return {
    kind: "article",
    wikidata,
    summary: {
      lang: link.lang,
      title,
      description: typeof payload.description === "string" ? payload.description : null,
      extract,
      article_url:
        article && article.hostname === `${link.lang}.wikipedia.org`
          ? article.toString()
          : wikipediaArticleUrl({ lang: link.lang, title }),
      revision_id: revision,
      license: WIKIPEDIA_LICENSE,
      license_url: WIKIPEDIA_LICENSE_URL,
    },
  };
}

type Snak = { mainsnak?: { datavalue?: { value?: unknown } }; rank?: string };
type Term = { language?: string; value?: string };
export type WikidataEntity = {
  id?: string;
  missing?: string;
  labels?: Record<string, Term>;
  aliases?: Record<string, Term[]>;
  claims?: Record<string, Snak[]>;
  sitelinks?: Record<string, { site?: string; title?: string; url?: string }>;
};

/** A property's values, deprecated statements left out. */
export function claimValues(entity: WikidataEntity, property: string): unknown[] {
  return (entity.claims?.[property] ?? [])
    .filter((claim) => claim.rank !== "deprecated")
    .map((claim) => claim.mainsnak?.datavalue?.value)
    .filter((value) => value !== undefined && value !== null);
}

export const itemIds = (values: unknown[]) =>
  values
    .map((v) => (v && typeof v === "object" ? (v as { id?: unknown }).id : undefined))
    .filter((v): v is string => typeof v === "string");
export const strings = (values: unknown[]) =>
  values.filter((v): v is string => typeof v === "string");

/** Instance-of values that make an item a musician or a group of them. */
const MUSICAL_TYPES = new Set([
  "Q5", // human
  "Q215380", // musical group
  "Q5741069", // rock band
  "Q2088357", // musical ensemble
  "Q9212979", // musical duo
  "Q641066", // girl group
  "Q216337", // boy band
]);

export type Assessment = { confident: boolean; confidence: number; reason: string };
export type WikidataFacts = {
  id: string;
  assessment: Assessment;
  musicbrainz: string | null;
  image: string | null;
  sitelinks: Record<string, string>;
};

/**
 * Whether a Wikidata item reached from a link really is this Discogs artist.
 *
 * - 1.0, confident: the item lists this Discogs artist ID (P1953).
 * - 0.3, not confident: it lists only other Discogs artists, so the link
 *   points somewhere else (a group from a member's page, a song).
 * - 0.9, confident: no Discogs ID, but it is a person or group, or carries a
 *   MusicBrainz artist ID (P434).
 * - 0.5, not confident: anything else (an album, a label, a place).
 */
export function assessWikidataEntity(
  entity: WikidataEntity | null | undefined,
  discogsArtistId: string | null,
): WikidataFacts | null {
  if (!entity || entity.missing !== undefined || !entity.id || !/^Q\d+$/.test(entity.id)) {
    return null;
  }
  const discogsIds = strings(claimValues(entity, "P1953"));
  const mbids = strings(claimValues(entity, "P434")).filter((id) => MBID.test(id));
  const types = itemIds(claimValues(entity, "P31"));
  let assessment: Assessment;
  if (discogsArtistId && discogsIds.includes(discogsArtistId)) {
    assessment = { confident: true, confidence: 1, reason: "Wikidata lists this Discogs artist" };
  } else if (discogsIds.length > 0) {
    assessment = {
      confident: false,
      confidence: 0.3,
      reason: "Wikidata lists a different Discogs artist",
    };
  } else if (mbids.length > 0 || types.some((t) => MUSICAL_TYPES.has(t))) {
    assessment = { confident: true, confidence: 0.9, reason: "Linked item is a musician or group" };
  } else {
    assessment = { confident: false, confidence: 0.5, reason: "Linked item is not an artist" };
  }
  const sitelinks = entitySitelinks(entity);
  const image = strings(claimValues(entity, "P18"))[0] ?? null;
  return {
    id: entity.id,
    assessment,
    musicbrainz: mbids.length === 1 ? mbids[0].toLowerCase() : null,
    image,
    sitelinks,
  };
}

/** Wikipedia article titles by language code (`enwiki` → `en`). */
export function entitySitelinks(entity: WikidataEntity): Record<string, string> {
  const sitelinks: Record<string, string> = {};
  for (const [site, link] of Object.entries(entity.sitelinks ?? {})) {
    const lang = /^([a-z][a-z_]{1,11})wiki$/.exec(site)?.[1];
    if (lang && typeof link?.title === "string" && link.title)
      sitelinks[lang.replace(/_/g, "-")] = link.title;
  }
  return sitelinks;
}

/** English when the item has it, else the language Discogs linked. */
export function preferredArticle(
  facts: Pick<WikidataFacts, "sitelinks">,
  linked: WikipediaLink | null,
): WikipediaLink | null {
  if (facts.sitelinks.en) return { lang: "en", title: facts.sitelinks.en };
  if (linked && facts.sitelinks[linked.lang])
    return { lang: linked.lang, title: facts.sitelinks[linked.lang] };
  const [lang, title] = Object.entries(facts.sitelinks)[0] ?? [];
  return lang && title ? { lang, title } : null;
}

export type CommonsImageInfo = {
  url?: string;
  thumburl?: string;
  descriptionurl?: string;
  mime?: string;
  extmetadata?: Record<string, { value?: unknown } | undefined>;
};

export type CommonsImage = {
  download_url: string;
  source_url: string;
  file_page_url: string;
  author: string | null;
  license: string;
  license_url: string | null;
};
export type LicenceDecision = { ok: true; image: CommonsImage } | { ok: false; reason: string };

/** Licences that ask only for attribution (share-alike binds adaptations, not display). */
const ALLOWED_LICENSE = [
  /^cc0(-1\.0)?$/,
  /^pd(-.*)?$/,
  /^cc-by-\d\.\d(-[a-z]{2,})?$/,
  /^cc-by-sa-\d\.\d(-[a-z]{2,})?$/,
];
const RASTER = /^image\/(jpeg|png|webp|gif|tiff|svg\+xml)$/;

function meta(info: CommonsImageInfo, key: string): string {
  const value = info.extmetadata?.[key]?.value;
  return typeof value === "string" ? value : "";
}

/** Commons author fields are HTML; keep the text, never the markup. */
export function plainText(html: string): string {
  return (
    html
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      // Last, so "&amp;lt;" reads "&lt;" rather than being unescaped twice.
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 300)
  );
}

function uploadUrl(value: string | undefined): string | null {
  const url = parseUrl(value);
  return url && url.protocol === "https:" && url.hostname === "upload.wikimedia.org"
    ? url.toString()
    : null;
}

/**
 * Keep a Commons file only when its licence asks for no more than attribution:
 * CC0, public domain, CC BY, CC BY-SA. Non-free, NC, ND, GFDL-only and missing
 * licences are skipped, and so is a file that needs attribution but names no one.
 */
export function decideCommonsLicence(info: CommonsImageInfo | null | undefined): LicenceDecision {
  if (!info) return { ok: false, reason: "No image info" };
  const code = meta(info, "License").toLowerCase().trim();
  const shortName = plainText(meta(info, "LicenseShortName"));
  if (/^true$/i.test(meta(info, "NonFree"))) return { ok: false, reason: "Non-free file" };
  const publicDomain = /^(cc0|pd)/.test(code) || (!code && /^public domain$/i.test(shortName));
  const allowed = code ? ALLOWED_LICENSE.some((re) => re.test(code)) : publicDomain;
  if (!allowed) return { ok: false, reason: `Licence not allowed: ${code || shortName || "none"}` };
  if (info.mime && !RASTER.test(info.mime))
    return { ok: false, reason: `Not an image: ${info.mime}` };
  const download = uploadUrl(info.thumburl) ?? uploadUrl(info.url);
  const source = uploadUrl(info.url);
  const page = parseUrl(info.descriptionurl);
  if (!download || !source || !page || page.hostname !== "commons.wikimedia.org") {
    return { ok: false, reason: "Unexpected file URL" };
  }
  const author = plainText(meta(info, "Artist")) || plainText(meta(info, "Credit")) || null;
  const needsAttribution = !/^false$/i.test(meta(info, "AttributionRequired"));
  if (needsAttribution && !author && !publicDomain) {
    return { ok: false, reason: "Attribution required but no author" };
  }
  const licenseUrl = parseUrl(meta(info, "LicenseUrl"));
  return {
    ok: true,
    image: {
      download_url: download,
      source_url: source,
      file_page_url: page.toString(),
      author,
      license: shortName || code.toUpperCase(),
      license_url: licenseUrl ? licenseUrl.toString() : null,
    },
  };
}

export type MusicBrainzSearchPayload = {
  artists?: { id?: string; name?: string; score?: number; disambiguation?: string }[];
};
export type MusicBrainzArtistPayload = {
  id?: string;
  relations?: { type?: string; url?: { resource?: string } }[];
};

/** Discogs disambiguates names with " (2)"; MusicBrainz does not. */
export function searchableName(name: string): string {
  return name
    .replace(/\s+\(\d+\)$/, "")
    .replace(/["\\]/g, " ")
    .trim();
}

const sameName = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && a.localeCompare(b, undefined, { sensitivity: "base" }) === 0;

export type NameSearchHit = { id: string; name: string; score: number; ambiguous: boolean };

/** The best hit, flagged ambiguous when another has the same name or scores within 5 points. */
export function topSearchHit(payload: MusicBrainzSearchPayload | null): NameSearchHit | null {
  const hits = (payload?.artists ?? [])
    .filter((a) => typeof a.id === "string" && MBID.test(a.id) && typeof a.score === "number")
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  const [top, next] = hits;
  if (!top) return null;
  return {
    id: top.id!.toLowerCase(),
    name: top.name ?? "",
    score: top.score!,
    ambiguous:
      (next !== undefined && (next.score ?? 0) >= top.score! - 5) ||
      hits.slice(1).some((hit) => sameName(hit.name, top.name)),
  };
}

/** A name match is a hint, never a confident match: at most 0.6, halved when ambiguous. */
export function nameSearchConfidence(hit: NameSearchHit): number {
  const base = Math.min(0.6, (hit.score / 100) * 0.6);
  return Math.round((hit.ambiguous ? base / 2 : base) * 100) / 100;
}

/** What a MusicBrainz artist links to: does it point back at this Discogs artist, and to Wikidata? */
export function musicBrainzRelations(
  payload: MusicBrainzArtistPayload | null,
  discogsArtistId: string | null,
): { discogsBacklink: boolean; wikidata: string | null } {
  let discogsBacklink = false;
  let wikidata: string | null = null;
  for (const relation of payload?.relations ?? []) {
    const url = parseUrl(relation.url?.resource);
    if (!url) continue;
    const host = url.hostname.replace(/^www\./, "");
    const discogs = /^\/(?:[a-z]{2}\/)?artist\/(\d+)/.exec(url.pathname)?.[1];
    if (host === "discogs.com" && discogs && discogs === discogsArtistId) discogsBacklink = true;
    const q = /^\/wiki\/(Q\d+)$/.exec(url.pathname)?.[1];
    if (host === "wikidata.org" && q && !wikidata) wikidata = q;
  }
  return { discogsBacklink, wikidata };
}

export type ExternalIdInput = {
  source: "wikipedia" | "wikidata" | "musicbrainz";
  external_id: string;
  url: string | null;
  match_method: ExternalIdMatchMethod;
  confidence: number;
  confident: boolean;
};

export const musicBrainzUrl = (id: string) => `https://musicbrainz.org/artist/${id}`;
export const wikidataUrl = (id: string) => `https://www.wikidata.org/wiki/${id}`;
