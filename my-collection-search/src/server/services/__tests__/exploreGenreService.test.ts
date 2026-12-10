import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverDb", () => ({ dbQuery: vi.fn(), dbPool: {} }));
vi.mock("@/server/services/explorationService", () => ({
  explorationDismissedLookup: () => async () => new Set(),
  explorationSubjects: vi.fn(),
  logExplorations: vi.fn(),
}));

import type { ExplorationSubjectState } from "@groovenet/contracts";
import type { TasteAlbum } from "@/lib/explore/taste";
import type { ExploreResultRow } from "@/server/repositories/exploreRepository";
import {
  ExploreError,
  defaultExploreDeps,
  noDismissals,
  setDismissedLookup,
  type ExploreDeps,
} from "../discogsExploreService";
import {
  RequestBudget,
  RequestCapReached,
  buildProgress,
  countedDeps,
  defaultExploreServiceDeps,
  exploreNow,
  mergeStates,
  pickEvent,
  provisionalOrder,
  withinCap,
  readExplore,
  resolveTopic,
  sceneQueries,
  shownEvents,
  startBuild,
  wantReleaseFor,
  type ExploreServiceDeps,
} from "../exploreGenreService";
import { fakeDiscogsExploreRepo } from "./fakeDiscogsExploreRepo";
import { DEFAULT_EXPLORE_WEIGHTS } from "@/lib/explore/scoring";
import { candidate } from "@/lib/explore/__tests__/scoring.test";

const NOW = new Date("2026-12-09T12:00:00Z");
const OWNER = 6;
const PROFILE = "00000000-0000-0000-0000-000000000001";

function album(overrides: Partial<TasteAlbum>): TasteAlbum {
  return {
    release_id: "1",
    ownership: "owned",
    in_genre: true,
    album_rating: null,
    track_rating: null,
    plays: 0,
    promoted: false,
    master_id: null,
    artists: [{ id: 10, name: "Ebo Taylor" }],
    labels: ["Essiebons"],
    year: 1975,
    country: "Ghana",
    styles: ["Afrobeat", "Highlife"],
    credits: [],
    ...overrides,
  };
}

const ALBUMS: TasteAlbum[] = [
  album({
    release_id: "1",
    album_rating: 5,
    credits: [{ id: 50, name: "Tony Allen", role: "Drums" }],
  }),
  album({ release_id: "2", artists: [{ id: 11, name: "Pat Thomas" }], year: 1978 }),
  album({ release_id: "1050", master_id: 105 }),
];

const master = (id: number, title: string, want: number, format?: string) => ({
  id,
  type: "master",
  role: "Main",
  title,
  artist: "Ebo Taylor",
  main_release: id * 10,
  year: 1976,
  ...(format ? { format } : {}),
  stats: { community: { in_collection: want / 10, in_wantlist: want } },
});

const ARTIST_PAGES: Record<number, unknown> = {
  10: {
    pagination: { pages: 1, items: 5 },
    releases: [
      master(101, "My Love And Music", 900),
      master(102, "Twer Nyame", 300),
      master(103, "Viva / Witchcraft", 50),
      master(104, "Conflict", 100),
      master(105, "Owned One", 700),
    ],
  },
  11: { pagination: { pages: 1, items: 0 }, releases: [] },
  50: {
    pagination: { pages: 1, items: 2 },
    releases: [
      { ...master(301, "Jealousy", 200), artist: "Tony Allen" },
      { ...master(302, "Progress", 150), artist: "Tony Allen" },
    ],
  },
};

const LABEL_PAGE = {
  pagination: { pages: 1, items: 2 },
  releases: [
    {
      id: 2010,
      master_id: 201,
      title: "Wakar",
      artist: "C.K. Mann",
      format: "LP, Album",
      year: 1975,
      stats: { community: { in_collection: 10, in_wantlist: 400 } },
    },
    { id: 2020, title: "Pat Again", artist: "Pat Thomas", format: "LP, Album", year: 1976 },
  ],
};

const SEARCH_PAGE = {
  pagination: { pages: 1, items: 1 },
  results: [
    {
      type: "master",
      id: 401,
      master_id: 401,
      title: "Orlando Julius - Super Afro Soul",
      year: "1975",
      style: ["Afrobeat"],
      genre: ["Funk / Soul"],
      country: "Ghana",
      format: ["Vinyl", "LP", "Album"],
      label: ["Afrodisia"],
      community: { have: 50, want: 600 },
    },
  ],
};

