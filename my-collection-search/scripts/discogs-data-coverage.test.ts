import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  baseRole,
  buildReport,
  chooseArtistSample,
  classifyArtistUrls,
  classifyRole,
  collectArtistIds,
  defaultExportsDir,
  createDiscogsClient,
  hasDiscogsMarkup,
  hasReissueFormat,
  loadReleases,
  median,
  parseArgs,
  releaseLayout,
  run,
  splitRoles,
  strideSample,
  summarizeArtists,
  summarizeGaps,
  summarizeReissues,
  summarizeReleases,
} from "./discogs-data-coverage.mjs";

const FIXTURES = path.join(__dirname, "__fixtures__", "discogs-coverage");
const readFixture = (name: string) =>
  JSON.parse(fs.readFileSync(path.join(FIXTURES, name), "utf-8"));
const release = (n: number) => readFixture(`tester_release_${n}.json`);

const mockClient = () => ({
  requests: 0,
  async getJson(p: string) {
    this.requests += 1;
    const m = /^\/(artists|masters)\/(\d+)$/.exec(p);
    if (!m) throw new Error(`unexpected ${p}`);
    const file = path.join(FIXTURES, "api", `${m[1].slice(0, -1)}_${m[2]}.json`);
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf-8")) : null;
  },
});

describe("role helpers", () => {
  it("classifies roles", () => {
    expect(classifyRole("Producer")).toBe("production");
    expect(classifyRole("Written-By")).toBe("production");
    expect(classifyRole("Mastered By")).toBe("production");
    expect(classifyRole("Drum Programming")).toBe("production");
    expect(classifyRole("Vocals [Backing]")).toBe("vocal");
    expect(classifyRole("Featuring")).toBe("other");
    expect(classifyRole("Vocal Arranged By")).toBe("production");
    expect(classifyRole("Saxophone [Tenor]")).toBe("instrument");
    expect(classifyRole("Bass")).toBe("instrument");
    expect(classifyRole("Liner Notes")).toBe("other");
    expect(classifyRole("")).toBe("other");
    expect(classifyRole(undefined)).toBe("other");
  });

  it("splits on commas outside brackets", () => {
    expect(splitRoles("Saxophone [Tenor, Alto], Flute")).toEqual([
      "Saxophone [Tenor, Alto]",
      "Flute",
    ]);
    expect(splitRoles(undefined)).toEqual([]);
    expect(splitRoles("Bass]")).toEqual(["Bass]"]);
  });

  it("normalises spelling variants", () => {
    expect(baseRole("Written-By")).toBe("Written By");
    expect(baseRole("written by")).toBe("Written By");
    expect(baseRole("Vocals [Backing]")).toBe("Vocals");
    expect(baseRole("[x]")).toBe("(none)");
    expect(baseRole(null)).toBe("(none)");
  });
});

describe("helpers", () => {
  it("detects Discogs markup", () => {
    expect(hasDiscogsMarkup("see [a=Name]")).toBe(true);
    expect(hasDiscogsMarkup("see [a123]")).toBe(true);
    expect(hasDiscogsMarkup("[b]bold[/b]")).toBe(true);
    expect(hasDiscogsMarkup("plain [note] text")).toBe(false);
    expect(hasDiscogsMarkup(undefined)).toBe(false);
  });

  it("computes medians and strides", () => {
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(3);
    expect(strideSample([1, 2, 3, 4], 0)).toEqual([]);
    expect(strideSample([1, 2], 5)).toEqual([1, 2]);
    expect(strideSample([1, 2, 3, 4, 5, 6], 3)).toEqual([1, 3, 5]);
  });

  it("flags reissue formats", () => {
    expect(hasReissueFormat(release(1001))).toBe(true);
    expect(hasReissueFormat(release(1004))).toBe(false);
    expect(hasReissueFormat({ formats: [{ descriptions: ["Remastered"] }] })).toBe(true);
    expect(hasReissueFormat({})).toBe(false);
  });
});

