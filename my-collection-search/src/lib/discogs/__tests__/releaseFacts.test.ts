import { describe, expect, it } from "vitest";
import abraxas from "./fixtures/release_abraxas.json";
import brazilia from "./fixtures/release_brazilia.json";
import empty from "./fixtures/release_empty.json";
import {
  fallbackSegmentText,
  groupCompanies,
  notesPlainText,
  parseCompanies,
  parseCredits,
  parseNotes,
  parseReleaseFacts,
  releaseFactsHash,
  resolveOriginalYear,
  resolvePressing,
  segmentText,
  stripDisambiguation,
  type ParsedCompany,
} from "../releaseFacts";
import {
  baseRole,
  classifyRole,
  hasDiscogsMarkup,
  hasReissueFormat,
  reissueFormatDescriptions,
  roleDetail,
  splitRoles,
} from "../credits";

// Recorded payloads (trimmed): Santana "Abraxas" (release and track credits,
// name variations, companies, notes with [l]/[r]/[a] markup), Tom Scott
// "Brazilia" ([url=…] links to Discogs pages, unresolvable [a]/[l] ids), and a
// release with neither notes nor credits.

describe("credit helpers", () => {
  it("splits roles on commas outside brackets", () => {
    expect(splitRoles("Bass, Guitar [Acoustic, 12-String]")).toEqual([
      "Bass",
      "Guitar [Acoustic, 12-String]",
    ]);
    expect(splitRoles(undefined)).toEqual([]);
  });

  it("normalises spelling and strips detail", () => {
    expect(baseRole("Written-By")).toBe("Written By");
    expect(baseRole("Co-producer")).toBe(baseRole("Co Producer"));
    expect(baseRole("Vocals [Backing]")).toBe("Vocals");
    expect(baseRole("[Only]")).toBe("(none)");
  });

  it("keeps the bracketed detail, joined", () => {
    expect(roleDetail("Guitar [Acoustic] [12-String]")).toBe("Acoustic; 12-String");
    expect(roleDetail("Bass")).toBeNull();
  });

  it("classifies roles with qualifiers", () => {
    expect(classifyRole("Congas")).toBe("instrument");
    expect(classifyRole("Vocals [Backing]")).toBe("vocal");
    expect(classifyRole("Vocal Arranged By")).toBe("production");
    expect(classifyRole("Drum Programming")).toBe("production");
    expect(classifyRole("Photography By [Cover]")).toBe("other");
    expect(classifyRole("")).toBe("other");
  });

  it("finds the reissue words in format descriptions, once each", () => {
    const release = {
      formats: [
        { descriptions: ["LP", "Reissue", "Remastered"] },
        { descriptions: ["Reissue"] },
        { name: "no descriptions" },
      ],
    };
    expect(reissueFormatDescriptions(release)).toEqual(["Reissue", "Remastered"]);
    expect(hasReissueFormat(release)).toBe(true);
    expect(hasReissueFormat(abraxas)).toBe(false);
    expect(reissueFormatDescriptions({ formats: "odd" })).toEqual([]);
    expect(reissueFormatDescriptions(null)).toEqual([]);
  });

  it("detects Discogs markup", () => {
    expect(hasDiscogsMarkup("see [r123]")).toBe(true);
    expect(hasDiscogsMarkup("[sic] as written")).toBe(false);
  });
});