const MASTERS: Record<number, { styles: string[]; versions?: { id: number; format: string }[] }> = {
  101: { styles: ["Afrobeat", "Highlife"] },
  102: { styles: ["Highlife"] },
  104: { styles: ["Afrobeat"], versions: [{ id: 1040, format: "Vinyl, LP, Album" }] },
  201: { styles: ["Afrobeat", "Highlife"] },
  301: { styles: ["Afrobeat"], versions: [{ id: 3010, format: 'Vinyl, 7", Single' }] },
  302: { styles: ["Disco"], versions: [{ id: 3020, format: "Vinyl, LP, Album" }] },
  303: { styles: ["Afrobeat"], versions: [{ id: 3030, format: "Vinyl, LP, Album" }] },
};

function fakeExploreRepo() {
  const results = new Map<string, ExploreResultRow>();
  return {
    results,
    repo: {
      tasteAlbums: vi.fn(async () => ALBUMS),
      getResult: vi.fn(
        async (_p: string, topic: string) => results.get(topic.toLowerCase()) ?? null,
      ),
      saveResult: vi.fn(async (row: Omit<ExploreResultRow, "built_at"> & { built_at?: Date }) => {
        results.set(row.topic.toLowerCase(), { ...row, built_at: row.built_at ?? NOW });
      }),
      linkPasses: vi.fn(async () => new Map<string, number>()),
    },
  };
}

let fake: ReturnType<typeof fakeDiscogsExploreRepo>;
let store: ReturnType<typeof fakeExploreRepo>;
let discogs: ExploreDeps;
let deps: ExploreServiceDeps;
let subjects: ExplorationSubjectState[];

const requests = () =>
  [
    discogs.getArtistReleasesPage,
    discogs.getArtistProfile,
    discogs.getLabelReleasesPage,
    discogs.getLabelProfile,
    discogs.getMaster,
    discogs.getMasterVersions,
    discogs.searchPage,
  ].reduce((n, fn) => n + vi.mocked(fn).mock.calls.length, 0);

beforeEach(() => {
  fake = fakeDiscogsExploreRepo(NOW);
  fake.state.library = [
    { release_id: "1050", friend_id: OWNER, ownership: "owned", master_id: 105 },
  ];
  store = fakeExploreRepo();
  setDismissedLookup(noDismissals);
  subjects = [];
  discogs = {
    ...defaultExploreDeps,
    repo: fake.repo as unknown as ExploreDeps["repo"],
    hasToken: () => true,
    now: () => NOW,
    ownerFriendId: async () => OWNER,
    getArtistReleasesPage: vi.fn(async (id: number) => ARTIST_PAGES[id] ?? null),
    getArtistProfile: vi.fn(async (id: number) => ({ id, name: `Artist ${id}`, urls: [] })),
    getLabelReleasesPage: vi.fn(async () => LABEL_PAGE),
    getLabelProfile: vi.fn(async (id: number) => ({ id, name: "Essiebons", urls: [] })),
    getMaster: vi.fn(async (id: number) => ({
      id,
      title: `Master ${id}`,
      styles: MASTERS[id]?.styles ?? [],
      genres: ["Funk / Soul"],
      main_release: id * 10,
      year: 1976,
      artists: [{ id: 10, name: "Ebo Taylor" }],
    })),
    getMasterVersions: vi.fn(async (id: number) => MASTERS[id]?.versions ?? []),
    searchPage: vi.fn(async () => SEARCH_PAGE),
    masterYearSaved: vi.fn(async () => {}),
    readRelease: vi.fn(async () => null),
    log: vi.fn(),
  };
  deps = {
    ...defaultExploreServiceDeps,
    repo: store.repo,
    discogs,
    stylesForGenre: vi.fn(async (ref: string) =>
      ref === "afrobeat"
        ? {
            genre: { id: "g-afro", name: "Afrobeat", slug: "afrobeat", source: "discogs" as const },
            discogs_genres: [],
            discogs_styles: ["Afrobeat"],
          }
        : ref === "my-crate"
          ? {
              genre: { id: "g-c", name: "My crate", slug: "my-crate", source: "custom" as const },
              discogs_genres: [],
              discogs_styles: [],
            }
          : null,
    ),
    expandToFilter: vi.fn(async (ids: string[]) => ({ ids, keys: ["afrobeat"] })),
    subjects: vi.fn(async () => subjects),
    logEvents: vi.fn(async (_p, events) => events.length),
    resolveLabel: vi.fn(async (name: string) => (name === "Essiebons" ? 7 : null)),
  };
});

