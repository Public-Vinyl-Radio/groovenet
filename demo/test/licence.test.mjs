import assert from "node:assert/strict";
import { test } from "node:test";
import {
  albumNotes,
  attributionLine,
  classifyLicence,
  manifestProblems,
  restrictedWording,
} from "../lib/licence.mjs";

test("accepts CC BY, CC BY-SA and CC0 in every URL spelling the Internet Archive uses", () => {
  assert.deepEqual(classifyLicence("http://creativecommons.org/licenses/by/3.0/"), {
    name: "CC BY 3.0",
    url: "https://creativecommons.org/licenses/by/3.0/",
  });
  assert.equal(classifyLicence("https://creativecommons.org/licenses/by/4.0").name, "CC BY 4.0");
  assert.equal(
    classifyLicence("http://creativecommons.org/licenses/by-sa/2.5/").name,
    "CC BY-SA 2.5",
  );
  assert.equal(
    classifyLicence("https://creativecommons.org/publicdomain/zero/1.0/").name,
    "CC0 1.0",
  );
});

test("refuses NonCommercial, NoDerivatives, the public-domain mark, look-alikes and nothing", () => {
  for (const url of [
    "http://creativecommons.org/licenses/by-nc/3.0/",
    "https://creativecommons.org/licenses/by-nd/4.0/",
    "https://creativecommons.org/licenses/by-nc-sa/4.0/",
    "https://creativecommons.org/licenses/by-nc-nd/4.0/",
    "http://creativecommons.org/publicdomain/mark/1.0/",
    "https://evil.example/creativecommons.org/licenses/by/4.0/",
    "https://creativecommons.org/licenses/by/4.0/legalcode#x",
    "",
    undefined,
    null,
  ])
    assert.equal(classifyLicence(url), null, String(url));
});

test("spots restrictive wording", () => {
  for (const text of [
    "Non-commercial use only",
    "noncommercial",
    "No Derivs",
    "by-nc-sa",
    "All Rights Reserved",
  ])
    assert.ok(restrictedWording(text), text);
  assert.ok(!restrictedWording("Released under CC BY 4.0, free to share and remix"));
  assert.ok(!restrictedWording(undefined));
});

const album = {
  id: "a",
  title: "Alpha",
  artist: "Aquatone",
  licence: { name: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/" },
  source_page: "https://archive.org/details/a",
  verification: { page_mentions_licence: true },
  tracks: [
    {
      n: 1,
      title: "One",
      artist: "Aquatone",
      url: "https://archive.org/download/a/1.mp3",
      md5: "x",
    },
  ],
};

test("attribution names artist, licence, source and the change", () => {
  const line = attributionLine(album);
  for (const part of [
    "Alpha",
    "Aquatone",
    "CC BY 4.0",
    "https://creativecommons.org/licenses/by/4.0/",
    "https://archive.org/details/a",
    "Transcoded to AAC",
  ])
    assert.ok(line.includes(part), part);
  assert.ok(albumNotes(album).startsWith("Demo data"));
  assert.ok(attributionLine({ ...album, artist: "Various" }).includes("various artists"));
});

test("a manifest is publishable only with a licence, a source page and per-track URLs", () => {
  assert.deepEqual(manifestProblems({ albums: [album] }), []);
  const bad = manifestProblems({
    albums: [
      album,
      album,
      { ...album, id: "b", licence: { url: "https://creativecommons.org/licenses/by-nc/4.0/" } },
      { ...album, id: "c", source_page: "" },
      { ...album, id: "d", verification: {} },
      { ...album, id: "e", artist: "" },
      { ...album, id: "f", tracks: [] },
      { ...album, id: "g", tracks: [{ n: 1, title: "x", artist: "y", url: "http://x", md5: "" }] },
    ],
  });
  for (const id of [
    "a: duplicate",
    "b: licence",
    "c: no source",
    "d: licence not confirmed",
    "e: missing",
    "f: no tracks",
    "g: track 1",
  ])
    assert.ok(
      bad.some((p) => p.startsWith(id)),
      id,
    );
  assert.deepEqual(manifestProblems({}), []);
});
