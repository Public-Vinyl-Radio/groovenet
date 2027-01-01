#!/usr/bin/env node
// Builds demo/manifest.json and demo/ATTRIBUTION.md from demo/sources.json (#1657).
// Needs the network: for each source item it reads the Internet Archive metadata AND the public
// details page, refuses anything whose licence is not CC BY / CC BY-SA / CC0, and records the
// per-track source URLs and MD5s so the seed can be fetched and checked reproducibly.
//
//   node demo/tools/build-manifest.mjs [--only <id>]
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  attributionLine,
  classifyLicence,
  manifestProblems,
  restrictedWording,
} from "../lib/licence.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sources = JSON.parse(readFileSync(join(root, "sources.json"), "utf8"));
const only = process.argv.includes("--only")
  ? process.argv[process.argv.indexOf("--only") + 1]
  : null;
const UA = "groovenet-demo-seed (manifest builder)";
const AUDIO = new Set([
  "VBR MP3",
  "MP3",
  "128Kbps MP3",
  "160Kbps MP3",
  "192Kbps MP3",
  "256Kbps MP3",
  "320Kbps MP3",
  "Ogg Vorbis",
  "Flac",
  "24bit Flac",
]);
const IMAGE = new Set(["JPEG", "PNG"]);

async function getText(url) {
  for (let i = 0; i < 4; i++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA } });
      if (res.ok) return await res.text();
    } catch {}
    await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
  }
  throw new Error(`could not fetch ${url}`);
}
const strip = (s) => String(Array.isArray(s) ? s.join(" ") : (s ?? "")).replace(/<[^>]+>/g, " ");
const seconds = (len) => {
  if (!len) return 0;
  if (String(len).includes(":"))
    return String(len)
      .split(":")
      .reduce((a, p) => a * 60 + Number(p), 0);
  return Math.round(Number(len));
};
// ID3 tags written as Windows-1251 but read as Latin-1 ("Íàóãîëüíèê"): decode them back.
const fixTag = (s) => {
  if (!/[À-ÿ]{3}/.test(s)) return s;
  const fixed = new TextDecoder("windows-1251").decode(Buffer.from(s, "latin1"));
  return /[Ѐ-ӿ]/.test(fixed) ? fixed : s;
};
const cleanTitle = (raw) => {
  const t = fixTag(String(raw))
    .replace(/_+/g, " ")
    .replace(/^\s*\d{1,2}\s*[-.)]\s*/, "")
    .replace(/^\s*\d{1,2}\s+(?=\D)/, "")
    .replace(/\s+/g, " ")
    .trim();
  return t || String(raw);
};
const dl = (id, name) =>
  `https://archive.org/download/${id}/${name.split("/").map(encodeURIComponent).join("/")}`;

function audioTracks(id, files, filter, derivatives) {
  const byStem = new Map();
  // Internet Archive adds derivative copies (_vbr, ogg, 64kb) of every original; a release is its originals.
  const originals = files.filter((f) => AUDIO.has(f.format) && f.source === "original");
  const pool = !derivatives && originals.length >= 3 ? originals : files;
  for (const f of pool) {
    if (!AUDIO.has(f.format) || /_spectrogram|\.zip$/i.test(f.name)) continue;
    if (filter && !filter(f.name)) continue;
    const stem = f.name.replace(/\.[^.]+$/, "");
    const cur = byStem.get(stem);
    const rank = (x) => (x.source === "original" ? 0 : 1) + (x.format === "VBR MP3" ? 0 : 0.1);
    if (!cur || rank(f) < rank(cur)) byStem.set(stem, f);
  }
  const list = [...byStem.entries()].map(([stem, f]) => ({ stem, f }));
  const num = (f) => Number.parseInt(String(f.track ?? "").split("/")[0], 10);
  list.sort(
    (a, b) =>
      (num(a.f) || 1e6) - (num(b.f) || 1e6) ||
      a.stem.localeCompare(b.stem, "en", { numeric: true }),
  );
  return list.map(({ stem, f }, i) => ({
    n: i + 1,
    title: cleanTitle((f.title && String(f.title).trim()) || stem),
    artist: (f.artist && fixTag(String(f.artist).trim())) || null,
    file: f.name,
    url: dl(id, f.name),
    md5: f.md5,
    size: Number(f.size),
    seconds: seconds(f.length),
  }));
}

function pickCover(id, files) {
  const imgs = files.filter(
    (f) => IMAGE.has(f.format) && f.source === "original" && !/spectrogram/i.test(f.name),
  );
  const best =
    imgs.find((f) => /cover|front|folder|art/i.test(f.name)) ??
    imgs.sort((a, b) => Number(b.size) - Number(a.size))[0];
  return best ? { file: best.name, url: dl(id, best.name), md5: best.md5 } : null;
}

