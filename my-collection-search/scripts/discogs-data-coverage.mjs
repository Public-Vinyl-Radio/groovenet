#!/usr/bin/env node

/**
 * Measure what the saved Discogs release data (and a sample of Discogs artist
 * data) holds, beyond the few fields the importer uses today. Read-only: it
 * writes nothing to the database or to `discogs_exports/`. Phase 0 of the
 * library history epic (#1335); its numbers size #1331 and #1333.
 *
 * Standalone: Node built-ins plus `pg` (only loaded for --friend-id), so it can
 * be `docker cp`'d into a running app container without a deploy.
 *
 * Usage:
 *   node scripts/discogs-data-coverage.mjs --username NAME [options]
 *   node scripts/discogs-data-coverage.mjs --friend-id 1 [options]
 *
 * Options:
 *   --username NAME       Discogs username whose saved releases to read; a comma
 *                         separated list reports each user in turn
 *   --friend-id N         resolve the username from the friends table (DATABASE_URL)
 *   --exports-dir DIR     default $DISCOGS_EXPORTS_DIR, ./discogs_exports, or
 *                         /app/discogs_exports (the app container)
 *   --sample-artists N    GET /artists/{id} for up to N artists (default 0: skipped)
 *   --sample-masters N    GET /masters/{id} for up to N masters (default 0: skipped)
 *   --delay-ms N          wait between API requests (default 1100 with
 *                         DISCOGS_USER_TOKEN, 2500 without)
 *   --json                print the raw numbers instead of the markdown report
 *
 * Environment: DISCOGS_USER_TOKEN (optional, raises the rate limit),
 * DISCOGS_USERNAME (the app's own user: its files are unprefixed),
 * DATABASE_URL (only for --friend-id).
 */

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {Record<string, string | undefined>} Env */

const API = "https://api.discogs.com";
const USER_AGENT = "GroovenetDataCoverage/1.0";
const VARIOUS_ARTIST_ID = 194;
const TOP_ROLES = 40;

// ---------------------------------------------------------------------------
// Role classification (reused by #1331)
// ---------------------------------------------------------------------------

const VOCAL = /\b(vocals?|voice|choir|chorus|singer|singing|rap|mc|whistling|spoken|narrator)\b/;
const PRODUCTION =
  /\b(produc\w*|mix\w*|master\w*|engineer\w*|record\w*|written|writer|composed|composer|lyrics|arrange\w*|remix\w*|edited|editor|conduct\w*|a&r|executive|programm\w*|sequenc\w*|lacquer|cut|supervis\w*|co-ordinator|coordinator|compil\w*|sampl\w*|technician|written-by|songwriter|music by|words by)\b/;
const INSTRUMENT =
  /\b(bass|guitar|drums?|piano|keyboards?|synth\w*|saxophone|sax|trumpet|trombone|horns?|percussion|violins?|viola|cello|flute|organ|strings|congas?|bongos?|harp|clarinet|oboe|bassoon|banjo|mandolin|ukulele|accordion|harmonica|tuba|sitar|vibraphone|marimba|xylophone|timpani|turntables?|scratches|theremin|electronics|woodwind|brass|tabla|oud|fiddle|cornet|flugelhorn|rhodes|clavinet|mellotron|bells|glockenspiel|cymbals?|tambourine|shaker)\b/;

/**
 * Sort one Discogs role into instrument, vocal, production or other. `role` is
 * a single role: "Producer", "Vocals [Backing]", "Bass". A credit's role
 * string can hold several, comma separated; split it with `splitRoles` first.
 * Bracketed detail is ignored except where it decides the class.
 */
export function classifyRole(role) {
  const base = String(role ?? "")
    .replace(/\[[^\]]*\]/g, " ")
    .toLowerCase()
    .trim();
  if (!base) return "other";
  // "Producer" and "Engineer" contain no instrument or vocal words, but
  // "Drum Programming" and "Vocal Arranged By" do: production words win only
  // after vocals and instruments were ruled out for the plain roles.
  if (/\b(programm\w*|sequenc\w*|sampl\w*)\b/.test(base)) return "production";
  if (VOCAL.test(base) && !/\b(arrange\w*|produc\w*|record\w*|mix\w*)\b/.test(base)) return "vocal";
  if (PRODUCTION.test(base)) return "production";
  if (INSTRUMENT.test(base)) return "instrument";
  return "other";
}