describe("parseCredits", () => {
  const credits = parseCredits(abraxas);

  it("keeps release credits first, one row per role, with the credited name", () => {
    const santana = credits.filter((c) => c.name === "Santana" && c.track_position === null);
    expect(santana.map((c) => c.role)).toEqual(["Arranged By"]);
    expect(santana[0].tracks).toBe("A1 to A4, B2, B4");
    expect(
      credits.find((c) => c.name === "David Brown" && c.role === "Engineer")?.tracks,
    ).toBeNull();
    const brown = credits.find((c) => c.discogs_artist_id === 253469);
    expect(brown).toMatchObject({
      name: "David Brown",
      credited_as: "Dave Brown",
      role_class: "instrument",
    });
    expect(credits.map((c) => c.ordinal)).toEqual(credits.map((_, i) => i));
  });

  it("reads track-level credits with their position", () => {
    const track = credits.find((c) => c.track_position === "A1" && c.role === "Written By");
    expect(track).toMatchObject({
      name: "Michael Carabello",
      tracks: null,
      role_class: "production",
    });
  });

  it("keeps detail and class for qualified roles", () => {
    const art = credits.find((c) => c.role_raw === "Artwork [Cover Art]");
    expect(art).toMatchObject({ role: "Artwork", role_detail: "Cover Art", role_class: "other" });
  });

  it("handles credits without roles, ids or names, sub-tracks and duplicates", () => {
    const parsed = parseCredits({
      extraartists: [
        { name: "No Role (2)", id: 7 },
        { name: "", role: "Bass" },
        "junk",
        { name: "Twice", role: "Bass", id: 0 },
        { name: "Twice", role: "Bass", id: 0 },
      ],
      tracklist: [
        {
          type_: "index",
          title: "Medley",
          position: "B1",
          sub_tracks: [{ title: "x", extraartists: [{ name: "Sub", role: "Organ" }] }],
        },
        null,
      ],
    });
    expect(parsed.map((c) => [c.name, c.role, c.discogs_artist_id, c.track_position])).toEqual([
      ["No Role", "Credited", 7, null],
      ["Twice", "Bass", null, null],
      ["Sub", "Organ", null, "B1"],
    ]);
  });

  it("returns nothing for a release without credits", () => {
    expect(parseCredits(empty)).toEqual([]);
    expect(parseCredits(null)).toEqual([]);
  });
});

describe("parseCompanies and groupCompanies", () => {
  it("parses every company, skipping unnamed ones", () => {
    const companies = parseCompanies({
      companies: [
        { name: "Studio (2)", entity_type_name: "Recorded At", id: 5, catno: "" },
        { name: "", entity_type_name: "Pressed By" },
        { name: "No type" },
      ],
    });
    expect(companies).toEqual([
      { ordinal: 0, entity_type: "Recorded At", name: "Studio", discogs_id: 5, catno: null },
    ]);
  });

  it("puts studios first in making order, drops legal notices, keeps the rest", () => {
    const c = (entity_type: string, name: string): ParsedCompany => ({
      ordinal: 0,
      entity_type,
      name,
      discogs_id: null,
      catno: null,
    });
    const groups = groupCompanies([
      c("Copyright (c)", "Label Inc."),
      c("Phonographic Copyright (p)", "Label Inc."),
      c("Published By", "Publisher"),
      c("Distributed By", "Distributor"),
      c("Pressed By", "Plant"),
      c("Recorded At", "Studio A"),
      c("Recorded At", "Studio A"),
      c("Recorded At", "Studio B"),
      c("Mastered At", "Lab"),
    ]);
    expect(groups.map((g) => [g.type, g.group, g.companies.map((x) => x.name)])).toEqual([
      ["Recorded At", "studio", ["Studio A", "Studio B"]],
      ["Mastered At", "studio", ["Lab"]],
      ["Pressed By", "studio", ["Plant"]],
      ["Distributed By", "business", ["Distributor"]],
    ]);
  });

  it("groups the recorded Abraxas companies", () => {
    const types = groupCompanies(parseCompanies(abraxas)).map((g) => g.type);
    expect(types[0]).toBe("Recorded At");
    expect(types).not.toContain("Published By");
  });
});