describe("summarizeReleases", () => {
  const all = [1001, 1002, 1003, 1004, 1005].map(release);
  const s = summarizeReleases(all);

  it("counts notes, with markup", () => {
    expect(s.total).toBe(5);
    expect(s.notes.count).toBe(2);
    expect(s.notes.withMarkup).toBe(1);
    expect(s.notes.medianLength).toBeGreaterThan(0);
  });

  it("counts credits at release and track level, including sub-tracks", () => {
    expect(s.credits.releaseLevel).toBe(1);
    expect(s.credits.trackLevel).toBe(2);
    expect(s.credits.any).toBe(2);
    const roles = Object.fromEntries(s.credits.topRoles.map((r) => [r.role, r]));
    expect(roles["Written By"].credits).toBe(2);
    expect(roles["Written By"].releases).toBe(2);
    expect(roles["Saxophone"].class).toBe("instrument");
    expect(roles["Vocals"].class).toBe("vocal");
    expect(roles["Producer"].class).toBe("production");
    expect(s.credits.releasesByClass.production).toBe(2);
    expect(s.credits.creditsByClass.instrument).toBe(4);
  });

  it("counts companies, identifiers, videos, masters", () => {
    expect(s.companies.any).toBe(1);
    expect(s.companies.byType.map((t) => t.type).sort()).toEqual(["Pressed By", "Recorded At"]);
    expect(s.identifiers.any).toBe(1);
    expect(s.videos).toEqual({ any: 1, total: 2 });
    expect(s.images.any).toBe(1);
    expect(s.masters).toEqual({ withMasterId: 2, formatReissues: 1 });
  });

  it("is all zeros for an empty release", () => {
    const e = summarizeReleases([release(1002)]);
    expect(e.notes.count).toBe(0);
    expect(e.notes.maxLength).toBe(0);
    expect(e.credits.any).toBe(0);
    expect(e.credits.topRoles).toEqual([]);
    expect(e.companies.any).toBe(0);
  });

  it("copes with a release missing every list", () => {
    expect(summarizeReleases([{}]).credits.any).toBe(0);
    const odd = summarizeReleases([{ companies: [{}], identifiers: [{}], extraartists: [{}] }]);
    expect(odd.credits.any).toBe(1);
    expect(odd.credits.topRoles).toEqual([]);
    expect(odd.companies.byType[0].type).toBe("(unnamed)");
    expect(odd.identifiers.byType[0].type).toBe("(untyped)");
  });
});

describe("artists", () => {
  it("classifies urls", () => {
    const withUrls = classifyArtistUrls(readFixture("api/artist_11.json").urls);
    expect(withUrls).toEqual({
      any: true,
      wikipedia: true,
      wikidata: false,
      musicbrainz: true,
      bandcamp: true,
      officialSite: true,
    });
    const none = classifyArtistUrls(readFixture("api/artist_12.json").urls);
    expect(none.any).toBe(false);
    expect(none.officialSite).toBe(false);
    expect(classifyArtistUrls(undefined).any).toBe(false);
    expect(classifyArtistUrls(["not a url", "https://facebook.com/x"]).officialSite).toBe(false);
    expect(classifyArtistUrls(["https://www.wikidata.org/wiki/Q1"]).wikidata).toBe(true);
  });

  it("collects ids, album artists first, skipping Various", () => {
    const pool = collectArtistIds([1001, 1002, 1004, 1005].map(release));
    expect(pool.main).toEqual([11, 12]);
    expect(pool.credited).toEqual([21, 22, 23, 24, 25, 26, 27, 28]);
    expect(chooseArtistSample(pool, 1)).toEqual([11]);
    expect(chooseArtistSample(pool, 3)).toEqual([11, 12, 21]);
  });

  it("summarizes a sample with and without urls", () => {
    const a = summarizeArtists(
      [readFixture("api/artist_11.json"), readFixture("api/artist_12.json"), null],
      {
        poolSize: 9,
      },
    );
    expect(a.sampled).toBe(2);
    expect(a.notFound).toBe(1);
    expect(a.profile).toMatchObject({ count: 1, withMarkup: 1 });
    expect(a.images.any).toBe(1);
    expect(a.links).toMatchObject({ any: 1, wikipedia: 1, bandcamp: 1, officialSite: 1 });
    expect(a.linksById.get(11)).toBe(true);
    expect(a.linksById.get(12)).toBe(false);
    expect(summarizeArtists([{ id: 1 }]).profile.maxLength).toBe(0);
  });
});

