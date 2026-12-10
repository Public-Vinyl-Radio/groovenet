import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  get: vi.fn(),
  saveReleases: vi.fn(),
  markFailed: vi.fn(),
  libraryAlbums: vi.fn(),
}));
const artists = vi.hoisted(() => ({ findBySlug: vi.fn(), findByDiscogsId: vi.fn() }));
const profiles = vi.hoisted(() => ({ get: vi.fn() }));
const exploreRepo = vi.hoisted(() => ({ getArtist: vi.fn() }));
const settings = vi.hoisted(() => ({ isBandcampLookupEnabled: vi.fn() }));
const explore = vi.hoisted(() => ({ getArtistProfile: vi.fn(), libraryStatusFor: vi.fn() }));
const log = vi.hoisted(() => ({ logExplorations: vi.fn() }));

vi.mock("@/server/repositories/artistBandcampRepository", () => ({
  artistBandcampRepository: repo,
}));
vi.mock("@/server/repositories/artistRepository", () => ({ artistRepository: artists }));
vi.mock("@/server/repositories/artistProfileRepository", () => ({
  artistProfileRepository: profiles,
}));
vi.mock("@/server/repositories/discogsExploreRepository", () => ({
  discogsExploreRepository: exploreRepo,
}));
vi.mock("@/server/repositories/librarySettingsRepository", () => ({
  librarySettingsRepository: settings,
}));
vi.mock("@/server/services/discogsExploreService", () => {
  class ExploreError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return {
    ExploreError,
    defaultExploreDeps: { ownerFriendId: async () => 1 },
    getArtistProfile: explore.getArtistProfile,
    libraryStatusFor: explore.libraryStatusFor,
  };
});
vi.mock("@/server/services/explorationService", () => log);

import {
  annotateReleases,
  explorationEvents,
  getArtistBandcamp,
  matchDiscogs,
  matchLibrary,
  musicPageUrl,
} from "../artistBandcampService";
import { BandcampDisabledError } from "../bandcampHttp";

const fixture = (name: string) =>
  fs.readFileSync(path.join(__dirname, "../../../lib/bandcamp/__tests__/fixtures", name), "utf8");

const LINK = "https://orchestre.bandcamp.com/";
const MUSIC = "https://orchestre.bandcamp.com/music";
const options = { profileId: "p1", source: "mcp" as const };
const NOW = Date.parse("2026-12-10T00:00:00Z");
const ago = (days: number) => new Date(NOW - days * 86_400_000);

const release = (title: string, over = {}) => ({
  title,
  url: `https://orchestre.bandcamp.com/album/${title.toLowerCase().replace(/\W+/g, "-")}`,
  kind: "album" as const,
  cover_url: null,
  year: null,
  artist: null,
  ...over,
});
const item = (title: string, over = {}) => ({
  kind: "master" as const,
  id: 100,
  master_id: 100,
  release_id: 101,
  title,
  artist: "Orchestre Example",
  year: 2021,
  format: null,
  label: null,
  thumb: null,
  community: { have: null, want: null },
  ...over,
});

const libraryArtist = {
  id: 5,
  slug: "orchestre-example",
  name: "Orchestre Example",
  discogs_artist_id: "42",
};