/** "Bass, Guitar [Acoustic]" -> ["Bass", "Guitar [Acoustic]"]; commas inside brackets stay. */
export function splitRoles(roleText) {
  const roles = [];
  let depth = 0;
  let current = "";
  for (const ch of String(roleText ?? "")) {
    if (ch === "[") depth += 1;
    if (ch === "]") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      roles.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  roles.push(current);
  return roles.map((r) => r.trim()).filter(Boolean);
}

/**
 * A role without its bracketed detail, spelling-normalised for counting:
 * "Vocals [Backing]" -> "Vocals", "Written-By" and "Written By" -> "Written By".
 */
export function baseRole(role) {
  const cleaned = String(role ?? "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "(none)";
  return cleaned.toLowerCase().replace(/(^|\s)(\S)/g, (_m, sp, ch) => sp + ch.toUpperCase());
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Discogs markup in free text: [a=Name], [a123], [l=Label], [m123], [url=...], [b]...[/b]. */
const MARKUP = /\[(?:[almrgst]\d+|[almrgst]=[^\]]+|url=[^\]]+)\]|\[\/?(?:b|i|u|url)\]/i;
export function hasDiscogsMarkup(text) {
  return MARKUP.test(String(text ?? ""));
}

export function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function pct(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

function nonEmpty(text) {
  return typeof text === "string" && text.trim().length > 0;
}

function decadeOf(year) {
  const y = Number(year);
  return Number.isFinite(y) && y >= 1900 ? `${Math.floor(y / 10) * 10}s` : "unknown";
}

function increment(map, key, by = 1) {
  map.set(key, (map.get(key) ?? 0) + by);
}

function sortedEntries(map, limit = Infinity) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(b[0]))
    .slice(0, limit);
}

/** Up to `n` items spread evenly across a sorted list, so a rerun samples the same ones. */
export function strideSample(items, n) {
  if (n <= 0) return [];
  if (items.length <= n) return [...items];
  const out = [];
  for (let i = 0; i < n; i += 1) out.push(items[Math.floor((i * items.length) / n)]);
  return out;
}

/** A free reissue signal: a format description naming Reissue, Repress or Remastered. */
export function hasReissueFormat(release) {
  return (release.formats ?? []).some((f) =>
    (f.descriptions ?? []).some((d) => /reissue|repress|remaster/i.test(String(d))),
  );
}

function trackCredits(release) {
  const credits = [];
  const walk = (tracks) => {
    for (const track of tracks ?? []) {
      for (const credit of track.extraartists ?? []) credits.push(credit);
      walk(track.sub_tracks);
    }
  };
  walk(release.tracklist);
  return credits;
}

// ---------------------------------------------------------------------------
// Reading the saved files
// ---------------------------------------------------------------------------

function isCurrentUser(username, env) {
  return Boolean(env.DISCOGS_USERNAME) && username === env.DISCOGS_USERNAME;
}

/** Where this user's manifest and release files live, mirroring discogsManifestService. */
/** @param {string} username @param {Env} [env] */
export function releaseLayout(username, env = process.env) {
  const safe = (v) => path.basename(String(v).replace(/[^a-zA-Z0-9._-]/g, "_"));
  const isCurrent = Boolean(env.DISCOGS_USERNAME) && username === env.DISCOGS_USERNAME;
  return {
    manifest: isCurrent ? "manifest.json" : `manifest_${safe(username)}.json`,
    // A friend's own file first, then the current user's file, as getReleasePath does.
    releaseFiles: (id) =>
      isCurrent
        ? [`release_${safe(id)}.json`]
        : [`${safe(username)}_release_${safe(id)}.json`, `release_${safe(id)}.json`],
  };
}

/** Load the user's saved releases. Returns { releases, missing, unreadable, manifestIds }. */
/** @param {string} dir @param {string} username @param {Env} [env] */
export function loadReleases(dir, username, env = process.env) {
  const layout = releaseLayout(username, env);
  const manifestPath = path.join(dir, layout.manifest);
  let ids = [];
  let source = "manifest";
  if (fs.existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
      ids = Array.isArray(manifest.releaseIds) ? manifest.releaseIds.map(String) : [];
    } catch {
      throw new Error(`Manifest ${manifestPath} is not valid JSON.`);
    }
  } else {
    // No manifest: fall back to the release files themselves.
    source = "directory";
    const safeName = path.basename(String(username).replace(/[^a-zA-Z0-9._-]/g, "_"));
    const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const prefixes = isCurrentUser(username, env) ? ["release_"] : [`${safeName}_release_`];
    ids = files
      .filter((f) => f.endsWith(".json") && prefixes.some((p) => f.startsWith(p)))
      .map((f) => f.slice(prefixes.find((p) => f.startsWith(p)).length, -".json".length));
    if (!ids.length) {
      throw new Error(`No manifest or release files for ${username} in ${dir}.`);
    }
  }
  const releases = [];
  let missing = 0;
  let unreadable = 0;
  for (const id of ids) {
    const file = layout.releaseFiles(id).find((f) => fs.existsSync(path.join(dir, f)));
    if (!file) {
      missing += 1;
      continue;
    }
    try {
      releases.push(JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")));
    } catch {
      unreadable += 1;
    }
  }
  return { releases, missing, unreadable, manifestIds: ids.length, source };
}