describe("summarizeReissues", () => {
  it("compares master year to release year", () => {
    const rs = [1001, 1004, 1002].map(release);
    const years = new Map([
      [5001, 1975],
      [5002, 2001],
    ]);
    expect(summarizeReissues(rs, years, { requested: 2, poolSize: 2 })).toMatchObject({
      mastersSampled: 2,
      releasesSampled: 2,
      reissues: 1,
      originals: 1,
      unknownYear: 0,
    });
    expect(summarizeReissues(rs, new Map([[5001, 0]])).unknownYear).toBe(1);
    expect(summarizeReissues(rs, new Map()).releasesSampled).toBe(0);
  });
});

describe("summarizeGaps", () => {
  const rs = [1001, 1002, 1003, 1004, 1005].map(release);

  it("breaks the notes-and-credits gap down by genre and decade", () => {
    const g = summarizeGaps(rs);
    expect(g.noNotesNoCredits).toBe(2);
    const genre = Object.fromEntries(g.byGenre.map((r) => [r.key, r]));
    expect(genre["(no genre)"].noNotesNoCredits).toBe(1);
    expect(genre["Funk / Soul"]).toMatchObject({ releases: 2, noNotesNoCredits: 1 });
    expect(g.byDecade.map((r) => r.key)).toEqual(["1970s", "1980s", "1990s", "2000s", "unknown"]);
    expect(g.assessed).toBe(0);
  });

  it("adds the artist-link gap where every album artist was sampled", () => {
    const links = new Map([
      [11, true],
      [12, false],
    ]);
    const g = summarizeGaps(rs, links);
    expect(g.assessed).toBe(4);
    expect(g.noneOfThree).toBe(1);
  });
});

