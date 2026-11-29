import type {
  AlbumAbout,
  AlbumCreditRole,
  AlbumPressing,
  AlbumRoleClass,
} from "@groovenet/contracts";

// Wording for the album page's "About this record" section (#1331). Pure.

export const CREDIT_CLASS_LABELS: Record<AlbumRoleClass, string> = {
  instrument: "Musicians",
  vocal: "Vocals",
  production: "Production",
  other: "Other credits",
};

/**
 * One line on the pressing: "1998 reissue of the 1974 original" when the
 * master's year decided, "Reissue · 1998" (the format's own words) when only
 * the format says so. Null when there is nothing beyond the year the header
 * already shows: since #1338 that is the original year, so a release without a
 * year of its own but with a master year ("Original release 1974") says nothing.
 */
export function pressingSummary(p: AlbumPressing | null | undefined): string | null {
  if (!p) return null;
  if (p.is_reissue && p.original_year && p.release_year) {
    return `${p.release_year} reissue of the ${p.original_year} original`;
  }
  if (p.is_reissue) {
    const words = p.reissue_format.length ? p.reissue_format.join(", ") : "Reissue";
    return p.release_year ? `${words} · ${p.release_year}` : words;
  }
  return null;
}

/** "Guitar (Acoustic)": the role and its Discogs detail. Tracks are rendered apart. */
export function roleLabel(role: AlbumCreditRole): string {
  return role.detail ? `${role.role} (${role.detail})` : role.role;
}

/** Whether the section has anything to show; an album with none renders no section at all. */
export function hasAboutContent(about: AlbumAbout | null | undefined): about is AlbumAbout {
  if (!about?.parsed) return false;
  return (
    about.credits.length > 0 ||
    about.companies.length > 0 ||
    about.notes !== null ||
    pressingSummary(about.pressing) !== null
  );
}

/** People shown per credit class before "Show all". */
export const CREDIT_PEOPLE_SHOWN = 8;
/** Notes longer than this start clamped. */
export const NOTES_CLAMP_CHARS = 600;

/**
 * The track page's one line about its album (#1331), which links to the
 * section rather than repeating it: "1998 reissue of the 1974 original · 31
 * people credited · recorded at Wally Heider Studios · notes".
 */
export function aboutTeaser(about: AlbumAbout): string {
  const people = new Set(
    about.credits.flatMap((g) => g.people.map((p) => p.discogs_artist_id ?? p.name)),
  ).size;
  const recorded = about.companies.find((g) => g.type === "Recorded At")?.companies[0]?.name;
  return [
    pressingSummary(about.pressing),
    people > 0 ? `${people} ${people === 1 ? "person" : "people"} credited` : null,
    recorded ? `recorded at ${recorded}` : null,
    about.notes ? "notes" : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
