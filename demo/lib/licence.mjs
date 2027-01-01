// The licence rules for the demo library (#1657). Only what lets us transcode, trim and
// redistribute with attribution: CC BY, CC BY-SA, CC0, and Musopen's public-domain releases.
// Anything NonCommercial or NoDerivatives is refused, and so is a licence we cannot name.

const ALLOWED = [
  { re: /^https?:\/\/creativecommons\.org\/licenses\/by\/(\d\.\d)\/?$/, name: (v) => `CC BY ${v}` },
  {
    re: /^https?:\/\/creativecommons\.org\/licenses\/by-sa\/(\d\.\d)\/?$/,
    name: (v) => `CC BY-SA ${v}`,
  },
  {
    re: /^https?:\/\/creativecommons\.org\/publicdomain\/zero\/(\d\.\d)\/?$/,
    name: (v) => `CC0 ${v}`,
  },
];

/** `{ name, url }` for an allowed licence URL, else null. */
export function classifyLicence(url) {
  if (typeof url !== "string") return null;
  const clean = url.trim();
  for (const { re, name } of ALLOWED) {
    const m = re.exec(clean);
    if (m)
      return { name: name(m[1]), url: `${clean.replace(/^http:/, "https:").replace(/\/$/, "")}/` };
  }
  return null;
}

/** True when free text says the work is not free to transcode or redistribute. */
export function restrictedWording(text) {
  return /non-?commercial|no[ -]?deriv|\bby-nc\b|\bby-nd\b|all rights reserved/i.test(text ?? "");
}

/** Attribution line shown in an album's notes and in ATTRIBUTION.md. */
export function attributionLine(album) {
  const by = album.artist === "Various" ? "various artists" : album.artist;
  return `"${album.title}" by ${by}, ${album.licence.name} (${album.licence.url}). Source: ${album.source_page}. Transcoded to AAC.`;
}

/** Album notes for the server: demo label, attribution. */
export function albumNotes(album) {
  return `Demo data, not a real record collection. ${attributionLine(album)}`;
}

/** Problems with a manifest, as strings; empty when it is publishable. */
export function manifestProblems(manifest) {
  const problems = [];
  const seen = new Set();
  for (const album of manifest.albums ?? []) {
    const where = album.id ?? "(no id)";
    if (seen.has(album.id)) problems.push(`${where}: duplicate id`);
    seen.add(album.id);
    if (!classifyLicence(album.licence?.url))
      problems.push(`${where}: licence ${album.licence?.url} is not CC BY, CC BY-SA or CC0`);
    if (!album.source_page?.startsWith("https://")) problems.push(`${where}: no source page`);
    if (!album.verification?.page_mentions_licence)
      problems.push(`${where}: licence not confirmed on the source page`);
    if (!album.artist || !album.title) problems.push(`${where}: missing artist or title`);
    if (!album.tracks?.length) problems.push(`${where}: no tracks`);
    for (const t of album.tracks ?? []) {
      if (!t.title || !t.artist || !t.url?.startsWith("https://") || !t.md5)
        problems.push(`${where}: track ${t.n} lacks title, artist, url or md5`);
    }
  }
  return problems;
}