describe("parseNotes (markup cleaning)", () => {
  it("names ids from the release itself and keeps the rest of the text as written", () => {
    const segments = parseNotes(abraxas.notes, abraxas);
    const text = notesPlainText(segments) ?? "";
    expect(text.startsWith("Columbia Records Pressing Plant, Santa Maria pressing")).toBe(true);
    expect(text).toContain("Similar to release 18302275, but");
    expect(text).toContain("of the Mati Klarwein cover art");
    expect(text).not.toMatch(/\[[alrm]\d+\]/);
    expect(segments.find((s) => s.kind === "release")).toEqual({
      kind: "release",
      discogs_id: 18302275,
      text: null,
    });
  });

  it("turns [url=…] Discogs links into references and leaves unknown ids for the reader", () => {
    const segments = parseNotes(brazilia.notes, brazilia);
    expect(segments).toContainEqual({
      kind: "artist",
      discogs_id: 46163,
      text: "Paulhino da Costa",
    });
    expect(segments).toContainEqual({ kind: "label", discogs_id: 33121, text: "Pablo" });
    const unknown = segments.find((s) => s.kind === "artist" && s.discogs_id === 14068);
    expect(unknown).toEqual({ kind: "artist", discogs_id: 14068, text: null });
    expect(segmentText(unknown!)).toBe("artist 14068");
    expect(notesPlainText(segments)).toContain("Paulhino da Costa - Pablo Recording Artist");
  });

  it("handles named, formatting and odd markup", () => {
    const release = { artists: [{ name: "The Beach Boys", id: 70829 }] };
    const segments = parseNotes(
      "[b]Bold[/b] by [a=The Beach Boys] on [l=Capitol]. See [r=123], [m=45], [m=x] and [sic].\r\n" +
        "[url=javascript:alert(1)]bad[/url] [url=https://example.com/a]ok[/url] [url=https://x.org][/url]",
      release,
    );
    expect(segments).toEqual([
      { kind: "text", text: "Bold by " },
      { kind: "artist", discogs_id: 70829, text: "The Beach Boys" },
      { kind: "text", text: " on " },
      { kind: "label", discogs_id: null, text: "Capitol" },
      { kind: "text", text: ". See " },
      { kind: "release", discogs_id: 123, text: null },
      { kind: "text", text: ", " },
      { kind: "master", discogs_id: 45, text: null },
      { kind: "text", text: ", x and [sic].\nbad " },
      { kind: "url", text: "ok", url: "https://example.com/a" },
      { kind: "text", text: " " },
      { kind: "url", text: "https://x.org/", url: "https://x.org/" },
    ]);
  });

  it("survives odd release shapes and unknown or bad references", () => {
    const release = {
      artists: ["junk", { name: "No Id" }, { id: 5, name: "" }],
      tracklist: [null, { artists: [{ id: 6, name: "Track Artist (2)" }] }],
      labels: ["junk", { id: 7, name: "Label (3)" }],
    };
    const segments = parseNotes(
      "[a6] [l7] [a0] [l0] [a=Unknown Person] [url=not a url]plain[/url] " +
        "[url=https://www.discogs.com/release/5][/url]",
      release,
    );
    expect(segments.filter((s) => s.kind !== "text")).toEqual([
      { kind: "artist", discogs_id: 6, text: "Track Artist" },
      { kind: "label", discogs_id: 7, text: "Label" },
      { kind: "artist", discogs_id: null, text: null },
      { kind: "label", discogs_id: null, text: null },
      { kind: "artist", discogs_id: null, text: "Unknown Person" },
      { kind: "release", discogs_id: 5, text: null },
    ]);
    expect(notesPlainText(segments)).toContain("plain");
    expect(parseNotes("[r1]", null)).toEqual([{ kind: "release", discogs_id: 1, text: null }]);
    expect(parseCompanies(null)).toEqual([]);
    expect(
      parseCompanies({
        companies: ["junk", { name: "P", entity_type_name: "Pressed By", catno: 12 }],
      }),
    ).toEqual([
      { ordinal: 0, entity_type: "Pressed By", name: "P", discogs_id: null, catno: "12" },
    ]);
    expect(roleDetail(undefined)).toBeNull();
  });

  it("is empty for missing or blank notes", () => {
    expect(parseNotes(undefined)).toEqual([]);
    expect(parseNotes("   ")).toEqual([]);
    expect(notesPlainText([])).toBeNull();
    expect(fallbackSegmentText("label", null)).toBe("label");
  });

  it("strips the numeric disambiguation from names", () => {
    expect(stripDisambiguation("David Brown (5)")).toBe("David Brown");
    expect(stripDisambiguation("Studio (Live)")).toBe("Studio (Live)");
  });
});