const yearOf = (md) => {
  const y = String(md.date ?? "").slice(0, 4);
  return /^(19|20)\d\d$/.test(y) && y !== "0000" ? y : String(md.publicdate ?? "").slice(0, 4);
};

const albums = [];
const skipped = [];
async function fromItem(entry, spec = {}) {
  const itemId = spec.source ?? entry.id;
  const meta = JSON.parse(await getText(`https://archive.org/metadata/${itemId}`));
  const md = meta.metadata;
  const licenceField = md.licenseurl;
  const licence = classifyLicence(licenceField);
  const page = `https://archive.org/details/${itemId}`;
  const html = await getText(page);
  const pageMentions =
    !!licence && html.includes(licenceField.replace(/^https?:/, "").replace(/\/$/, ""));
  const wording = restrictedWording(
    [md.title, strip(md.description), strip(md.rights), strip(md.notes)].join(" "),
  );
  if (!licence || !pageMentions || wording) {
    skipped.push({
      id: entry.id,
      reason: !licence
        ? `licence ${licenceField}`
        : wording
          ? "restrictive wording"
          : "licence not on page",
    });
    return;
  }
  const filter = spec.pattern ? (n) => new RegExp(spec.pattern).test(n) : null;
  const tracks = audioTracks(itemId, meta.files, filter, !!spec.source)
    .slice(0, spec.maxTracks ?? 14)
    .map((t, i) => ({ ...t, n: i + 1 }));
  if (tracks.length < 3)
    return skipped.push({ id: entry.id, reason: `only ${tracks.length} tracks` });
  const rawArtist =
    (md.creator && String(Array.isArray(md.creator) ? md.creator[0] : md.creator).trim()) || "";
  const titleArtist = /^(.*?)\s+-\s+/.exec(md.title ?? "")?.[1]?.replace(/^\[[^\]]+\]\s*/, "");
  const artist =
    spec.artist ??
    (/^various/i.test(rawArtist) ? "Various" : rawArtist || titleArtist || "Various");
  const title =
    (spec.title ??
      String(md.title)
        .replace(/^\[[A-Za-z0-9]+\]\s*/, "")
        .replace(
          artist
            ? new RegExp(`^${artist.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+[-–]\\s+`, "i")
            : /$^/,
          "",
        )
        .replace(/\s*\[[^\]]*\]\s*$/, "")
        .trim()) ||
    md.title;
  for (const t of tracks) {
    // A tag we cannot read, or one that just repeats the album artist in another encoding, is the album artist.
    if (!t.artist || (spec.artist && /[À-ÿ]{2}/.test(t.artist)))
      t.artist = artist === "Various" ? "Various Artists" : artist;
  }
  albums.push({
    id: entry.id,
    source: "archive.org",
    source_page: page,
    title,
    artist,
    year: spec.year ?? yearOf(md),
    genres: entry.genres,
    styles: entry.styles,
    licence,
    verification: {
      licence_field: licenceField,
      page_mentions_licence: true,
      checked_at: new Date().toISOString().slice(0, 10),
    },
    cover: pickCover(itemId, meta.files),
    tracks,
  });
}

const jobs = [
  ...sources.internetArchive.map((e) => [e, e]),
  ...sources.musopen.map((m) => [{ id: m.id, genres: m.genres, styles: m.styles }, m]),
].filter(([e]) => !only || e.id === only);
for (let i = 0; i < jobs.length; i += 4)
  await Promise.all(
    jobs
      .slice(i, i + 4)
      .map(([e, s]) =>
        fromItem(e, s).catch((err) => skipped.push({ id: e.id, reason: String(err.message) })),
      ),
  );
albums.sort((a, b) => a.title.localeCompare(b.title));

const manifest = {
  generated_by: "demo/tools/build-manifest.mjs",
  generated_at: new Date().toISOString().slice(0, 10),
  albums,
};
const problems = manifestProblems(manifest);
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
if (!only) {
  writeFileSync(join(root, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  const lines = albums.map((a) => `- ${attributionLine(a)}`);
  writeFileSync(
    join(root, "ATTRIBUTION.md"),
    `# Demo library attribution\n\nGenerated by \`demo/tools/build-manifest.mjs\`; do not edit by hand.\nEvery recording is licensed CC BY, CC BY-SA or CC0 by its artist or label, or released to the public domain by Musopen. Track level detail (artist, title, source file URL) is in \`manifest.json\`.\n\n${lines.join("\n")}\n`,
  );
}
console.log(
  `${albums.length} albums, ${albums.reduce((n, a) => n + a.tracks.length, 0)} tracks, ${skipped.length} skipped`,
);
for (const s of skipped) console.log(`skipped ${s.id}: ${s.reason}`);