const build = async (requestCap?: number) => {
  const { done } = await startBuild(
    { genre: "afrobeat" },
    { profileId: PROFILE, requestCap },
    deps,
  );
  await done;
};

describe("resolveTopic", () => {
  it("maps a genre to its Discogs styles and filter, and takes a style as given", async () => {
    expect(await resolveTopic({ genre: "afrobeat" }, deps)).toEqual({
      topic: "Afrobeat",
      genre: { id: "g-afro", slug: "afrobeat", name: "Afrobeat" },
      styles: ["Afrobeat"],
      genres: [],
      filter: { ids: ["g-afro"], keys: ["afrobeat"] },
    });
    expect(await resolveTopic({ style: " Highlife " }, deps)).toMatchObject({
      topic: "Highlife",
      genre: null,
      styles: ["Highlife"],
      filter: { ids: [], keys: ["highlife"] },
    });
    await expect(resolveTopic({ genre: "nope" }, deps)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("a build", () => {
  it("gathers every source, settles masters and ranks them by taste", async () => {
    await build();
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(result.state).toBe("ready");
    const subjectsShown = result.picks.map((p) => p.subject);
    // Singles out (A / B title; a people master whose main release is a 7"), owned hidden,
    // a people master outside the genre's styles dropped, a label's library artist skipped.
    expect(subjectsShown).toEqual(
      expect.arrayContaining([
        "master:101",
        "master:102",
        "master:104",
        "master:201",
        "master:401",
      ]),
    );
    for (const gone of ["master:103", "master:301", "master:302", "master:105", "release:2020"]) {
      expect(subjectsShown).not.toContain(gone);
    }
    expect(result.excluded.owned).toBe(1);
    const kinds = Object.fromEntries(result.picks.map((p) => [p.subject, p.kind]));
    expect(kinds).toMatchObject({
      "master:101": "artist",
      "master:201": "label",
      "master:401": "scene",
    });
    const top = result.picks.find((p) => p.subject === "master:101")!;
    expect(top.reason).toBe(
      "You own 2 Ebo Taylor records (1 rated 5★). This is the most-wanted one you don't have.",
    );
    expect(top.styles).toEqual(["Afrobeat", "Highlife"]);
    expect(top.release_id).toBe(1010);
    const label = result.picks.find((p) => p.subject === "master:201")!;
    expect(label.reason).toBe("On Essiebons, like 3 of your records. Wanted by 400 on Discogs.");
    expect(label.link).toMatchObject({ type: "label", id: 7, name: "Essiebons" });
    expect(result.build).toMatchObject({
      complete: true,
      requests: requests(),
      request_cap: 60,
      skipped: { artists: 0, labels: 0, people: 0, scene: 0, masters: 0 },
    });
    expect(result.building).toBeNull();
    expect(store.repo.tasteAlbums).toHaveBeenCalledWith(
      OWNER,
      { ids: ["g-afro"], keys: ["afrobeat"] },
      PROFILE,
    );
  });

  it("stops at the request cap, reports what it left, and the next build continues", async () => {
    await build(3);
    const first = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(requests()).toBeLessThanOrEqual(3);
    expect(first.build?.complete).toBe(false);
    expect(first.build?.skipped.labels).toBe(1);
    expect(first.build?.skipped.people).toBe(1);
    expect(first.build?.skipped.masters).toBeGreaterThan(0);
    // Ebo Taylor's discography made it in.
    expect(first.picks.some((p) => p.subject === "master:101")).toBe(true);

    vi.mocked(discogs.getArtistReleasesPage).mockClear();
    await build();
    const second = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(second.build?.complete).toBe(true);
    // What the first build fetched (Ebo Taylor) is cached: only what the cap left is asked for.
    expect(vi.mocked(discogs.getArtistReleasesPage).mock.calls.map((c) => c[0])).toEqual([11, 50]);
    expect(second.picks.some((p) => p.subject === "master:201")).toBe(true);
  });

  it("stops a source mid-way when the cap runs out inside it", async () => {
    // The cache check says the listing costs nothing, so the cap is met mid-request.
    fake.repo.getArtist.mockResolvedValueOnce({
      items: [],
      fetched_at: NOW,
      truncated: true,
      pages_fetched: 1,
    } as never);
    await build(1);
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(result.build?.skipped.artists).toBeGreaterThan(0);
  });

  it("records no taste when nothing in the genre is liked", async () => {
    store.repo.tasteAlbums.mockResolvedValueOnce([album({ ownership: "passed" })]);
    await build();
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(result.state).toBe("no_taste");
    expect(result.picks).toEqual([]);
    expect(requests()).toBe(0);
  });

  it("joins a build already running, and reports its progress", async () => {
    const first = await startBuild({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    const second = await startBuild({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(second.done).toBe(first.done);
    expect(buildProgress(PROFILE, "afrobeat")).toMatchObject({ phase: expect.any(String) });
    const during = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(during.building).not.toBeNull();
    await first.done;
    expect(buildProgress(PROFILE, "Afrobeat")).toBeNull();
  });

  it("needs a token, the owner's library, and a Discogs style", async () => {
    discogs.hasToken = () => false;
    await expect(build()).rejects.toBeInstanceOf(ExploreError);
    await expect(
      readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps),
    ).rejects.toMatchObject({
      code: "no_token",
    });
    discogs.hasToken = () => true;
    discogs.ownerFriendId = async () => null;
    await expect(build()).rejects.toMatchObject({ code: "invalid" });
    const custom = await startBuild({ genre: "my-crate" }, { profileId: PROFILE }, deps);
    await custom.done;
    expect(store.repo.saveResult).not.toHaveBeenCalled();
  });
});

describe("build edges", () => {
  it("keeps the stronger link for a record found twice, and names the other", async () => {
    discogs.getLabelReleasesPage = vi.fn(async () => ({
      pagination: { pages: 1, items: 1 },
      releases: [
        {
          id: 1010,
          master_id: 101,
          title: "My Love And Music",
          artist: "E.T. Band",
          format: "LP, Album",
          year: 1976,
        },
      ],
    }));
    discogs.getArtistReleasesPage = vi.fn(async (id: number) =>
      id === 10
        ? {
            pagination: { pages: 1, items: 1 },
            releases: [{ ...master(101, "My Love And Music", 900), artist: "" }],
          }
        : (ARTIST_PAGES[id] ?? null),
    );
    await build();
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    const top = result.picks.find((p) => p.subject === "master:101")!;
    // Essiebons is on all three records, Ebo Taylor on two: the label link is stronger.
    expect(top.kind).toBe("label");
    expect(top.evidence.also).toEqual([
      expect.objectContaining({ type: "artist", name: "Ebo Taylor" }),
    ]);
  });

  it("explores a style, skips a label it can't find, and searches a genre with no styles", async () => {
    deps.resolveLabel = vi.fn(async () => null);
    await (
      await startBuild({ style: "Afrobeat" }, { profileId: PROFILE }, deps)
    ).done;
    expect(discogs.getLabelReleasesPage).not.toHaveBeenCalled();
    const saved = vi.mocked(store.repo.saveResult).mock.calls.at(-1)![0];
    expect(saved).toMatchObject({ topic: "Afrobeat", genre_id: null, styles: ["Afrobeat"] });

    deps.stylesForGenre = vi.fn(async () => ({
      genre: { id: "g-jazz", name: "Jazz", slug: "jazz", source: "discogs" as const },
      discogs_genres: ["Jazz"],
      discogs_styles: [],
    }));
    vi.mocked(discogs.searchPage).mockClear();
    await (
      await startBuild({ genre: "jazz" }, { profileId: PROFILE }, deps)
    ).done;
    const params = vi.mocked(discogs.searchPage).mock.calls[0][0] as URLSearchParams;
    expect(params.get("genre")).toBe("Jazz");
    expect(params.get("style")).toBeNull();
  });

  it("fails the build on a Discogs error that isn't the cap", async () => {
    discogs.getArtistReleasesPage = vi.fn(async () => {
      throw new Error("socket hang up");
    });
    const { done } = await startBuild({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    await expect(done).rejects.toThrow("socket hang up");
    expect(buildProgress(PROFILE, "afrobeat")).toBeNull();
  });

  it("re-uses every cached unit when the cap leaves nothing, and skips what isn't cached", async () => {
    await build();
    const fetched = requests();
    await build(0);
    const cached = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(requests()).toBe(fetched);
    expect(cached.build?.skipped.scene).toBe(0);
    expect(cached.picks.length).toBeGreaterThan(0);

    // A fresh profile and nothing cached for a new scene search: that unit is left.
    vi.mocked(discogs.searchPage).mockClear();
    store.repo.tasteAlbums.mockResolvedValueOnce([
      ...ALBUMS,
      album({ release_id: "9", country: "Nigeria", year: 1972 }),
      album({ release_id: "10", country: "Nigeria", year: 1973 }),
    ]);
    await build(0);
    const partial = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(partial.build?.skipped.scene).toBeGreaterThan(0);
    expect(discogs.searchPage).not.toHaveBeenCalled();
  });

  it("takes at most four labels, and skips a scene record by a library artist", async () => {
    store.repo.tasteAlbums.mockResolvedValueOnce([
      album({ release_id: "1", album_rating: 5, labels: ["L1", "L2", "L3", "L4", "L5", "L6"] }),
      album({ release_id: "2", artists: [{ id: 11, name: "Pat Thomas" }], year: 1978, labels: [] }),
    ]);
    deps.resolveLabel = vi.fn(async (name: string) => Number(name.slice(1)) + 700);
    discogs.searchPage = vi.fn(async () => ({
      ...SEARCH_PAGE,
      results: [
        ...SEARCH_PAGE.results,
        { ...SEARCH_PAGE.results[0], id: 402, master_id: 402, title: "Pat Thomas - Again" },
      ],
    }));
    await build();
    expect(vi.mocked(discogs.getLabelReleasesPage).mock.calls.map((c) => c[0])).toHaveLength(4);
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(result.picks.map((p) => p.subject)).not.toContain("master:402");
  });

  it("falls back to the person's name and Discogs' year for a record that lists neither", async () => {
    discogs.getArtistReleasesPage = vi.fn(async (id: number) =>
      id === 50
        ? {
            pagination: { pages: 1, items: 1 },
            releases: [{ ...master(303, "Afro Disco Beat", 500), artist: "", year: undefined }],
          }
        : (ARTIST_PAGES[id] ?? null),
    );
    await build();
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    const person = result.picks.find((p) => p.subject === "master:303")!;
    expect(person.artist).toBe("Tony Allen");
    expect(person.year).toBe(1976);
  });

  it("refuses a topic with neither genre nor style", async () => {
    await expect(resolveTopic({}, deps)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("reading", () => {
  it("says not built, and no Discogs style, without fetching", async () => {
    expect((await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps)).state).toBe(
      "not_built",
    );
    const custom = await readExplore({ genre: "my-crate" }, { profileId: PROFILE }, deps);
    expect(custom.state).toBe("no_style");
    expect(requests()).toBe(0);
  });

  it("re-ranks on feedback without fetching, and pages", async () => {
    await build();
    const fetched = requests();
    subjects = [
      {
        subject: "master:101",
        type: "master",
        id: 101,
        counts: { shown: 1, not_interested: 1 },
        last_kind: "not_interested",
        last_at: NOW.toISOString(),
        last_action: "not_interested",
        last_action_at: NOW.toISOString(),
        dismissed: true,
        topics: ["Afrobeat"],
      },
    ];
    store.repo.linkPasses.mockResolvedValueOnce(new Map([["artist:10", 1]]));
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE, limit: 2 }, deps);
    expect(result.picks.map((p) => p.subject)).not.toContain("master:101");
    expect(result.excluded.dismissed).toBe(1);
    expect(result.picks).toHaveLength(2);
    expect(result.has_more).toBe(true);
    expect(requests()).toBe(fetched);
    const last = await readExplore(
      { genre: "afrobeat" },
      { profileId: PROFILE, limit: 2, offset: result.total - 1 },
      deps,
    );
    expect(last.picks).toHaveLength(1);
    expect(last.has_more).toBe(false);
  });

  it("fills defaults for an older stored build", async () => {
    store.results.set("afrobeat", {
      profile_id: PROFILE,
      topic: "Afrobeat",
      genre_id: null,
      styles: [],
      candidates: [candidate({ subject: "release:77", master_id: null, release_id: 77 })],
      taste: {},
      build: {},
      built_at: NOW,
    });
    const result = await readExplore({ genre: "afrobeat" }, { profileId: PROFILE }, deps);
    expect(result.build).toMatchObject({ requests: 0, request_cap: 60, complete: false });
    expect(result.picks.map((p) => p.discogs_url)).toEqual(["https://www.discogs.com/release/77"]);
  });
});

describe("exploreNow (MCP, CLI)", () => {
  it("builds when nothing is built, then logs the page as shown", async () => {
    const result = await exploreNow(
      { genre: "afrobeat" },
      { profileId: PROFILE, source: "mcp", limit: 3 },
      deps,
    );
    expect(result.picks).toHaveLength(3);
    expect(deps.logEvents).toHaveBeenCalledWith(
      PROFILE,
      expect.arrayContaining([expect.objectContaining({ kind: "shown", topic: "Afrobeat" })]),
      "mcp",
    );
    expect(vi.mocked(deps.logEvents).mock.calls[0][1]).toHaveLength(3);
  });

  it("re-uses the cache unless refresh asks", async () => {
    await build();
    const fetched = requests();
    await exploreNow({ genre: "afrobeat" }, { profileId: PROFILE, source: "cli" }, deps);
    expect(store.repo.tasteAlbums).toHaveBeenCalledTimes(1);
    await exploreNow(
      { genre: "afrobeat" },
      { profileId: PROFILE, source: "cli", refresh: true },
      deps,
    );
    expect(store.repo.tasteAlbums).toHaveBeenCalledTimes(2);
    // A refresh rebuilds from #1418's cache: nothing fetched twice.
    expect(requests()).toBe(fetched);
  });

  it("answers no_style at once and logs nothing for an empty page", async () => {
    expect(
      (await exploreNow({ genre: "my-crate" }, { profileId: PROFILE, source: "mcp" }, deps)).state,
    ).toBe("no_style");
    store.repo.tasteAlbums.mockResolvedValueOnce([]);
    const empty = await exploreNow(
      { genre: "afrobeat" },
      { profileId: PROFILE, source: "mcp" },
      deps,
    );
    expect(empty.state).toBe("no_taste");
    expect(deps.logEvents).not.toHaveBeenCalled();
  });
});

describe("pieces", () => {
  it("counts requests and refuses past the cap", async () => {
    const budget = new RequestBudget(1);
    const counted = countedDeps(discogs, budget);
    await counted.getMaster(1);
    expect(budget.remaining).toBe(0);
    expect(() => budget.take()).toThrow(RequestCapReached);
    await expect(counted.searchPage(new URLSearchParams())).rejects.toBeInstanceOf(
      RequestCapReached,
    );
  });

  it("merges a pick's master and release states", () => {
    const s = (subject: string, o: Partial<ExplorationSubjectState>): ExplorationSubjectState => ({
      subject,
      type: "master",
      id: 1,
      counts: {},
      last_kind: "shown",
      last_at: "2026-12-01T00:00:00Z",
      last_action: null,
      last_action_at: null,
      dismissed: false,
      topics: [],
      ...o,
    });
    const by = new Map([
      ["master:1", s("master:1", { counts: { shown: 2 }, last_at: "2026-12-02T00:00:00Z" })],
      [
        "release:2",
        s("release:2", {
          counts: { shown: 1, wanted: 1 },
          last_kind: "wanted",
          last_action: "wanted",
          last_action_at: "2026-12-03T00:00:00Z",
        }),
      ],
      [
        "release:3",
        s("release:3", { last_action: "passed", last_action_at: "2026-12-01T00:00:00Z" }),
      ],
    ]);
    expect(mergeStates(["master:1", "release:2", "release:3"], by)).toEqual({
      last_action: "wanted",
      shown: 3,
      last_shown_at: "2026-12-02T00:00:00Z",
    });
    const undated = new Map([
      ["master:1", s("master:1", { last_action: "passed", last_action_at: null })],
      ["release:2", s("release:2", { last_action: "already_have", last_action_at: null })],
    ]);
    expect(mergeStates(["master:1", "release:2"], undated).last_action).toBe("passed");
    expect(provisionalOrder([], DEFAULT_EXPLORE_WEIGHTS)).toEqual([]);
    expect(mergeStates(["master:9"], by)).toEqual({
      last_action: null,
      shown: 0,
      last_shown_at: null,
    });
  });

  it("builds log events with every Discogs id a pick has", () => {
    const pick = {
      master_id: 1,
      release_id: 2,
      artist_id: null,
      kind: "label" as const,
      link: { type: "label" as const, id: 7, name: "Essiebons", scope: "genre" as const },
      parts: { affinity: 1, significance: null, fit: null, novelty: 1 },
      score: 0.6,
      reason: "On Essiebons, like 3 of your records.",
    };
    expect(pickEvent("not_interested", "Afrobeat", pick)).toEqual({
      kind: "not_interested",
      topic: "Afrobeat",
      discogs_master_id: 1,
      discogs_release_id: 2,
      discogs_label_id: 7,
      evidence: {
        pick_kind: "label",
        link: pick.link,
        parts: pick.parts,
        score: 0.6,
        reason: pick.reason,
      },
    });
    expect(
      pickEvent("shown", "A", {
        ...pick,
        master_id: null,
        release_id: null,
        artist_id: 4,
        link: { ...pick.link, type: "artist" },
      }),
    ).toMatchObject({ discogs_artist_id: 4 });
    expect(shownEvents("A", [])).toEqual([]);
  });

  it("plans scene searches by favourite style, else the Discogs genre", () => {
    const scene = { country: "Ghana", decade: 1970, value: 3, records: 2 };
    expect(
      sceneQueries(
        { styles: ["Highlife", "Afrobeat", "Funk"], genres: [] },
        {
          scenes: [scene],
          styles: [
            { style: "Afrobeat", share: 0.9 },
            { style: "Highlife", share: 0.5 },
          ],
        },
      ).map((q) => q.style),
    ).toEqual(["Afrobeat", "Highlife"]);
    expect(sceneQueries({ styles: [], genres: ["Jazz"] }, { scenes: [scene], styles: [] })).toEqual(
      [{ style: null, genre: "Jazz", scene }],
    );
  });

  it("finds the release to want", async () => {
    expect(await wantReleaseFor({ release_id: 5 }, deps)).toBe(5);
    expect(await wantReleaseFor({ master_id: 101 }, deps)).toBe(1010);
    vi.mocked(discogs.getMaster).mockResolvedValueOnce({ id: 9, title: "No main" });
    await expect(
      wantReleaseFor(
        { master_id: 9 },
        {
          ...deps,
          discogs: {
            ...discogs,
            repo: fakeDiscogsExploreRepo(NOW).repo as unknown as ExploreDeps["repo"],
          },
        },
      ),
    ).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("resolves a label by name and treats an unknown one as none", async () => {
    const { dbQuery } = await import("@/lib/serverDb");
    vi.mocked(dbQuery).mockResolvedValueOnce({ rows: [] } as never);
    expect(await defaultExploreServiceDeps.resolveLabel("Nowhere", OWNER)).toBeNull();
    expect(await defaultExploreServiceDeps.resolveLabel("123", OWNER)).toBe(123);
    vi.mocked(dbQuery).mockRejectedValueOnce(new Error("db down"));
    await expect(defaultExploreServiceDeps.resolveLabel("Nowhere", OWNER)).rejects.toThrow(
      "db down",
    );
  });
});

describe("withinCap", () => {
  const ctx = (remaining: number) => ({ budget: { remaining } as never });

  it("skips a unit the cap can't pay for unless the cache serves it", async () => {
    const run = vi.fn(async () => {});
    expect(await withinCap(ctx(0), 1, async () => false, run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(await withinCap(ctx(0), 1, async () => true, run)).toBe(true);
  });

  it("stops a unit that hits the cap part way, and rethrows anything else", async () => {
    const capped = async () => {
      throw new RequestCapReached();
    };
    expect(await withinCap(ctx(5), 1, async () => false, capped)).toBe(false);
    const boom = async () => {
      throw new Error("boom");
    };
    await expect(withinCap(ctx(5), 1, async () => false, boom)).rejects.toThrow("boom");
  });
});