describe("parseReleaseFacts", () => {
  it("collects everything from a full release", () => {
    const facts = parseReleaseFacts(abraxas);
    expect(facts.master_id).toBe(31598);
    expect(facts.release_year).toBe(1970);
    expect(facts.reissue_format).toEqual([]);
    expect(facts.credits.length).toBeGreaterThan(10);
    expect(facts.companies.length).toBeGreaterThan(3);
    expect(facts.notes_text).toContain("Matte gatefold sleeve.");
  });

  it("is empty but valid for a release with no notes or credits, and for junk", () => {
    expect(parseReleaseFacts(empty)).toMatchObject({
      credits: [],
      companies: [],
      notes_text: null,
      notes_segments: [],
    });
    expect(parseReleaseFacts("not a release")).toMatchObject({
      master_id: null,
      release_year: null,
    });
  });

  it("hashes the parse, so the same release hashes the same", () => {
    expect(releaseFactsHash(parseReleaseFacts(abraxas))).toBe(
      releaseFactsHash(parseReleaseFacts(abraxas)),
    );
    expect(releaseFactsHash(parseReleaseFacts(abraxas))).not.toBe(
      releaseFactsHash(parseReleaseFacts(brazilia)),
    );
  });
});

describe("resolvePressing (the reissue rule)", () => {
  const base = {
    release_year: 1998,
    master_id: 5,
    master_year: null,
    reissue_format: [] as string[],
  };

  it("calls an earlier master year a reissue, whatever the format says", () => {
    expect(resolvePressing({ ...base, master_year: 1974 })).toEqual({
      release_year: 1998,
      original_year: 1974,
      is_reissue: true,
      signal: "master_year",
    });
  });

  it("lets the years win over a format that says repress in the same year", () => {
    expect(resolvePressing({ ...base, master_year: 1998, reissue_format: ["Repress"] })).toEqual({
      release_year: 1998,
      original_year: null,
      is_reissue: false,
      signal: "master_year",
    });
  });

  it("falls back to the format without usable years", () => {
    expect(resolvePressing({ ...base, reissue_format: ["Reissue"] })).toMatchObject({
      is_reissue: true,
      signal: "format",
      original_year: null,
    });
    // A master year after the release is bad data: ignored.
    expect(
      resolvePressing({ ...base, master_year: 2005, reissue_format: ["Reissue"] }),
    ).toMatchObject({
      is_reissue: true,
      signal: "format",
    });
    expect(
      resolvePressing({
        ...base,
        release_year: null,
        master_year: 1974,
        reissue_format: ["Reissue"],
      }),
    ).toMatchObject({ is_reissue: true, original_year: 1974 });
  });

  it("is unknown until the master year is fetched, and not a reissue without a master", () => {
    expect(resolvePressing(base)).toMatchObject({ is_reissue: null, signal: null });
    expect(resolvePressing({ ...base, master_id: null })).toMatchObject({ is_reissue: false });
    expect(resolvePressing({ ...base, release_year: 0, master_year: 1974 })).toEqual({
      release_year: null,
      original_year: 1974,
      is_reissue: false,
      signal: null,
    });
  });
});

describe("resolveOriginalYear (#1338)", () => {
  const year = (pressing_year: number | null, master_year: number | null, master_id = 9) =>
    resolveOriginalYear({ pressing_year, master_id, master_year });

  it("is the master year for a reissue and the pressing's own year for an original", () => {
    expect(year(2024, 1959)).toBe(1959); // Time Out
    expect(year(1974, 1974)).toBe(1974);
  });

  it("falls back (null) when the master year is after the pressing: bad data", () => {
    expect(year(1990, 1995)).toBeNull();
  });

  it("takes the master year when the pressing year is unknown", () => {
    // Tico-Tico: albums.year "0", master 1944.
    expect(year(null, 1944)).toBe(1944);
  });

  it("is null without a usable master year", () => {
    expect(year(1998, null)).toBeNull();
    expect(year(1998, 0)).toBeNull();
    expect(year(null, null)).toBeNull();
    expect(year(1998, null, 0)).toBeNull();
  });
});