describe("layout and loading", () => {
  it("names files for the current user and for friends", () => {
    const own = releaseLayout("me", { DISCOGS_USERNAME: "me" });
    expect(own.manifest).toBe("manifest.json");
    expect(own.releaseFiles("1")).toEqual(["release_1.json"]);
    const friend = releaseLayout("you", { DISCOGS_USERNAME: "me" });
    expect(friend.manifest).toBe("manifest_you.json");
    expect(friend.releaseFiles("1")).toEqual(["you_release_1.json", "release_1.json"]);
  });

  it("loads from a manifest and counts missing files", () => {
    const load = loadReleases(FIXTURES, "tester", {});
    expect(load.releases).toHaveLength(5);
    expect(load.missing).toBe(1);
    expect(load.manifestIds).toBe(6);
    expect(load.source).toBe("manifest");
  });

  it("resolves the current user's unprefixed layout, as the app does", () => {
    const dir = path.join(__dirname, "__fixtures__", "discogs-coverage-own");
    const load = loadReleases(dir, "owner", { DISCOGS_USERNAME: "owner" });
    expect(load.source).toBe("manifest");
    expect(load.manifestIds).toBe(3);
    expect(load.missing).toBe(1);
    expect(load.releases.map((r: { title: string }) => r.title)).toEqual(["Own One", "Own Two"]);
    // Without DISCOGS_USERNAME the same name is a friend: manifest_owner.json is absent.
    expect(() => loadReleases(dir, "owner", {})).not.toThrow();
    expect(loadReleases(dir, "owner", {}).releases[0].title).toBe("WRONG");
  });

  it("falls back to the files when there is no manifest, and reads unreadable ones", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "coverage-"));
    try {
      fs.writeFileSync(path.join(dir, "bob_release_1.json"), JSON.stringify({ id: 1 }));
      fs.writeFileSync(path.join(dir, "bob_release_2.json"), "{nope");
      fs.writeFileSync(path.join(dir, "release_7.json"), JSON.stringify({ id: 7 }));
      const friend = loadReleases(dir, "bob", {});
      expect(friend).toMatchObject({ source: "directory", unreadable: 1 });
      expect(friend.releases).toHaveLength(1);
      const own = loadReleases(dir, "me", { DISCOGS_USERNAME: "me" });
      expect(own.releases).toEqual([{ id: 7 }]);
      expect(() => loadReleases(dir, "nobody", {})).toThrow(/No manifest or release files/);
      expect(() => loadReleases(path.join(dir, "gone"), "nobody", {})).toThrow(/No manifest/);
      fs.writeFileSync(path.join(dir, "manifest_bad.json"), "{nope");
      expect(() => loadReleases(dir, "bad", {})).toThrow(/not valid JSON/);
      fs.writeFileSync(path.join(dir, "manifest_odd.json"), JSON.stringify({ releaseIds: "x" }));
      expect(loadReleases(dir, "odd", {}).manifestIds).toBe(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("createDiscogsClient", () => {
  const response = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: new Headers(headers),
    json: async () => body,
  });

  it("sends a generic user agent and the token, paced by the delay", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { id: 1 }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client = createDiscogsClient({ token: "tok", delayMs: 1_000_000, fetchImpl, sleep });
    await client.getJson("/artists/1");
    await client.getJson("/artists/2");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://api.discogs.com/artists/1");
    expect(init.headers["User-Agent"]).toBe("GroovenetDataCoverage/1.0");
    expect(init.headers.Authorization).toBe("Discogs token=tok");
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(client.requests).toBe(2);
  });

  it("omits the token header when there is none, and maps 404 to null", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(404));
    const client = createDiscogsClient({ delayMs: 0, fetchImpl, sleep: async () => {} });
    expect(await client.getJson("/artists/9")).toBeNull();
    expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it("retries a 429 after Retry-After or a default, then gives up on errors", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(429, {}, { "retry-after": "3" }))
      .mockResolvedValueOnce(response(429))
      .mockResolvedValueOnce(response(200, { ok: true }));
    const sleep = vi.fn().mockResolvedValue(undefined);
    const client = createDiscogsClient({ delayMs: 0, fetchImpl, sleep });
    expect(await client.getJson("/x")).toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(3000);
    expect(sleep).toHaveBeenCalledWith(10_000);
    const failing = createDiscogsClient({
      delayMs: 0,
      fetchImpl: vi.fn().mockResolvedValue(response(500)),
      sleep: async () => {},
    });
    await expect(failing.getJson("/x")).rejects.toThrow("HTTP 500");
  });
});

describe("defaultExportsDir", () => {
  it("prefers ./discogs_exports, then the container path", () => {
    expect(defaultExportsDir((p: unknown) => p === "discogs_exports")).toBe("discogs_exports");
    expect(defaultExportsDir((p: unknown) => p === "/app/discogs_exports")).toBe(
      "/app/discogs_exports",
    );
    expect(defaultExportsDir(() => false)).toBe("discogs_exports");
  });
});

describe("parseArgs", () => {
  it("parses options", () => {
    expect(
      parseArgs([
        "--username",
        "tester",
        "--sample-artists",
        "5",
        "--sample-masters",
        "2",
        "--exports-dir",
        "/x",
        "--delay-ms",
        "10",
        "--json",
      ]),
    ).toEqual({
      username: "tester",
      sampleArtists: 5,
      sampleMasters: 2,
      exportsDir: "/x",
      delayMs: 10,
      json: true,
    });
    expect(parseArgs(["--friend-id", "3"]).friendId).toBe(3);
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["-h"]).help).toBe(true);
  });

  it("rejects bad input", () => {
    expect(() => parseArgs([])).toThrow(/--username/);
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown option/);
    expect(() => parseArgs(["--username"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--username", "--json"])).toThrow(/needs a value/);
    expect(() => parseArgs(["--username", "a", "--sample-artists", "-1"])).toThrow(/non-negative/);
    expect(() => parseArgs(["--friend-id", "0"])).toThrow(/positive/);
    expect(() => parseArgs(["--username", "a", "--friend-id", "1"])).toThrow(/not both/);
  });
});