function setup({ enabled = true, urls = [LINK], row = null as unknown } = {}) {
  artists.findBySlug.mockResolvedValue(libraryArtist);
  profiles.get.mockResolvedValue({ discogs_payload: { urls } });
  settings.isBandcampLookupEnabled.mockResolvedValue(enabled);
  repo.get.mockResolvedValue(row);
  repo.libraryAlbums.mockResolvedValue([]);
  exploreRepo.getArtist.mockResolvedValue(null);
  explore.libraryStatusFor.mockImplementation(async (refs: unknown[]) =>
    refs.map(() => ({ status: null, release_id: null, friend_id: null })),
  );
  log.logExplorations.mockResolvedValue(1);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const grid = () => fixture("music-artist.html");
const client = (html: string | Error = grid()) => ({
  musicPage: vi.fn(async () => {
    if (html instanceof Error) throw html;
    return html;
  }),
});

describe("pure helpers (#1430)", () => {
  it("builds the /music address from the profile link", () => {
    expect(musicPageUrl("https://orchestre.bandcamp.com/album/x?y=1")).toBe(MUSIC);
  });

  it("matches a library album by normalised title, best ownership first", () => {
    const albums = [
      { release_id: "1", title: "Nuit & Jour", ownership: "passed" as const },
      { release_id: "2", title: "Nuit and Jour (Remastered)", ownership: "owned" as const },
      { release_id: "3", title: "Other", ownership: "wanted" as const },
      { release_id: "4", title: "Other", ownership: "passed" as const },
    ];
    expect(matchLibrary("Nuit & Jour (Remastered)", albums)?.release_id).toBe("2");
    expect(matchLibrary("Unknown", albums)).toBeNull();
    expect(matchLibrary("Other", albums)?.ownership).toBe("wanted");
  });

  it("matches the closest Discogs entry, or none", () => {
    const items = [item("Soleil Levant", { id: 1 }), item("Soleil Levant II", { id: 2 })];
    expect(matchDiscogs("Soleil Levant", items)?.id).toBe(1);
    expect(matchDiscogs("Nothing alike", items)).toBeNull();
  });

  it("logs a shown event without a topic when the dig has none", () => {
    const events = explorationEvents(
      {
        artist: { slug: null, discogs_id: 1, name: null },
        state: "ok",
        releases: [
          {
            ...release("M"),
            library: { status: null, release_id: null },
            discogs: { kind: "master", id: 7, master_id: 7, title: "M", year: null },
            bandcamp_only: false,
          },
        ],
      } as never,
      undefined,
    );
    expect(events.map((e) => "topic" in e)).toEqual([false, false]);
  });

  it("builds the exploration batch: viewed, then shown for Discogs matches only", () => {
    const base = {
      state: "ok" as const,
      message: null,
      artist: { slug: "a", discogs_id: 42, name: "A" },
      bandcamp_url: LINK,
      discogs_checked: true,
      checked_at: null,
      cached: false,
      stale: false,
    };
    const rel = (title: string, discogs: unknown) => ({
      ...release(title),
      library: { status: null, release_id: null },
      discogs,
      bandcamp_only: discogs === null,
    });
    const events = explorationEvents(
      {
        ...base,
        releases: [
          rel("M", { kind: "master", id: 7, master_id: 7, title: "M", year: null }),
          rel("R", { kind: "release", id: 8, master_id: null, title: "R", year: null }),
          rel("Only", null),
        ],
      } as never,
      "Afrobeat",
    );
    expect(
      events.map((e) => [e.kind, e.discogs_artist_id, e.discogs_master_id, e.discogs_release_id]),
    ).toEqual([
      ["viewed", 42, undefined, undefined],
      ["shown", undefined, 7, undefined],
      ["shown", undefined, undefined, 8],
    ]);
    expect(events.every((e) => e.topic === "Afrobeat")).toBe(true);
    expect(
      explorationEvents({ ...base, releases: [] } as never, undefined)[0].topic,
    ).toBeUndefined();
    expect(
      explorationEvents(
        { ...base, artist: { slug: "a", discogs_id: null, name: "A" }, releases: [] },
        undefined,
      ),
    ).toEqual([]);
  });
});

describe("annotateReleases() (#1430)", () => {
  beforeEach(() => {
    repo.libraryAlbums.mockResolvedValue([]);
    explore.libraryStatusFor.mockImplementation(async (refs: unknown[]) =>
      refs.map(() => ({ status: null, release_id: null, friend_id: null })),
    );
  });

  it("marks owned, wanted, passed and none by title, and Bandcamp-only against a cached discography", async () => {
    repo.libraryAlbums.mockResolvedValue([
      { release_id: "10", title: "Soleil Levant", ownership: "owned" },
      { release_id: "11", title: "Nuit & Jour", ownership: "wanted" },
      { release_id: "12", title: "Single Only", ownership: "passed" },
    ]);
    exploreRepo.getArtist.mockResolvedValue({
      items: [item("Soleil Levant"), item("Nuit et Jour", { id: 5 })],
    });
    const out = await annotateReleases(
      [
        release("Soleil Levant"),
        release("Nuit & Jour"),
        release("Single Only"),
        release("Brand New"),
      ],
      { friendId: 1, discogsId: 42 },
    );
    expect(out.discogsChecked).toBe(true);
    expect(out.releases.map((r) => [r.library.status, r.library.release_id])).toEqual([
      ["owned", "10"],
      ["wanted", "11"],
      ["passed", "12"],
      [null, null],
    ]);
    expect(out.releases.map((r) => [r.discogs?.id ?? null, r.bandcamp_only])).toEqual([
      [100, false],
      [null, true],
      [null, true],
      [null, true],
    ]);
  });

  it("uses the Discogs master to find a library album titled differently", async () => {
    exploreRepo.getArtist.mockResolvedValue({ items: [item("Soleil Levant")] });
    explore.libraryStatusFor.mockResolvedValue([
      { status: "owned", release_id: "77", friend_id: 1 },
    ]);
    const out = await annotateReleases([release("Soleil Levant")], { friendId: 1, discogsId: 42 });
    expect(explore.libraryStatusFor).toHaveBeenCalledWith(
      [{ master_id: 100, release_ids: [101] }],
      1,
    );
    expect(out.releases[0].library).toEqual({ status: "owned", release_id: "77" });
    explore.libraryStatusFor.mockClear();
    exploreRepo.getArtist.mockResolvedValue({
      items: [item("Soleil Levant", { release_id: null })],
    });
    await annotateReleases([release("Soleil Levant")], { friendId: 1, discogsId: 42 });
    expect(explore.libraryStatusFor).toHaveBeenCalledWith([{ master_id: 100, release_ids: [] }], 1);
  });

  it("says nothing about Bandcamp-only without a cached discography, or without ids", async () => {
    const out = await annotateReleases([release("A")], { friendId: 1, discogsId: 42 });
    expect(out.discogsChecked).toBe(false);
    expect(out.releases[0].bandcamp_only).toBeNull();
    const bare = await annotateReleases([release("A")], { friendId: null, discogsId: null });
    expect(repo.libraryAlbums).toHaveBeenCalledTimes(1);
    expect(exploreRepo.getArtist).toHaveBeenCalledTimes(1);
    expect(bare.releases[0].library).toEqual({ status: null, release_id: null });
  });
});

describe("getArtistBandcamp() (#1430)", () => {
  it("reads Bandcamp on a first lookup, caches the list, annotates and logs", async () => {
    setup();
    repo.get.mockResolvedValueOnce(null).mockResolvedValueOnce({
      releases: [release("Soleil Levant")],
      checked_at: ago(0),
    });
    exploreRepo.getArtist.mockResolvedValue({ items: [item("Soleil Levant")] });
    const c = client();
    const result = await getArtistBandcamp(
      "orchestre-example",
      { ...options, topic: "Afrobeat" },
      {
        client: c,
        now: () => NOW,
      },
    );
    expect(c.musicPage).toHaveBeenCalledWith(MUSIC);
    expect(repo.saveReleases).toHaveBeenCalledWith(
      MUSIC,
      expect.arrayContaining([expect.objectContaining({ title: "Soleil Levant" })]),
    );
    expect(result).toMatchObject({
      state: "ok",
      cached: false,
      stale: false,
      bandcamp_url: LINK,
      discogs_checked: true,
      artist: { slug: "orchestre-example", discogs_id: 42, name: "Orchestre Example" },
    });
    expect(result.releases[0].discogs?.master_id).toBe(100);
    const [profileId, events, source] = log.logExplorations.mock.calls[0];
    expect([profileId, source]).toEqual(["p1", "mcp"]);
    expect(events.map((e: { kind: string }) => e.kind)).toEqual(["viewed", "shown"]);
  });

  it("answers from a fresh cache without a request, and refreshes on demand or when stale", async () => {
    const fresh = {
      releases: [release("A")],
      checked_at: ago(2),
      failed_at: null,
      last_error: null,
    };
    setup({ row: fresh });
    const c = client();
    const cached = await getArtistBandcamp("orchestre-example", options, {
      client: c,
      now: () => NOW,
    });
    expect(c.musicPage).not.toHaveBeenCalled();
    expect(cached).toMatchObject({ cached: true, state: "ok" });
    expect(cached.checked_at).toBe(ago(2).toISOString());

    await getArtistBandcamp(
      "orchestre-example",
      { ...options, refresh: true },
      { client: c, now: () => NOW },
    );
    expect(c.musicPage).toHaveBeenCalledTimes(1);

    repo.get.mockResolvedValue({ ...fresh, checked_at: ago(8) });
    await getArtistBandcamp("orchestre-example", options, { client: c, now: () => NOW });
    expect(c.musicPage).toHaveBeenCalledTimes(2);

    repo.get.mockResolvedValue({ ...fresh, checked_at: ago(8) });
    await getArtistBandcamp("orchestre-example", options, {
      client: c,
      now: () => NOW,
      refreshDays: () => 30,
    });
    expect(c.musicPage).toHaveBeenCalledTimes(2);
  });

  it("uses the default refresh interval when none is injected", async () => {
    setup({ row: { releases: [], checked_at: new Date(), failed_at: null, last_error: null } });
    const result = await getArtistBandcamp("orchestre-example", options);
    expect(result.cached).toBe(true);
  });

  it("reads through the guarded Bandcamp client when none is injected", async () => {
    setup();
    const fetchMock = vi.fn(async () => new Response(grid()));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const result = await getArtistBandcamp("orchestre-example", options, {
        sleep: async () => {},
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(MUSIC);
      expect(result.state).toBe("ok");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the last good list when a refresh fails", async () => {
    setup({
      row: { releases: [release("A")], checked_at: ago(10), failed_at: null, last_error: null },
    });
    const result = await getArtistBandcamp("orchestre-example", options, {
      client: client(new Error("Bandcamp music page HTTP 503")),
      now: () => NOW,
    });
    expect(repo.markFailed).toHaveBeenCalledWith(MUSIC, "Bandcamp music page HTTP 503");
    expect(result).toMatchObject({ state: "ok", stale: true, cached: false });
    expect(result.message).toMatch(/last good list/);
    expect(result.releases).toHaveLength(1);
  });

  it("is unavailable when the first read fails or the page shape is unknown", async () => {
    setup();
    const failed = await getArtistBandcamp("orchestre-example", options, {
      client: client(new Error("down")),
    });
    expect(failed).toMatchObject({ state: "unavailable", releases: [] });
    expect(failed.message).toMatch(/down/);
    const unknown = await getArtistBandcamp("orchestre-example", options, {
      client: client(fixture("music-unknown.html")),
    });
    expect(unknown.state).toBe("unavailable");
    expect(repo.markFailed).toHaveBeenCalledTimes(2);
    expect(repo.saveReleases).not.toHaveBeenCalled();
    const stringError = await getArtistBandcamp("orchestre-example", options, {
      client: { musicPage: async () => Promise.reject("odd") },
    });
    expect(stringError.message).toMatch(/odd/);
  });

  it("makes no request while the setting is off, or if it turns off mid-read", async () => {
    setup({ enabled: false });
    const c = client();
    const off = await getArtistBandcamp("orchestre-example", options, { client: c });
    expect(off).toMatchObject({ state: "disabled", releases: [], bandcamp_url: LINK });
    expect(c.musicPage).not.toHaveBeenCalled();
    expect(repo.get).not.toHaveBeenCalled();

    setup();
    const turnedOff = await getArtistBandcamp("orchestre-example", options, {
      client: client(new BandcampDisabledError()),
    });
    expect(turnedOff.state).toBe("disabled");
    expect(repo.markFailed).not.toHaveBeenCalled();
  });

  it("is disabled when there is no owner library", async () => {
    setup();
    const result = await getArtistBandcamp("orchestre-example", options, {
      client: client(),
      ownerFriendId: async () => null,
    });
    expect(result.state).toBe("disabled");
    expect(settings.isBandcampLookupEnabled).not.toHaveBeenCalled();
  });

  it("answers no_link, never searching, when Discogs lists no Bandcamp page", async () => {
    setup({ urls: ["https://www.wikipedia.org/x", "https://example.com"] as never });
    const c = client();
    const result = await getArtistBandcamp("orchestre-example", options, { client: c });
    expect(result).toMatchObject({ state: "no_link", bandcamp_url: null, releases: [] });
    expect(result.message).toMatch(/never guessed/);
    expect(c.musicPage).not.toHaveBeenCalled();
    expect(settings.isBandcampLookupEnabled).not.toHaveBeenCalled();
    // The artist was still viewed.
    expect(log.logExplorations.mock.calls[0][1][0]).toMatchObject({
      kind: "viewed",
      discogs_artist_id: 42,
    });
  });

  it("never fails the lookup when logging fails", async () => {
    setup({ row: { releases: [], checked_at: ago(1), failed_at: null, last_error: null } });
    log.logExplorations.mockRejectedValue(new Error("log down"));
    const result = await getArtistBandcamp("orchestre-example", options, { now: () => NOW });
    expect(result.state).toBe("ok");
    expect(console.error).toHaveBeenCalled();
    log.logExplorations.mockRejectedValue("odd");
    expect((await getArtistBandcamp("orchestre-example", options, { now: () => NOW })).state).toBe(
      "ok",
    );
  });

  it("logs nothing for a library artist with no Discogs id", async () => {
    setup();
    artists.findBySlug.mockResolvedValue({ ...libraryArtist, discogs_artist_id: null });
    profiles.get.mockResolvedValue(null);
    const result = await getArtistBandcamp("orchestre-example", options);
    expect(result.state).toBe("no_link");
    expect(explore.getArtistProfile).not.toHaveBeenCalled();
    expect(log.logExplorations).not.toHaveBeenCalled();
  });
});

describe("who the ref names (#1430)", () => {
  it("is a 404 for an unknown slug", async () => {
    setup();
    artists.findBySlug.mockResolvedValue(null);
    await expect(getArtistBandcamp("nobody", options)).rejects.toMatchObject({ code: "not_found" });
  });

  it("finds a library artist by Discogs id", async () => {
    setup();
    artists.findByDiscogsId.mockResolvedValue(libraryArtist);
    const result = await getArtistBandcamp("42", options, {
      client: client(),
      now: () => NOW,
    });
    expect(artists.findByDiscogsId).toHaveBeenCalledWith("42");
    expect(result.artist.slug).toBe("orchestre-example");
    expect(explore.getArtistProfile).not.toHaveBeenCalled();
  });

  it("reads Discogs' own profile for an artist outside the library", async () => {
    setup();
    artists.findByDiscogsId.mockResolvedValue(null);
    explore.getArtistProfile.mockResolvedValue({ id: 900, name: "Stranger", urls: [LINK] });
    const result = await getArtistBandcamp("900", options, { client: client(), now: () => NOW });
    expect(explore.getArtistProfile).toHaveBeenCalledWith(900);
    expect(result.artist).toEqual({ slug: null, discogs_id: 900, name: "Stranger" });
    expect(result.state).toBe("ok");
  });

  it("is a 404 when Discogs has no such artist", async () => {
    setup();
    artists.findByDiscogsId.mockResolvedValue(null);
    explore.getArtistProfile.mockResolvedValue(null);
    await expect(getArtistBandcamp("901", options)).rejects.toMatchObject({ code: "not_found" });
  });

  it("asks Discogs for a library artist whose profile was never stored", async () => {
    setup();
    profiles.get.mockResolvedValue({ discogs_payload: null });
    explore.getArtistProfile.mockResolvedValueOnce({ id: 42, name: "x", urls: [LINK] });
    expect(
      (await getArtistBandcamp("orchestre-example", options, { client: client(), now: () => NOW }))
        .state,
    ).toBe("ok");
    expect(explore.getArtistProfile).toHaveBeenCalledWith(42);
    explore.getArtistProfile.mockResolvedValueOnce(null);
    expect((await getArtistBandcamp("orchestre-example", options)).state).toBe("no_link");
  });
});
