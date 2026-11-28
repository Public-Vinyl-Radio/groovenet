/**
 * Discogs credit roles and release signals, shared by the album facts parser
 * (#1331) and `scripts/discogs-data-coverage.mjs` (#1330), which imports this
 * file directly: Node runs it with its built-in type stripping, so keep it to
 * erasable TypeScript (no enums, namespaces or parameter properties) and give
 * it no imports.
 */

export type RoleClass = "instrument" | "vocal" | "production" | "other";

export const ROLE_CLASSES: readonly RoleClass[] = ["instrument", "vocal", "production", "other"];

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
export function classifyRole(role: unknown): RoleClass {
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
export function splitRoles(roleText: unknown): string[] {
  const roles: string[] = [];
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
export function baseRole(role: unknown): string {
  const cleaned = String(role ?? "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "(none)";
  return cleaned
    .toLowerCase()
    .replace(/(^|\s)(\S)/g, (_m, sp: string, ch: string) => sp + ch.toUpperCase());
}

/** The bracketed detail of one role: "Guitar [Acoustic, 12-String]" -> "Acoustic, 12-String". */
export function roleDetail(role: unknown): string | null {
  const parts = [...String(role ?? "").matchAll(/\[([^\]]*)\]/g)]
    .map((m) => m[1].trim())
    .filter(Boolean);
  return parts.length ? parts.join("; ") : null;
}

/** Discogs markup in free text: [a=Name], [a123], [l=Label], [m123], [url=...], [b]...[/b]. */
const MARKUP = /\[(?:[almrgst]\d+|[almrgst]=[^\]]+|url=[^\]]+)\]|\[\/?(?:b|i|u|url)\]/i;

export function hasDiscogsMarkup(text: unknown): boolean {
  return MARKUP.test(String(text ?? ""));
}

/** Format description words that say this pressing is not the first. */
export const REISSUE_FORMAT_WORDS = /reissue|repress|remaster/i;

type FormatLike = { descriptions?: unknown };

/** The release's format descriptions that name a reissue, repress or remaster, in order, once each. */
export function reissueFormatDescriptions(
  release: { formats?: unknown } | null | undefined,
): string[] {
  const formats = Array.isArray(release?.formats) ? (release.formats as FormatLike[]) : [];
  const found: string[] = [];
  for (const format of formats) {
    const descriptions = Array.isArray(format?.descriptions) ? format.descriptions : [];
    for (const d of descriptions) {
      const text = String(d).trim();
      if (REISSUE_FORMAT_WORDS.test(text) && !found.includes(text)) found.push(text);
    }
  }
  return found;
}

/** A free reissue signal: a format description naming Reissue, Repress or Remastered. */
export function hasReissueFormat(release: { formats?: unknown } | null | undefined): boolean {
  return reissueFormatDescriptions(release).length > 0;
}
