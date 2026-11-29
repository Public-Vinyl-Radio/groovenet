/**
 * "About this record" facts from a saved Discogs release (#1331): credits by
 * role, companies, cleaned notes and the reissue signals. Pure: it reads the
 * release JSON the import saved and nothing else, so the import and the
 * backfill parse the same file the same way.
 *
 * The input is the file as Discogs sent it, so every field is read
 * defensively: a missing or odd-shaped field is an empty result, never a throw.
 */
import { createHash } from "crypto";
import {
  baseRole,
  classifyRole,
  reissueFormatDescriptions,
  roleDetail,
  splitRoles,
  type RoleClass,
} from "@/lib/discogs/credits";

/** Bump when parsing changes, so the backfill rewrites every album once. */
export const RELEASE_FACTS_VERSION = 1;

export type ParsedCredit = {
  ordinal: number;
  discogs_artist_id: number | null;
  /** The Discogs artist name without its "(5)" disambiguation. */
  name: string;
  /** How the release credits them (Discogs `anv`), else `name`. */
  credited_as: string;
  /** Spelling-normalised role without detail: "Guitar", "Written By". */
  role: string;
  /** The one role as written, detail included: "Guitar [Acoustic]". */
  role_raw: string;
  role_detail: string | null;
  role_class: RoleClass;
  /** A release-level credit's own track list ("A1 to A3, B2"); null when it covers the record. */
  tracks: string | null;
  /** Set for a credit on one track of the tracklist. */
  track_position: string | null;
};

export type ParsedCompany = {
  ordinal: number;
  entity_type: string;
  name: string;
  discogs_id: number | null;
  catno: string | null;
};

export type NoteSegment =
  | { kind: "text"; text: string }
  | { kind: "artist"; text: string | null; discogs_id: number | null }
  | { kind: "label"; text: string | null; discogs_id: number | null }
  | { kind: "release"; text: string | null; discogs_id: number }
  | { kind: "master"; text: string | null; discogs_id: number }
  | { kind: "url"; text: string; url: string };

export type ParsedReleaseFacts = {
  master_id: number | null;
  release_year: number | null;
  /** Format descriptions naming a reissue, repress or remaster ("Reissue", "Remastered"). */
  reissue_format: string[];
  /** The notes as plain text, markup resolved; null when the release has none. */
  notes_text: string | null;
  notes_segments: NoteSegment[];
  credits: ParsedCredit[];
  companies: ParsedCompany[];
};

type Obj = Record<string, unknown>;

const asObj = (value: unknown): Obj | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : null;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const asText = (value: unknown): string =>
  typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";

/** A positive integer id, else null (Discogs uses 0 for "no entity"). */
function asId(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(asText(value));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** "David Brown (5)" -> "David Brown": Discogs' numeric disambiguation is not part of the name. */
export function stripDisambiguation(name: string): string {
  return name.replace(/\s+\(\d+\)$/, "").trim();
}

function creditRows(
  raw: unknown,
  scope: { tracks?: boolean; trackPosition: string | null },
  start: number,
): ParsedCredit[] {
  const credit = asObj(raw);
  if (!credit) return [];
  const name = stripDisambiguation(asText(credit.name));
  if (!name) return [];
  const anv = asText(credit.anv);
  const tracks = scope.tracks ? asText(credit.tracks) || null : null;
  const roles = splitRoles(credit.role);
  return (roles.length ? roles : [""]).map((roleRaw, i) => ({
    ordinal: start + i,
    discogs_artist_id: asId(credit.id),
    name,
    credited_as: anv || name,
    role: roleRaw ? baseRole(roleRaw) : "Credited",
    role_raw: roleRaw,
    role_detail: roleDetail(roleRaw),
    role_class: classifyRole(roleRaw),
    tracks,
    track_position: scope.trackPosition,
  }));
}

/** Release credits, then each track's (sub-tracks included), one row per role, in Discogs order. */
export function parseCredits(release: unknown): ParsedCredit[] {
  const r = asObj(release) ?? {};
  const out: ParsedCredit[] = [];
  const seen = new Set<string>();
  const push = (rows: ParsedCredit[]) => {
    for (const row of rows) {
      const key = [
        row.discogs_artist_id ?? row.name,
        row.role_raw,
        row.tracks,
        row.track_position,
      ].join("\u0000");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...row, ordinal: out.length });
    }
  };
  for (const credit of asArray(r.extraartists)) {
    push(creditRows(credit, { tracks: true, trackPosition: null }, out.length));
  }
  const walk = (tracks: unknown[], parentPosition: string | null) => {
    for (const rawTrack of tracks) {
      const track = asObj(rawTrack);
      if (!track) continue;
      const position = asText(track.position) || parentPosition;
      for (const credit of asArray(track.extraartists)) {
        push(creditRows(credit, { trackPosition: position }, out.length));
      }
      walk(asArray(track.sub_tracks), position);
    }
  };
  walk(asArray(r.tracklist), null);
  return out;
}

