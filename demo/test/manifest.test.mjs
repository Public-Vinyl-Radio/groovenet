import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { attributionLine, classifyLicence, manifestProblems } from "../lib/licence.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const sources = JSON.parse(readFileSync(join(root, "sources.json"), "utf8"));

test("the committed manifest passes every licence rule", () => {
  assert.deepEqual(manifestProblems(manifest), []);
});

test("it is 30 to 50 albums, each confirmed against its source page", () => {
  assert.ok(
    manifest.albums.length >= 30 && manifest.albums.length <= 50,
    String(manifest.albums.length),
  );
  for (const a of manifest.albums) {
    assert.ok(classifyLicence(a.licence.url), a.id);
    assert.equal(a.verification.page_mentions_licence, true, a.id);
    assert.match(a.source_page, /^https:\/\/archive\.org\/details\//, a.id);
  }
});

test("no excluded source: no Great 78 Project, no commercial-looking vinyl rips", () => {
  const text = JSON.stringify(manifest).toLowerCase();
  for (const banned of ["great78", "78rpm", "vinyl rip", "by-nc", "by-nd"])
    assert.ok(!text.includes(banned), banned);
  for (const a of manifest.albums)
    assert.ok(!/^https:\/\/archive\.org\/download\/(great78|78)/i.test(a.tracks[0].url), a.id);
});

test("every source in sources.json made it in, and nothing else did", () => {
  const wanted = [
    ...sources.internetArchive.map((s) => s.id),
    ...sources.musopen.map((s) => s.id),
  ].sort();
  assert.deepEqual(manifest.albums.map((a) => a.id).sort(), wanted);
});

test("the library spans genres and every album has genres, styles and at least five tracks", () => {
  const genres = new Set(manifest.albums.flatMap((a) => a.genres));
  for (const g of ["Electronic", "Rock", "Classical", "Jazz", "Folk, World, & Country", "Blues"])
    assert.ok(genres.has(g), g);
  for (const a of manifest.albums) {
    assert.ok(a.genres.length && a.styles.length, a.id);
    assert.ok(a.tracks.length >= 5, a.id);
    assert.deepEqual(
      a.tracks.map((t) => t.n),
      a.tracks.map((_, i) => i + 1),
      a.id,
    );
  }
});

test("ATTRIBUTION.md lists every album", () => {
  const text = readFileSync(join(root, "ATTRIBUTION.md"), "utf8");
  for (const a of manifest.albums) assert.ok(text.includes(attributionLine(a)), a.id);
});