// ---------------------------------------------------------------------------
// Release measurements
// ---------------------------------------------------------------------------

/** Everything measurable from the saved releases alone (no network). */
export function summarizeReleases(releases) {
  const total = releases.length;
  const noteLengths = [];
  let notesWithMarkup = 0;
  let withReleaseCredits = 0;
  let withTrackCredits = 0;
  let withAnyCredits = 0;
  let withCompanies = 0;
  let withMaster = 0;
  let withIdentifiers = 0;
  let withVideos = 0;
  let videoTotal = 0;
  let withImages = 0;
  let formatReissues = 0;
  const roleOccurrences = new Map();
  const roleReleases = new Map();
  const companyTypes = new Map();
  const identifierTypes = new Map();
  const classCounts = { instrument: 0, vocal: 0, production: 0, other: 0 };

  for (const r of releases) {
    if (nonEmpty(r.notes)) {
      noteLengths.push(r.notes.trim().length);
      if (hasDiscogsMarkup(r.notes)) notesWithMarkup += 1;
    }
    const releaseCredits = r.extraartists ?? [];
    const tracks = trackCredits(r);
    if (releaseCredits.length) withReleaseCredits += 1;
    if (tracks.length) withTrackCredits += 1;
    if (releaseCredits.length || tracks.length) withAnyCredits += 1;
    const seenRoles = new Set();
    for (const credit of [...releaseCredits, ...tracks]) {
      for (const role of splitRoles(credit.role)) {
        const base = baseRole(role);
        increment(roleOccurrences, base);
        seenRoles.add(base);
      }
    }
    for (const role of seenRoles) increment(roleReleases, role);

    const companies = r.companies ?? [];
    if (companies.length) withCompanies += 1;
    for (const type of new Set(companies.map((c) => c.entity_type_name || "(unnamed)"))) {
      increment(companyTypes, type);
    }
    if (Number(r.master_id) > 0) withMaster += 1;
    const identifiers = r.identifiers ?? [];
    if (identifiers.length) withIdentifiers += 1;
    for (const type of new Set(identifiers.map((i) => i.type || "(untyped)"))) {
      increment(identifierTypes, type);
    }
    const videos = r.videos ?? [];
    if (videos.length) withVideos += 1;
    videoTotal += videos.length;
    if ((r.images ?? []).length) withImages += 1;
    if (hasReissueFormat(r)) formatReissues += 1;
  }

  const topRoles = sortedEntries(roleOccurrences, TOP_ROLES).map(([role, credits]) => {
    const klass = classifyRole(role);
    return { role, class: klass, credits, releases: roleReleases.get(role) ?? 0 };
  });
  // Class totals cover every role, not just the top 40.
  const classReleases = { instrument: 0, vocal: 0, production: 0, other: 0 };
  for (const r of releases) {
    const classes = new Set();
    for (const credit of [...(r.extraartists ?? []), ...trackCredits(r)]) {
      for (const role of splitRoles(credit.role)) classes.add(classifyRole(role));
    }
    for (const klass of classes) classReleases[klass] += 1;
  }
  for (const [role, credits] of roleOccurrences) classCounts[classifyRole(role)] += credits;

  return {
    total,
    notes: {
      count: noteLengths.length,
      medianLength: median(noteLengths),
      maxLength: noteLengths.length ? Math.max(...noteLengths) : 0,
      withMarkup: notesWithMarkup,
    },
    credits: {
      releaseLevel: withReleaseCredits,
      trackLevel: withTrackCredits,
      any: withAnyCredits,
      distinctRoles: roleOccurrences.size,
      creditsByClass: classCounts,
      releasesByClass: classReleases,
      topRoles,
    },
    companies: {
      any: withCompanies,
      byType: sortedEntries(companyTypes).map(([type, releases]) => ({ type, releases })),
    },
    masters: { withMasterId: withMaster, formatReissues },
    identifiers: {
      any: withIdentifiers,
      byType: sortedEntries(identifierTypes).map(([type, releases]) => ({ type, releases })),
    },
    videos: { any: withVideos, total: videoTotal },
    images: { any: withImages },
  };
}

