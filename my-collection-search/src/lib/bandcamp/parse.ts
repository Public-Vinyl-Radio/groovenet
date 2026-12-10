/**
 * Reading Bandcamp's own pages (#1397). Bandcamp has no public catalogue API, so
 * this reads two undocumented things: the JSON behind its search box, and the
 * data its album pages embed (`data-tralbum`, plus an `application/ld+json`
 * block). Either can change without notice, so every function here throws a
 * `BandcampParseError` on a shape it does not know, and the caller shows
 * "Bandcamp lookup unavailable" instead of guessing. Pure: tested on the
 * recorded pages in `__tests__/fixtures/`.
 */
import type { AlbumBandcampDigital, AlbumBandcampPackage } from "@groovenet/contracts";

export class BandcampParseError extends Error {
  constructor(message: string) {
    super(`Bandcamp page not understood: ${message}`);
    this.name = "BandcampParseError";
  }
}

export type BandcampSearchHit = {
  title: string;
  artist: string;
  url: string;
};

export type BandcampAlbum = {
  url: string;
  title: string;
  artist: string | null;
  label: string | null;
  /** Track titles in order. */
  tracks: string[];
  /** False when the page carried no `packages` list at all. */
  packages_known: boolean;
  vinyl: AlbumBandcampPackage[];
  /** Null when the page says nothing about a digital album. */
  digital: AlbumBandcampDigital | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const NAMED_ENTITIES: Record<string, string> = {
  quot: '"',
  amp: "&",
  lt: "<",
  gt: ">",
  apos: "'",
};

/** The HTML entities an attribute value can carry. */
function decodeEntities(value: string): string {
  return value.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (dec || hex) {
      const code = dec ? Number(dec) : parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** `{ auto: { results: [...] } }` from the search box: albums only, with the page URL. */
export function parseSearchResults(json: unknown): BandcampSearchHit[] {
  const results = isRecord(json) && isRecord(json.auto) ? json.auto.results : undefined;
  if (!Array.isArray(results)) throw new BandcampParseError("search results missing");
  const hits: BandcampSearchHit[] = [];
  for (const item of results) {
    if (!isRecord(item) || item.type !== "a") continue;
    const title = text(item.name);
    const artist = text(item.band_name);
    const url = text(item.item_url_path);
    if (title && artist && url) hits.push({ title, artist, url });
  }
  return hits;
}

/** A vinyl package: Bandcamp names the format ("Vinyl LP", "2 x Vinyl LP", `7" Vinyl`). */
const VINYL = /vinyl|\blp\b|\brecord\b|\b(?:7|10|12)(?:"|”|-?inch)/i;

function parsePackage(raw: unknown): AlbumBandcampPackage | null {
  if (!isRecord(raw)) return null;
  const format = text(raw.type_name);
  if (!format || !VINYL.test(format)) return null;
  const quantity = num(raw.quantity_available);
  return {
    title: text(raw.title) ?? format,
    format,
    price: num(raw.price),
    currency: text(raw.currency),
    sold_out: Boolean(raw.sold_out) || quantity === 0,
    quantity: quantity !== null && quantity >= 0 ? Math.trunc(quantity) : null,
  };
}

function readLd(html: string): Record<string, unknown> | null {
  const match = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(match[1]);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** The digital release in the ld+json block: its offer carries the price. */
function ldDigitalRelease(ld: Record<string, unknown> | null): Record<string, unknown> | null {
  const releases = ld && Array.isArray(ld.albumRelease) ? ld.albumRelease : [];
  return (
    releases.find(
      (release): release is Record<string, unknown> =>
        isRecord(release) && release.musicReleaseFormat === "DigitalFormat",
    ) ?? null
  );
}

const UNAVAILABLE = /outofstock|soldout|discontinued/i;

function parseDigital(
  ld: Record<string, unknown> | null,
  tralbum: Record<string, unknown>,
  current: Record<string, unknown>,
): AlbumBandcampDigital | null {
  const release = ldDigitalRelease(ld);
  const offer = release && isRecord(release.offers) ? release.offers : null;
  if (offer) {
    const price = num(offer.price);
    return {
      available: !UNAVAILABLE.test(String(offer.availability ?? "")),
      price,
      currency: text(offer.priceCurrency),
      free: price === 0 || Boolean(tralbum.freeDownloadPage),
    };
  }
  // No offer block: fall back on the page's own download setting (2 = paid).
  if (current.download_pref === (num(tralbum.PAID) ?? 2)) {
    return { available: true, price: num(current.minimum_price), currency: null, free: false };
  }
  return null;
}

function parseLabel(packages: unknown[], ld: Record<string, unknown> | null): string | null {
  for (const raw of packages) if (isRecord(raw) && text(raw.label)) return text(raw.label);
  const release = ldDigitalRelease(ld);
  return release && isRecord(release.recordLabel) ? text(release.recordLabel.name) : null;
}

/** An album page → what the panel shows. Throws when the page's album data is missing or odd. */
export function parseAlbumPage(html: string): BandcampAlbum {
  const attribute = /\sdata-tralbum="([^"]*)"/.exec(html);
  if (!attribute) throw new BandcampParseError("no album data on the page");
  let tralbum: unknown;
  try {
    tralbum = JSON.parse(decodeEntities(attribute[1]));
  } catch {
    throw new BandcampParseError("album data is not JSON");
  }
  if (!isRecord(tralbum) || !isRecord(tralbum.current) || !Array.isArray(tralbum.trackinfo)) {
    throw new BandcampParseError("album data has an unknown shape");
  }
  const current = tralbum.current;
  const title = text(current.title);
  const url = text(tralbum.url);
  if (!title || !url) throw new BandcampParseError("album title or address missing");

  const ld = readLd(html);
  const byArtist = ld && isRecord(ld.byArtist) ? text(ld.byArtist.name) : null;
  const rawPackages = Array.isArray(tralbum.packages) ? tralbum.packages : null;
  return {
    url,
    title,
    artist: text(tralbum.artist) ?? text(current.artist) ?? byArtist,
    label: parseLabel(rawPackages ?? [], ld),
    tracks: tralbum.trackinfo
      .map((track) => (isRecord(track) ? text(track.title) : null))
      .filter((name): name is string => name !== null),
    packages_known: rawPackages !== null,
    vinyl: (rawPackages ?? [])
      .map(parsePackage)
      .filter((pack): pack is AlbumBandcampPackage => pack !== null),
    digital: parseDigital(ld, tralbum, current),
  };
}

/** A vinyl package is in stock unless it says sold out. */
export const inStock = (pack: AlbumBandcampPackage): boolean => !pack.sold_out;

export type BandcampDiscographyRelease = {
  title: string;
  url: string;
  kind: "album" | "track";
  cover_url: string | null;
  /** Only when the page shows one: the grid usually does not. */
  year: number | null;
  /** Set on a label page, where releases are by different artists. */
  artist: string | null;
};

const isBandcampUrl = (url: URL) =>
  url.protocol === "https:" &&
  (url.hostname === "bandcamp.com" || url.hostname.endsWith(".bandcamp.com"));

/** A release address resolved against the artist's page; null when it leaves Bandcamp. */
function releaseUrl(raw: unknown, base: string): string | null {
  const value = text(raw);
  if (!value) return null;
  try {
    const url = new URL(value, base);
    if (!isBandcampUrl(url)) return null;
    url.hash = "";
    url.search = "";
    return url.toString();
  } catch {
    return null;
  }
}

const coverFromArt = (artId: unknown): string | null => {
  const id = typeof artId === "number" ? artId : typeof artId === "string" ? Number(artId) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? `https://f4.bcbits.com/img/a${id}_9.jpg` : null;
};

/** A cover address from the grid's own markup: only Bandcamp's image host. */
function safeCover(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(decodeEntities(raw));
    return url.protocol === "https:" && url.hostname.endsWith(".bcbits.com")
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

const yearOf = (value: unknown): number | null => {
  const match = typeof value === "string" ? /\b(1[89]\d\d|20\d\d)\b/.exec(value) : null;
  return match ? Number(match[1]) : null;
};

/** The grid's own `<li>` blocks, keyed by their link's path, for the cover the page chose. */
function gridMarkup(html: string): Map<string, { cover: string | null; title: string | null }> {
  const items = new Map<string, { cover: string | null; title: string | null }>();
  for (const block of html.match(/<li\b[^>]*music-grid-item[^>]*>[\s\S]*?<\/li>/gi) ?? []) {
    const href = /<a\b[^>]*\shref="([^"]*)"/i.exec(block)?.[1];
    if (!href) continue;
    const img = /<img\b[^>]*>/i.exec(block)?.[0] ?? "";
    const src = /\sdata-original="([^"]*)"/i.exec(img)?.[1] ?? /\ssrc="([^"]*)"/i.exec(img)?.[1];
    const title = /<p\b[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)(?:<br|<span|<\/p>)/i.exec(
      block,
    )?.[1];
    items.set(decodeEntities(href), {
      cover: safeCover(src),
      title: title ? text(decodeEntities(title.replace(/<[^>]*>/g, ""))) : null,
    });
  }
  return items;
}

/**
 * An artist's (or label's) `/music` page → its releases. Reads the grid's
 * `data-client-items` JSON, with the grid's markup for covers, or the markup
 * alone when the JSON is absent. An empty grid is an empty list; a page
 * without a grid, or JSON of an unknown shape, throws `BandcampParseError`.
 * `pageUrl` resolves the relative links; a link that leaves Bandcamp is
 * skipped, never followed.
 */
export function parseDiscographyPage(html: string, pageUrl: string): BandcampDiscographyRelease[] {
  if (!/\sid="music-grid"/.test(html)) throw new BandcampParseError("no music grid on the page");
  const markup = gridMarkup(html);
  const attribute = /\sdata-client-items="([^"]*)"/.exec(html);
  const releases: BandcampDiscographyRelease[] = [];
  const seen = new Set<string>();
  const add = (release: BandcampDiscographyRelease | null) => {
    if (release && !seen.has(release.url)) {
      seen.add(release.url);
      releases.push(release);
    }
  };

  if (attribute) {
    let items: unknown;
    try {
      items = JSON.parse(decodeEntities(attribute[1]));
    } catch {
      throw new BandcampParseError("the music grid is not JSON");
    }
    if (!Array.isArray(items)) throw new BandcampParseError("the music grid has an unknown shape");
    for (const item of items) {
      if (!isRecord(item)) throw new BandcampParseError("the music grid has an unknown shape");
      const kind = item.type === "album" || item.type === "track" ? item.type : null;
      const title = text(item.title);
      const url = releaseUrl(item.page_url, pageUrl);
      if (!kind || !title || !url) continue;
      const path = String(item.page_url);
      add({
        title,
        url,
        kind,
        cover_url: markup.get(path)?.cover ?? coverFromArt(item.art_id),
        year: yearOf(item.release_date ?? item.publish_date),
        artist: text(item.artist),
      });
    }
    return releases;
  }

  for (const [href, { cover, title }] of markup) {
    const url = releaseUrl(href, pageUrl);
    if (!url || !title) continue;
    add({
      title,
      url,
      kind: /\/track\//.test(href) ? "track" : "album",
      cover_url: cover,
      year: null,
      artist: null,
    });
  }
  const hasItems = /<li\b[^>]*music-grid-item/i.test(html);
  if (hasItems && releases.length === 0) {
    throw new BandcampParseError("the music grid's items were not understood");
  }
  return releases;
}