describe("run", () => {
  const base = ["--username", "tester", "--exports-dir", FIXTURES];
  const log = () => {};

  it("prints the usage for --help", async () => {
    expect(await run(["--help"])).toMatch(/^Usage/);
  });

  it("reports without any network when no samples are requested", async () => {
    const client = mockClient();
    const out = await run(base, {}, { client, log });
    expect(client.requests).toBe(0);
    expect(out).toContain("# Discogs data coverage: tester");
    expect(out).toContain("Skipped: no master sample requested");
    expect(out).toContain("Skipped: no artist sample requested");
    expect(out).toContain("Artist links need `--sample-artists`");
  });

  it("samples artists and masters through the client", async () => {
    const client = mockClient();
    const out = await run(
      [...base, "--sample-artists", "2", "--sample-masters", "5"],
      {},
      { client, log },
    );
    expect(client.requests).toBe(4);
    expect(out).toContain("Sampled **2** artists");
    expect(out).toContain("links to Wikipedia | 1 (50%)");
    expect(out).toContain("Sampled **2** masters");
    expect(out).toContain("Reissue (master year differs) | 1");
    expect(out).toContain("None of the three");
  });

  it("emits JSON, one object per user, and resolves a friend id", async () => {
    const client = mockClient();
    const one = JSON.parse(
      await run([...base, "--json", "--sample-artists", "1"], {}, { client, log }),
    );
    expect(one.username).toBe("tester");
    expect(one.artists.sampled).toBe(1);
    expect(one.artists.linksById).toBeUndefined();
    expect(one.apiRequests).toBe(1);
    const resolveUsername = vi.fn().mockResolvedValue("tester");
    const viaFriend = JSON.parse(
      await run(["--friend-id", "4", "--exports-dir", FIXTURES, "--json"], {}, { resolveUsername }),
    );
    expect(resolveUsername).toHaveBeenCalledWith(4, {});
    expect(viaFriend.load.read).toBe(5);
    const many = JSON.parse(
      await run(["--username", "tester, tester", "--exports-dir", FIXTURES, "--json"]),
    );
    expect(many).toHaveLength(2);
    const text = await run(["--username", "tester,tester", "--exports-dir", FIXTURES]);
    expect(text.match(/# Discogs data coverage/g)).toHaveLength(2);
  });

  it("reads the exports directory from the environment and builds its own client", async () => {
    const out = await run(["--username", "tester"], { DISCOGS_EXPORTS_DIR: FIXTURES });
    expect(out).toContain("Saved releases read: **5** of 6");
    // A real client is only built when a sample is requested; none is sent here.
    await expect(
      run(
        ["--username", "tester", "--sample-masters", "1", "--delay-ms", "0"],
        {
          DISCOGS_EXPORTS_DIR: FIXTURES,
          DISCOGS_USER_TOKEN: "t",
        },
        { client: { requests: 0, getJson: async () => null }, log },
      ),
    ).resolves.toContain("Sampled **0** masters");
  });
});

describe("buildReport", () => {
  it("renders empty collections without dividing by zero", () => {
    const empty = summarizeReleases([]);
    const text = buildReport({
      username: "nobody",
      load: { manifestIds: 0, read: 0, missing: 0, unreadable: 0 },
      releases: empty,
      reissues: null,
      artists: null,
      gaps: summarizeGaps([]),
    });
    expect(text).toContain("No releases have companies.");
    expect(text).toContain("No identifiers.");
    expect(text).toContain("0 (0%)");
  });
});