// ---------------------------------------------------------------------------
// Discogs API (sampled)
// ---------------------------------------------------------------------------

/**
 * A rate-limited JSON getter for api.discogs.com. `fetchImpl` and `sleep` are
 * injectable so tests make no network calls. A 429 waits for Retry-After (or
 * 10 s) and retries up to three times; 404 resolves null; anything else throws.
 */
/**
 * @param {{ token?: string, delayMs: number, fetchImpl?: any, sleep?: (ms: number) => Promise<void> }} options
 */
export function createDiscogsClient({ token, delayMs, fetchImpl = fetch, sleep = defaultSleep }) {
  let last = 0;
  let requests = 0;
  return {
    get requests() {
      return requests;
    },
    async getJson(pathname) {
      for (let attempt = 0; ; attempt += 1) {
        const wait = last + delayMs - Date.now();
        if (last && wait > 0) await sleep(wait);
        last = Date.now();
        requests += 1;
        const headers = { "User-Agent": USER_AGENT, Accept: "application/json" };
        if (token) headers.Authorization = `Discogs token=${token}`;
        const res = await fetchImpl(`${API}${pathname}`, { headers });
        if (res.status === 404) return null;
        if (res.status === 429 && attempt < 3) {
          const seconds = Number(res.headers?.get?.("retry-after"));
          await sleep(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 10_000);
          continue;
        }
        if (!res.ok) throw new Error(`Discogs ${pathname}: HTTP ${res.status}`);
        return await res.json();
      }
    },
  };
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Artist ids to sample: album artists first, then credited ones, each sorted and strided. */
export function collectArtistIds(releases) {
  const main = new Set();
  const credited = new Set();
  const add = (set, artist) => {
    const id = Number(artist?.id);
    if (id > 0 && id !== VARIOUS_ARTIST_ID) set.add(id);
  };
  for (const r of releases) {
    for (const a of r.artists ?? []) add(main, a);
    for (const a of r.extraartists ?? []) add(credited, a);
    for (const a of trackCredits(r)) add(credited, a);
  }
  for (const id of main) credited.delete(id);
  return {
    main: [...main].sort((a, b) => a - b),
    credited: [...credited].sort((a, b) => a - b),
  };
}

/** Choose which artists to fetch: album artists before credited ones, up to `n`. */
export function chooseArtistSample(pool, n) {
  const fromMain = strideSample(pool.main, n);
  const rest = n - fromMain.length;
  return [...fromMain, ...(rest > 0 ? strideSample(pool.credited, rest) : [])];
}

const KNOWN_NON_OFFICIAL_HOSTS = [
  "wikipedia.org",
  "wikidata.org",
  "musicbrainz.org",
  "bandcamp.com",
  "discogs.com",
  "facebook.com",
  "twitter.com",
  "x.com",
  "instagram.com",
  "youtube.com",
  "youtu.be",
  "soundcloud.com",
  "last.fm",
  "myspace.com",
  "spotify.com",
  "apple.com",
  "amazon.com",
  "beatport.com",
  "allmusic.com",
  "rateyourmusic.com",
  "imdb.com",
  "residentadvisor.net",
  "ra.co",
  "genius.com",
  "deezer.com",
  "tiktok.com",
  "linkedin.com",
  "vimeo.com",
  "mixcloud.com",
  "patreon.com",
  "wikimedia.org",
  "viaf.org",
  "secondhandsongs.com",
  "whosampled.com",
  "AllMusic.com",
].map((h) => h.toLowerCase());

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function hostMatches(host, domain) {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Which outside sources one artist's `urls` link to. */
export function classifyArtistUrls(urls) {
  const hosts = (urls ?? []).map(hostOf).filter(Boolean);
  const has = (domain) => hosts.some((h) => hostMatches(h, domain));
  return {
    any: hosts.length > 0,
    wikipedia: has("wikipedia.org"),
    wikidata: has("wikidata.org"),
    musicbrainz: has("musicbrainz.org"),
    bandcamp: has("bandcamp.com"),
    // Heuristic: a link that is not a known profile, store or encyclopedia host.
    officialSite: hosts.some((h) => !KNOWN_NON_OFFICIAL_HOSTS.some((d) => hostMatches(h, d))),
  };
}

/** Summarize fetched artist payloads (null = 404). */
export function summarizeArtists(artists, { poolSize = 0, requested = artists.length } = {}) {
  const found = artists.filter(Boolean);
  const profileLengths = [];
  let profileMarkup = 0;
  let withImages = 0;
  const links = { any: 0, wikipedia: 0, wikidata: 0, musicbrainz: 0, bandcamp: 0, officialSite: 0 };
  const linksById = new Map();
  for (const a of found) {
    if (nonEmpty(a.profile)) {
      profileLengths.push(a.profile.trim().length);
      if (hasDiscogsMarkup(a.profile)) profileMarkup += 1;
    }
    if ((a.images ?? []).length) withImages += 1;
    const c = classifyArtistUrls(a.urls);
    for (const key of Object.keys(links)) if (c[key]) links[key] += 1;
    linksById.set(Number(a.id), c.wikipedia || c.wikidata || c.musicbrainz || c.bandcamp);
  }
  return {
    poolSize,
    requested,
    sampled: found.length,
    notFound: artists.length - found.length,
    profile: {
      count: profileLengths.length,
      medianLength: median(profileLengths),
      maxLength: profileLengths.length ? Math.max(...profileLengths) : 0,
      withMarkup: profileMarkup,
    },
    images: { any: withImages },
    links,
    linksById,
  };
}

/**
 * Reissues among releases that have a master: the master's year differs from
 * the release's. `masterYears` maps master id -> year (0 or missing = unknown).
 */
export function summarizeReissues(releases, masterYears, { requested = 0, poolSize = 0 } = {}) {
  let sampledReleases = 0;
  let reissues = 0;
  let originals = 0;
  let unknown = 0;
  for (const r of releases) {
    const masterId = Number(r.master_id);
    if (!(masterId > 0) || !masterYears.has(masterId)) continue;
    sampledReleases += 1;
    const masterYear = Number(masterYears.get(masterId));
    const releaseYear = Number(r.year);
    if (!(masterYear > 0) || !(releaseYear > 0)) unknown += 1;
    else if (masterYear !== releaseYear) reissues += 1;
    else originals += 1;
  }
  return {
    poolSize,
    requested,
    mastersSampled: masterYears.size,
    releasesSampled: sampledReleases,
    reissues,
    originals,
    unknownYear: unknown,
  };
}

// ---------------------------------------------------------------------------
// Gaps
// ---------------------------------------------------------------------------

function artistIdsOf(release) {
  return (release.artists ?? [])
    .map((a) => Number(a.id))
    .filter((id) => id > 0 && id !== VARIOUS_ARTIST_ID);
}

/**
 * Releases with no notes and no credits, by Discogs genre and decade. Where the
 * artist sample covers every album artist of a release it also asks about
 * artist links (a Wikipedia, Wikidata, MusicBrainz or Bandcamp URL).
 */
export function summarizeGaps(releases, linksById = new Map()) {
  const genre = new Map();
  const decade = new Map();
  const bump = (map, key, gap, assessed, bare) => {
    const row = map.get(key) ?? { releases: 0, noNotesNoCredits: 0, assessed: 0, noneOfThree: 0 };
    row.releases += 1;
    if (gap) row.noNotesNoCredits += 1;
    if (assessed) row.assessed += 1;
    if (bare) row.noneOfThree += 1;
    map.set(key, row);
  };
  let noNotesNoCredits = 0;
  let assessed = 0;
  let noneOfThree = 0;
  for (const r of releases) {
    const gap = !nonEmpty(r.notes) && !(r.extraartists ?? []).length && !trackCredits(r).length;
    const ids = artistIdsOf(r);
    const isAssessed = ids.length > 0 && ids.every((id) => linksById.has(id));
    const bare = gap && isAssessed && !ids.some((id) => linksById.get(id));
    if (gap) noNotesNoCredits += 1;
    if (isAssessed) assessed += 1;
    if (bare) noneOfThree += 1;
    const genres = (r.genres ?? []).length ? r.genres : ["(no genre)"];
    for (const g of genres) bump(genre, g, gap, isAssessed, bare);
    bump(decade, decadeOf(r.year), gap, isAssessed, bare);
  }
  const rows = (map, order) =>
    [...map.entries()].sort(order).map(([key, row]) => ({ key, ...row }));
  return {
    noNotesNoCredits,
    assessed,
    noneOfThree,
    byGenre: rows(genre, (a, b) => b[1].releases - a[1].releases || a[0].localeCompare(b[0])),
    byDecade: rows(decade, (a, b) => a[0].localeCompare(b[0])),
  };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function table(headers, rows) {
  const line = (cells) => `| ${cells.join(" | ")} |`;
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

function share(part, whole) {
  return `${part} (${pct(part, whole)}%)`;
}

export function buildReport(data) {
  const { username, load, releases: R, reissues, artists, gaps } = data;
  const total = R.total;
  const out = [];
  out.push(`# Discogs data coverage: ${username}`);
  out.push("");
  out.push(
    `Saved releases read: **${total}** of ${load.manifestIds} in the manifest` +
      ` (${load.missing} missing a file, ${load.unreadable} unreadable).`,
  );
  out.push("");

  out.push("## Releases (saved JSON, every release)");
  out.push("");
  out.push(
    table(
      ["Field", "Releases", "Detail"],
      [
        [
          "`notes`",
          share(R.notes.count, total),
          `median ${R.notes.medianLength} chars, max ${R.notes.maxLength}; ${share(R.notes.withMarkup, R.notes.count)} of the notes carry Discogs markup`,
        ],
        [
          "`extraartists` (any credit)",
          share(R.credits.any, total),
          `${R.credits.releaseLevel} release-level, ${R.credits.trackLevel} with track-level credits; ${R.credits.distinctRoles} distinct roles`,
        ],
        [
          "`companies`",
          share(R.companies.any, total),
          R.companies.byType.length ? `${R.companies.byType.length} entity types` : "none",
        ],
        [
          "`master_id`",
          share(R.masters.withMasterId, total),
          "the rest are not tied to a master release",
        ],
        [
          "format says reissue, repress or remaster",
          share(R.masters.formatReissues, total),
          "from `formats[].descriptions`; needs no master lookup",
        ],
        [
          "`identifiers`",
          share(R.identifiers.any, total),
          R.identifiers.byType
            .slice(0, 4)
            .map((t) => `${t.type}: ${t.releases}`)
            .join(", ") || "none",
        ],
        ["`videos`", share(R.videos.any, total), `${R.videos.total} videos in total`],
        ["`images`", share(R.images.any, total), ""],
      ],
    ),
  );
  out.push("");

  out.push("### Credit roles (#1331)");
  out.push("");
  out.push(
    table(
      ["Class", "Credits", "Releases with one"],
      ["instrument", "vocal", "production", "other"].map((k) => [
        k,
        R.credits.creditsByClass[k],
        share(R.credits.releasesByClass[k], total),
      ]),
    ),
  );
  out.push("");
  out.push(`Top ${R.credits.topRoles.length} roles:`);
  out.push("");
  out.push(
    table(
      ["#", "Role", "Class", "Credits", "Releases"],
      R.credits.topRoles.map((r, i) => [i + 1, r.role, r.class, r.credits, r.releases]),
    ),
  );
  out.push("");

  out.push("### Companies by type (#1331)");
  out.push("");
  out.push(
    R.companies.byType.length
      ? table(
          ["Type", "Releases"],
          R.companies.byType.map((t) => [t.type, share(t.releases, total)]),
        )
      : "No releases have companies.",
  );
  out.push("");

  out.push("### Reissues (#1331)");
  out.push("");
  if (reissues) {
    out.push(
      `${share(R.masters.withMasterId, total)} releases have a \`master_id\` (${reissues.poolSize} distinct masters).` +
        ` Sampled **${reissues.mastersSampled}** masters with \`GET /masters/{id}\`, covering ${reissues.releasesSampled} releases:`,
    );
    out.push("");
    out.push(
      table(
        ["Result", "Releases", "Share of sampled"],
        [
          [
            "Reissue (master year differs)",
            reissues.reissues,
            `${pct(reissues.reissues, reissues.releasesSampled)}%`,
          ],
          [
            "Same year as master",
            reissues.originals,
            `${pct(reissues.originals, reissues.releasesSampled)}%`,
          ],
          [
            "Year unknown",
            reissues.unknownYear,
            `${pct(reissues.unknownYear, reissues.releasesSampled)}%`,
          ],
        ],
      ),
    );
  } else {
    out.push(
      `Skipped: no master sample requested (\`--sample-masters N\`). ${share(R.masters.withMasterId, total)} releases carry a \`master_id\`;` +
        " the master's year needs one `GET /masters/{id}` each, so how many are reissues is not measured.",
    );
  }
  out.push("");

  out.push("### Identifiers by type");
  out.push("");
  out.push(
    R.identifiers.byType.length
      ? table(
          ["Type", "Releases"],
          R.identifiers.byType.map((t) => [t.type, share(t.releases, total)]),
        )
      : "No identifiers.",
  );
  out.push("");

  out.push("## Artists (sampled from the Discogs API, #1333)");
  out.push("");
  if (artists) {
    const n = artists.sampled;
    out.push(
      `Artist data is not saved by the import. Sampled **${n}** artists (asked for ${artists.requested}` +
        `; pool: ${artists.pool.main} album artists, ${artists.pool.credited} further credited artists` +
        `${artists.notFound ? `; ${artists.notFound} not found` : ""}). Album artists are sampled first, so these percentages describe the artists of the albums, not session credits.`,
    );
    out.push("");
    out.push(
      table(
        ["Field", "Artists", "Detail"],
        [
          [
            "`profile`",
            share(artists.profile.count, n),
            `median ${artists.profile.medianLength} chars, max ${artists.profile.maxLength}; ${share(artists.profile.withMarkup, artists.profile.count)} with markup`,
          ],
          ["`images`", share(artists.images.any, n), ""],
          ["`urls` (any)", share(artists.links.any, n), ""],
          ["links to Wikipedia", share(artists.links.wikipedia, n), ""],
          ["links to Wikidata", share(artists.links.wikidata, n), ""],
          ["links to MusicBrainz", share(artists.links.musicbrainz, n), ""],
          ["links to Bandcamp", share(artists.links.bandcamp, n), ""],
          [
            "official site (heuristic)",
            share(artists.links.officialSite, n),
            "any link that is not a known profile, store or encyclopedia host",
          ],
        ],
      ),
    );
  } else {
    out.push("Skipped: no artist sample requested (`--sample-artists N`).");
  }
  out.push("");

  out.push("## Gaps: where outside sources would help most");
  out.push("");
  out.push(
    `Releases with no notes **and** no credits (release or track level): **${share(gaps.noNotesNoCredits, total)}**.`,
  );
  if (artists) {
    out.push(
      `Of the ${gaps.assessed} releases whose album artists were all sampled: ${gaps.noneOfThree} have no notes, no credits and no Wikipedia, Wikidata, MusicBrainz or Bandcamp artist link.`,
    );
  } else {
    out.push("Artist links need `--sample-artists`, so the three-way gap is not measured.");
  }
  out.push("");
  const gapTable = (rows, label) =>
    table(
      [
        label,
        "Releases",
        "No notes, no credits",
        ...(artists ? ["Artist-assessed", "None of the three"] : []),
      ],
      rows.map((row) => [
        row.key,
        row.releases,
        `${row.noNotesNoCredits} (${pct(row.noNotesNoCredits, row.releases)}%)`,
        ...(artists ? [row.assessed, row.noneOfThree] : []),
      ]),
    );
  out.push("### By Discogs genre (a release counts under each of its genres)");
  out.push("");
  out.push(gapTable(gaps.byGenre, "Genre"));
  out.push("");
  out.push("### By decade");
  out.push("");
  out.push(gapTable(gaps.byDecade, "Decade"));
  out.push("");
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

/**
 * @param {string[]} argv
 * @returns {any}
 */
export function parseArgs(argv) {
  const opts = { sampleArtists: 0, sampleMasters: 0, json: false };
  const takesValue = new Set([
    "--username",
    "--friend-id",
    "--exports-dir",
    "--sample-artists",
    "--sample-masters",
    "--delay-ms",
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    if (!takesValue.has(arg)) throw new Error(`Unknown option: ${arg}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
    i += 1;
    const asCount = (name) => {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
      return n;
    };
    if (arg === "--username") opts.username = value;
    if (arg === "--friend-id") {
      const n = Number(value);
      if (!Number.isInteger(n) || n <= 0) throw new Error("--friend-id must be a positive integer");
      opts.friendId = n;
    }
    if (arg === "--exports-dir") opts.exportsDir = value;
    if (arg === "--sample-artists") opts.sampleArtists = asCount(arg);
    if (arg === "--sample-masters") opts.sampleMasters = asCount(arg);
    if (arg === "--delay-ms") opts.delayMs = asCount(arg);
  }
  if (!opts.help && !opts.username && !opts.friendId) {
    throw new Error("Pass --username NAME or --friend-id N");
  }
  if (opts.username && opts.friendId) throw new Error("Pass --username or --friend-id, not both");
  return opts;
}

const USAGE = `Usage: node scripts/discogs-data-coverage.mjs (--username NAME[,NAME2] | --friend-id N)
  [--exports-dir DIR] [--sample-artists N] [--sample-masters N] [--delay-ms N] [--json]`;

async function resolveUsernameFromDb(friendId, env) {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
  try {
    const { rows } = await pool.query("SELECT username FROM friends WHERE id = $1", [friendId]);
    if (!rows.length) throw new Error(`No friend with id ${friendId}`);
    return rows[0].username;
  } finally {
    await pool.end();
  }
}

/**
 * Run the whole measurement. `deps` lets tests inject the Discogs client, the
 * username lookup and a progress logger; returns the text to print.
 */
/**
 * @param {string[]} argv
 * @param {Env} [env]
 * @param {any} [deps]
 */
export async function run(argv, env = process.env, deps = {}) {
  const opts = parseArgs(argv);
  if (opts.help) return USAGE;
  const usernames = opts.username
    ? opts.username
        .split(",")
        .map((u) => u.trim())
        .filter(Boolean)
    : [await (deps.resolveUsername ?? resolveUsernameFromDb)(opts.friendId, env)];
  const results = [];
  for (const username of usernames) results.push(await measureUser(username, opts, env, deps));
  if (opts.json) return JSON.stringify(results.length === 1 ? results[0] : results, null, 2);
  return results.map(buildReport).join("\n---\n\n");
}

/** ./discogs_exports, else the app container's /app/discogs_exports (its working directory is not /app). */
export function defaultExportsDir(exists = fs.existsSync) {
  if (exists("discogs_exports")) return "discogs_exports";
  return exists("/app/discogs_exports") ? "/app/discogs_exports" : "discogs_exports";
}

async function measureUser(username, opts, env, deps) {
  const log = deps.log ?? ((msg) => process.stderr.write(`${msg}\n`));
  const dir = path.resolve(opts.exportsDir ?? env.DISCOGS_EXPORTS_DIR ?? defaultExportsDir());
  const load = loadReleases(dir, username, env);
  const releases = load.releases;
  const summary = summarizeReleases(releases);

  const needsApi = opts.sampleArtists > 0 || opts.sampleMasters > 0;
  const client = needsApi
    ? (deps.client ??
      createDiscogsClient({
        token: env.DISCOGS_USER_TOKEN,
        delayMs: opts.delayMs ?? (env.DISCOGS_USER_TOKEN ? 1100 : 2500),
      }))
    : null;

  let artists = null;
  let linksById = new Map();
  if (opts.sampleArtists > 0) {
    const pool = collectArtistIds(releases);
    const ids = chooseArtistSample(pool, opts.sampleArtists);
    const fetched = [];
    for (const [i, id] of ids.entries()) {
      log(`artist ${i + 1}/${ids.length}: ${id}`);
      fetched.push(await client.getJson(`/artists/${id}`));
    }
    const sample = summarizeArtists(fetched, { requested: ids.length });
    linksById = sample.linksById;
    const { linksById: _omit, ...rest } = sample;
    artists = { ...rest, pool: { main: pool.main.length, credited: pool.credited.length } };
  }

  let reissues = null;
  if (opts.sampleMasters > 0) {
    const masterIds = [
      ...new Set(releases.map((r) => Number(r.master_id)).filter((id) => id > 0)),
    ].sort((a, b) => a - b);
    const ids = strideSample(masterIds, opts.sampleMasters);
    const years = new Map();
    for (const [i, id] of ids.entries()) {
      log(`master ${i + 1}/${ids.length}: ${id}`);
      const master = await client.getJson(`/masters/${id}`);
      if (master) years.set(id, Number(master.year) || 0);
    }
    reissues = summarizeReissues(releases, years, {
      requested: ids.length,
      poolSize: masterIds.length,
    });
  }

  const data = {
    username,
    load: {
      manifestIds: load.manifestIds,
      read: releases.length,
      missing: load.missing,
      unreadable: load.unreadable,
    },
    releases: summary,
    reissues,
    artists,
    gaps: summarizeGaps(releases, linksById),
    apiRequests: client ? client.requests : 0,
  };
  return data;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2))
    .then((text) => process.stdout.write(`${text}\n`))
    .catch((error) => {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    });
}