export function parseCompanies(release: unknown): ParsedCompany[] {
  const r = asObj(release) ?? {};
  const out: ParsedCompany[] = [];
  for (const raw of asArray(r.companies)) {
    const company = asObj(raw);
    const name = company ? stripDisambiguation(asText(company.name)) : "";
    const type = company ? asText(company.entity_type_name) : "";
    if (!company || !name || !type) continue;
    out.push({
      ordinal: out.length,
      entity_type: type,
      name,
      discogs_id: asId(company.id),
      catno: asText(company.catno) || null,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

type NameMaps = {
  artistsById: Map<number, string>;
  artistsByName: Map<string, number>;
  labelsById: Map<number, string>;
};

/** Names the release itself gives for the ids its notes mention. */
function nameMaps(release: unknown): NameMaps {
  const r = asObj(release) ?? {};
  const artistsById = new Map<number, string>();
  const artistsByName = new Map<string, number>();
  const labelsById = new Map<number, string>();
  const addArtist = (raw: unknown) => {
    const a = asObj(raw);
    const id = a ? asId(a.id) : null;
    const name = a ? stripDisambiguation(asText(a.name)) : "";
    if (!id || !name) return;
    if (!artistsById.has(id)) artistsById.set(id, name);
    if (!artistsByName.has(name.toLowerCase())) artistsByName.set(name.toLowerCase(), id);
  };
  asArray(r.artists).forEach(addArtist);
  asArray(r.extraartists).forEach(addArtist);
  const walk = (tracks: unknown[]) => {
    for (const raw of tracks) {
      const t = asObj(raw);
      if (!t) continue;
      asArray(t.artists).forEach(addArtist);
      asArray(t.extraartists).forEach(addArtist);
      walk(asArray(t.sub_tracks));
    }
  };
  walk(asArray(r.tracklist));
  for (const raw of [...asArray(r.labels), ...asArray(r.companies)]) {
    const l = asObj(raw);
    const id = l ? asId(l.id) : null;
    const name = l ? stripDisambiguation(asText(l.name)) : "";
    if (id && name && !labelsById.has(id)) labelsById.set(id, name);
  }
  return { artistsById, artistsByName, labelsById };
}

const KIND_BY_LETTER = { a: "artist", l: "label", r: "release", m: "master" } as const;
const KIND_BY_PATH = {
  artist: "artist",
  label: "label",
  release: "release",
  master: "master",
} as const;

/** The plain word used for an id the notes name but the release doesn't: "release 18302275". */
export function fallbackSegmentText(
  kind: "artist" | "label" | "release" | "master",
  id: number | null,
): string {
  return id ? `${kind} ${id}` : kind;
}

/** Only http(s) links survive; anything else keeps its text and loses the link. */
function safeUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Discogs' own markup in free text, as the importer stores it:
 * `[a123]`, `[l123]`, `[r123]`, `[m123]`, `[a=Name]`, `[l=Name]`, `[r=123]`,
 * `[m=123]`, `[url=https://…]text[/url]`, and `[b]`/`[i]`/`[u]` (dropped).
 * Other brackets (`[sic]`, `[...]`, `[Rear sleeve:]`) are the text as written.
 */
const TOKEN =
  /\[url=([^\]]+)\]([\s\S]*?)\[\/url\]|\[([alrm])(\d+)\]|\[([alrm])=([^\]]+)\]|\[\/?(?:b|i|u)\]/gi;

/**
 * Split notes into text and references. Ids are named from the release's own
 * credits and labels where it has them; the reader resolves the rest (an
 * artist page, an album in the library) or shows the fallback word.
 */
export function parseNotes(notes: unknown, release: unknown = {}): NoteSegment[] {
  const text = typeof notes === "string" ? notes.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) return [];
  const maps = nameMaps(release);
  const segments: NoteSegment[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const last = segments[segments.length - 1];
    if (last?.kind === "text") last.text += value;
    else segments.push({ kind: "text", text: value });
  };
  const reference = (
    kind: "artist" | "label" | "release" | "master",
    id: number | null,
    name: string | null,
  ): NoteSegment => {
    if (kind === "artist")
      return {
        kind,
        discogs_id: id,
        text: name ?? (id ? (maps.artistsById.get(id) ?? null) : null),
      };
    if (kind === "label")
      return {
        kind,
        discogs_id: id,
        text: name ?? (id ? (maps.labelsById.get(id) ?? null) : null),
      };
    return { kind, discogs_id: id as number, text: name };
  };

  let last = 0;
  const token = new RegExp(TOKEN.source, TOKEN.flags);
  for (let m = token.exec(text); m !== null; m = token.exec(text)) {
    pushText(text.slice(last, m.index));
    last = m.index + m[0].length;
    const [, urlValue, urlText, idLetter, idValue, eqLetter, eqValue] = m;
    if (urlValue !== undefined) {
      const label = urlText.trim();
      const url = safeUrl(urlValue);
      // A link to a Discogs page is a reference: it may be in this library.
      const discogs = url?.match(
        /^https?:\/\/(?:www\.)?discogs\.com\/(?:[a-z]{2}\/)?(artist|label|release|master)\/(\d+)/i,
      );
      if (discogs) {
        const kind = KIND_BY_PATH[discogs[1].toLowerCase() as keyof typeof KIND_BY_PATH];
        segments.push(reference(kind, Number(discogs[2]), label || null));
      } else if (url) {
        segments.push({ kind: "url", text: label || url, url });
      } else {
        pushText(label);
      }
    } else if (idLetter !== undefined) {
      const kind = KIND_BY_LETTER[idLetter.toLowerCase() as keyof typeof KIND_BY_LETTER];
      segments.push(reference(kind, asId(idValue), null));
    } else if (eqLetter !== undefined) {
      const kind = KIND_BY_LETTER[eqLetter.toLowerCase() as keyof typeof KIND_BY_LETTER];
      const value = eqValue.trim();
      if (kind === "release" || kind === "master") {
        const id = asId(value);
        if (id) segments.push(reference(kind, id, null));
        else pushText(value);
      } else {
        const name = stripDisambiguation(value);
        const id = kind === "artist" ? (maps.artistsByName.get(name.toLowerCase()) ?? null) : null;
        segments.push(reference(kind, id, name));
      }
    }
    // [b], [/b], [i], [u]: formatting only, dropped.
  }
  pushText(text.slice(last));
  return segments;
}

/** The text a segment reads as, before the reader resolves anything. */
export function segmentText(segment: NoteSegment): string {
  if (segment.kind === "text" || segment.kind === "url") return segment.text;
  return segment.text ?? fallbackSegmentText(segment.kind, segment.discogs_id);
}

export function notesPlainText(segments: NoteSegment[]): string | null {
  const text = segments.map(segmentText).join("").trim();
  return text || null;
}

// ---------------------------------------------------------------------------
// Whole release
// ---------------------------------------------------------------------------

export function parseReleaseFacts(release: unknown): ParsedReleaseFacts {
  const r = asObj(release) ?? {};
  const segments = parseNotes(r.notes, r);
  const year = asId(r.year);
  return {
    master_id: asId(r.master_id),
    release_year: year,
    reissue_format: reissueFormatDescriptions(r),
    notes_text: notesPlainText(segments),
    notes_segments: segments,
    credits: parseCredits(r),
    companies: parseCompanies(r),
  };
}

/** What the backfill compares to skip an unchanged album: the parse plus its version. */
export function releaseFactsHash(facts: ParsedReleaseFacts): string {
  return createHash("sha256")
    .update(`${RELEASE_FACTS_VERSION}\n${JSON.stringify(facts)}`)
    .digest("hex");
}

// ---------------------------------------------------------------------------
// Reading: the reissue rule and the companies a reader wants
// ---------------------------------------------------------------------------

export type PressingSignal = "master_year" | "format";

export type Pressing = {
  release_year: number | null;
  /** The master's year, when it is known and earlier than this pressing (or the release has no year). */
  original_year: number | null;
  /** null: not known yet (a master whose year was never fetched, and no format signal). */
  is_reissue: boolean | null;
  /** Which signal decided `is_reissue`. */
  signal: PressingSignal | null;
};

/**
 * Original year vs. this pressing. Two signals: the master's year compared
 * with the release's, and the format descriptions (Reissue, Repress,
 * Remastered), which cost nothing but are missing from many reissues.
 *
 * **The years win when both are known.** A master year before the release year
 * is a reissue whatever the format says; the same year is not, even when the
 * format says "Repress" (a same-year repress is still the original pressing
 * run, and "a 1974 reissue of a 1974 LP" says nothing). A master year after the
 * release year is bad data, so the years are ignored. Without usable years the
 * format signal decides on its own.
 */
export function resolvePressing(input: {
  release_year: number | null;
  master_id: number | null;
  master_year: number | null;
  reissue_format: string[];
}): Pressing {
  const release = input.release_year && input.release_year > 0 ? input.release_year : null;
  const master = input.master_year && input.master_year > 0 ? input.master_year : null;
  const format = input.reissue_format.length > 0;
  if (release && master && master <= release) {
    return master < release
      ? { release_year: release, original_year: master, is_reissue: true, signal: "master_year" }
      : { release_year: release, original_year: null, is_reissue: false, signal: "master_year" };
  }
  const original = master && !release ? master : null;
  if (format)
    return { release_year: release, original_year: original, is_reissue: true, signal: "format" };
  // No master at all and nothing in the format: nothing says it was pressed before.
  if (!input.master_id)
    return { release_year: release, original_year: null, is_reissue: false, signal: null };
  return {
    release_year: release,
    original_year: original,
    is_reissue: master ? false : null,
    signal: null,
  };
}

/**
 * The album's original year (#1338): when the music first came out, by the
 * reissue rule above, comparing the master year with the pressing year. The
 * master year when it is no later than the pressing (an original pressing gets
 * its own year), or when the pressing year is unknown; null when there is no
 * usable master year or it is after the pressing (bad data), so readers fall
 * back to the pressing year.
 */
export function resolveOriginalYear(input: {
  pressing_year: number | null;
  master_id: number | null;
  master_year: number | null;
}): number | null {
  // The format words never move the year, so they are left out.
  const pressing = resolvePressing({
    release_year: input.pressing_year,
    master_id: input.master_id,
    master_year: input.master_year,
    reissue_format: [],
  });
  if (pressing.signal === "master_year") return pressing.original_year ?? pressing.release_year;
  return pressing.original_year;
}

/** Where the record was made and pressed, in the order a record is made. */
export const STUDIO_COMPANY_TYPES = [
  "Recorded At",
  "Overdubbed At",
  "Engineered At",
  "Produced At",
  "Mixed At",
  "Remixed At",
  "Edited At",
  "Mastered At",
  "Remastered At",
  "Lacquer Cut At",
  "Plated At",
  "Pressed By",
] as const;

/** Copyright and publishing notices: legal boilerplate, never shown. */
export const LEGAL_COMPANY_TYPE =
  /copyright|published by|trademark|rights society|licensed through/i;

export type CompanyGroup = {
  type: string;
  /** "studio": where it was made and pressed; "business": distribution, licensing, the record company. */
  group: "studio" | "business";
  companies: { name: string; discogs_id: number | null; catno: string | null }[];
};

/**
 * Companies grouped by type: the studio types first in `STUDIO_COMPANY_TYPES`
 * order, then the rest in Discogs order, legal notices dropped. A name listed
 * twice under one type shows once.
 */
export function groupCompanies(companies: ParsedCompany[]): CompanyGroup[] {
  const byType = new Map<string, CompanyGroup>();
  for (const c of companies) {
    if (LEGAL_COMPANY_TYPE.test(c.entity_type)) continue;
    const studio = (STUDIO_COMPANY_TYPES as readonly string[]).includes(c.entity_type);
    const group = byType.get(c.entity_type) ?? {
      type: c.entity_type,
      group: studio ? ("studio" as const) : ("business" as const),
      companies: [],
    };
    if (!group.companies.some((x) => x.name === c.name)) {
      group.companies.push({ name: c.name, discogs_id: c.discogs_id, catno: c.catno });
    }
    byType.set(c.entity_type, group);
  }
  const rank = (g: CompanyGroup) => {
    const i = (STUDIO_COMPANY_TYPES as readonly string[]).indexOf(g.type);
    return i >= 0 ? i : STUDIO_COMPANY_TYPES.length;
  };
  return [...byType.values()].sort((a, b) => rank(a) - rank(b));
}
