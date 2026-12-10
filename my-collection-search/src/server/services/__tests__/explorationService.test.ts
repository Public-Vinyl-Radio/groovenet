import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findIdByUsername: vi.fn(),
  getHouseholdOwner: vi.fn(),
}));
vi.mock("@/lib/serverDb", () => ({ dbQuery: vi.fn(), dbPool: {} }));
vi.mock("@/server/repositories/friendRepository", () => ({
  friendRepository: { findIdByUsername: mocks.findIdByUsername },
}));
vi.mock("@/server/auth/currentUser", () => ({ getHouseholdOwner: mocks.getHouseholdOwner }));

import type { SubjectKindRow, TopicKindRow } from "@/server/repositories/explorationRepository";
import {
  defaultExplorationDeps,
  explorationDismissedLookup,
  explorationSubjects,
  explorationTopics,
  listExplorations,
  logExplorationSafely,
  logExplorations,
  sourceFor,
  summariseSubjects,
  summariseTopics,
  toRow,
  type ExplorationDeps,
} from "../explorationService";

const at = (iso: string) => new Date(iso);

function makeDeps(over: Partial<ExplorationDeps> = {}): ExplorationDeps {
  return {
    repo: {
      insert: vi.fn(async (rows: unknown[]) => rows.length),
      list: vi.fn(async () => []),
      topicKinds: vi.fn(async () => []),
      subjectKinds: vi.fn(async () => []),
    },
    ownerFriendId: async () => 6,
    ownerProfileId: async () => "owner",
    logError: vi.fn(),
    ...over,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("sourceFor (#1437)", () => {
  const req = (client?: string) =>
    new Request("http://app", { headers: client ? { "X-Groovenet-Client": client } : {} });

  it("takes the caller's source, then the calling client, then the fallback", () => {
    expect(sourceFor("wantlist", req("cli"), "album_page")).toBe("wantlist");
    expect(sourceFor(undefined, req(" MCP "), "album_page")).toBe("mcp");
    expect(sourceFor(undefined, req("cli"), "album_page")).toBe("cli");
    expect(sourceFor(undefined, req("worker"), "album_page")).toBe("album_page");
    expect(sourceFor(undefined, req(), "genre_explore")).toBe("genre_explore");
    expect(sourceFor(undefined, undefined, "genre_explore")).toBe("genre_explore");
  });
});

describe("toRow (#1437)", () => {
  const ctx = { profileId: "p", friendId: 6, source: "cli" as const };

  it("fills every column, and keeps an event's own source", () => {
    expect(
      toRow({ kind: "shown", discogs_master_id: 1, topic: " Jazz ", source: "mcp" }, ctx),
    ).toEqual({
      profile_id: "p",
      friend_id: 6,
      topic: "Jazz",
      source: "mcp",
      kind: "shown",
      discogs_master_id: 1,
      discogs_release_id: null,
      discogs_artist_id: null,
      discogs_label_id: null,
      release_id: null,
      evidence: null,
    });
  });

  it("puts a note into the evidence beside anything already there", () => {
    expect(toRow({ kind: "note", note: "try Ghana", evidence: { a: 1 } }, ctx).evidence).toEqual({
      a: 1,
      note: "try Ghana",
    });
    expect(toRow({ kind: "note", note: "x" }, ctx).evidence).toEqual({ note: "x" });
    const row = toRow(
      { kind: "viewed", discogs_release_id: 2, evidence: { r: 1 } },
      {
        ...ctx,
        releaseId: "2",
      },
    );
    expect(row).toMatchObject({ evidence: { r: 1 }, release_id: "2", source: "cli", topic: null });
  });
});

describe("logging (#1437)", () => {
  it("logs a batch against the owner's library", async () => {
    const deps = makeDeps();
    const n = await logExplorations(
      "p",
      [
        { kind: "shown", discogs_master_id: 1 },
        { kind: "shown", discogs_master_id: 2 },
      ],
      "genre_explore",
      deps,
    );
    expect(n).toBe(2);
    expect(deps.repo.insert).toHaveBeenCalledWith([
      expect.objectContaining({ profile_id: "p", friend_id: 6, discogs_master_id: 1 }),
      expect.objectContaining({ discogs_master_id: 2, source: "genre_explore" }),
    ]);
  });

  it("logs one event safely, for the owner profile when none is given", async () => {
    const deps = makeDeps();
    expect(
      await logExplorationSafely(
        { kind: "wanted", discogs_release_id: 9 },
        { source: "album_page", releaseId: "9" },
        deps,
      ),
    ).toBe(true);
    expect(deps.repo.insert).toHaveBeenCalledWith([
      expect.objectContaining({ profile_id: "owner", release_id: "9", kind: "wanted" }),
    ]);
    await logExplorationSafely(
      { kind: "wanted", discogs_release_id: 9 },
      { profileId: "p2", source: "cli" },
      deps,
    );
    expect(deps.repo.insert).toHaveBeenLastCalledWith([
      expect.objectContaining({ profile_id: "p2", release_id: null }),
    ]);
  });

  it("never throws: a failed insert or a missing profile is logged and reported as false", async () => {
    const failing = makeDeps({
      repo: { ...makeDeps().repo, insert: vi.fn(async () => Promise.reject(new Error("db"))) },
    });
    expect(
      await logExplorationSafely(
        { kind: "wanted", discogs_release_id: 9 },
        { source: "cli" },
        failing,
      ),
    ).toBe(false);
    expect(failing.logError).toHaveBeenCalledWith(
      "could not log a wanted event",
      expect.any(Error),
    );
    const nobody = makeDeps({ ownerProfileId: async () => null });
    expect(
      await logExplorationSafely(
        { kind: "unwanted", discogs_release_id: 9 },
        { source: "cli" },
        nobody,
      ),
    ).toBe(false);
    expect(nobody.repo.insert).not.toHaveBeenCalled();
  });

  it("lists with a default limit of 50", async () => {
    const deps = makeDeps();
    await listExplorations("p", { topic: "Jazz", kind: ["passed"] }, deps);
    expect(deps.repo.list).toHaveBeenCalledWith("p", {
      topic: "Jazz",
      kinds: ["passed"],
      since: undefined,
      limit: 50,
    });
    await listExplorations("p", { limit: 5, since: "2026-12-01T00:00:00Z" }, deps);
    expect(deps.repo.list).toHaveBeenLastCalledWith("p", {
      topic: undefined,
      kinds: undefined,
      since: "2026-12-01T00:00:00Z",
      limit: 5,
    });
  });
});

describe("summariseTopics (#1437)", () => {
  it("adds up kinds per topic, most recently active first", () => {
    const rows: TopicKindRow[] = [
      { topic: "Jazz", kind: "shown", n: 2, first_at: at("2026-12-01"), last_at: at("2026-12-02") },
      {
        topic: "Afrobeat",
        kind: "shown",
        n: 5,
        first_at: at("2026-12-03"),
        last_at: at("2026-12-05"),
      },
      {
        topic: "Afrobeat",
        kind: "passed",
        n: 1,
        first_at: at("2026-12-04"),
        last_at: at("2026-12-08"),
      },
      {
        topic: "Cumbia",
        kind: "note",
        n: 1,
        first_at: at("2026-12-02"),
        last_at: at("2026-12-02"),
      },
    ];
    expect(summariseTopics(rows)).toEqual([
      {
        topic: "Afrobeat",
        counts: { shown: 5, passed: 1 },
        total: 6,
        first_at: "2026-12-03T00:00:00.000Z",
        last_at: "2026-12-08T00:00:00.000Z",
      },
      expect.objectContaining({ topic: "Cumbia", total: 1 }),
      expect.objectContaining({ topic: "Jazz", counts: { shown: 2 } }),
    ]);
    expect(summariseTopics([])).toEqual([]);
  });

  it("reads through the repository", async () => {
    const deps = makeDeps();
    expect(await explorationTopics("p", deps)).toEqual([]);
    expect(deps.repo.topicKinds).toHaveBeenCalledWith("p");
  });
});

describe("summariseSubjects (#1437)", () => {
  const row = (over: Partial<SubjectKindRow>): SubjectKindRow => ({
    type: "master",
    id: 1,
    kind: "shown",
    topic: null,
    n: 1,
    last_at: at("2026-12-01"),
    ...over,
  });

  it("tells shown-and-never-acted-on apart from passed", () => {
    const rows = [
      row({ id: 1, n: 4, topic: "Afrobeat", last_at: at("2026-12-04") }),
      row({ id: 2, n: 2, topic: "Afrobeat", last_at: at("2026-12-02") }),
      row({ id: 2, kind: "passed", topic: "afrobeat ", last_at: at("2026-12-03") }),
    ];
    const [shown, passed] = summariseSubjects(
      [
        { type: "master", id: 1 },
        { type: "master", id: 2 },
        { type: "master", id: 3 },
      ],
      rows,
    );
    expect(shown).toEqual({
      subject: "master:1",
      type: "master",
      id: 1,
      counts: { shown: 4 },
      last_kind: "shown",
      last_at: "2026-12-04T00:00:00.000Z",
      last_action: null,
      last_action_at: null,
      dismissed: false,
      topics: ["Afrobeat"],
    });
    expect(passed).toMatchObject({
      counts: { shown: 2, passed: 1 },
      last_kind: "passed",
      last_action: "passed",
      dismissed: true,
      // One topic, under its latest spelling.
      topics: ["afrobeat "],
    });
  });

  it("lets a later want override a pass, and keeps types apart", () => {
    const rows = [
      row({ type: "release", id: 5, kind: "passed", last_at: at("2026-12-01") }),
      row({ type: "release", id: 5, kind: "wanted", topic: "Jazz", last_at: at("2026-12-02") }),
      row({ type: "release", id: 5, kind: "note", topic: "Funk", last_at: at("2026-12-03") }),
      // An older spelling of a topic already seen doesn't replace the newer one.
      row({ type: "release", id: 5, kind: "shown", topic: "jazz", last_at: at("2026-11-01") }),
      row({ type: "master", id: 5, kind: "not_interested" }),
    ];
    const [release, master] = summariseSubjects(
      [
        { type: "release", id: 5 },
        { type: "master", id: 5 },
      ],
      rows,
    );
    expect(release).toMatchObject({
      last_kind: "note",
      last_action: "wanted",
      last_action_at: "2026-12-02T00:00:00.000Z",
      dismissed: false,
      topics: ["Funk", "Jazz"],
    });
    expect(master).toMatchObject({ last_action: "not_interested", dismissed: true, topics: [] });
  });

  it("reads each subject once through the repository", async () => {
    const deps = makeDeps({
      repo: {
        ...makeDeps().repo,
        subjectKinds: vi.fn(async () => [row({ kind: "unwanted" })]),
      },
    });
    const states = await explorationSubjects("p", ["master:1", "master:1", "label:2"], deps);
    expect(deps.repo.subjectKinds).toHaveBeenCalledWith("p", [
      { type: "master", id: 1 },
      { type: "label", id: 2 },
    ]);
    expect(states).toEqual([expect.objectContaining({ subject: "master:1", dismissed: true })]);
  });
});

describe("explorationDismissedLookup (#1437)", () => {
  it("returns the owner's dismissed subjects as kind:id keys", async () => {
    const deps = makeDeps({
      repo: {
        ...makeDeps().repo,
        subjectKinds: vi.fn(async () => [
          {
            type: "master" as const,
            id: 1,
            kind: "passed" as const,
            topic: null,
            n: 1,
            last_at: at("2026-12-01"),
          },
          {
            type: "master" as const,
            id: 2,
            kind: "shown" as const,
            topic: null,
            n: 1,
            last_at: at("2026-12-01"),
          },
        ]),
      },
    });
    const lookup = explorationDismissedLookup(deps);
    expect(
      await lookup(
        [
          { kind: "master", id: 1 },
          { kind: "master", id: 2 },
        ],
        6,
      ),
    ).toEqual(new Set(["master:1"]));
    expect(deps.repo.subjectKinds).toHaveBeenCalledWith("owner", [
      { type: "master", id: 1 },
      { type: "master", id: 2 },
    ]);
  });

  it("asks nothing for no subjects or no owner profile", async () => {
    const deps = makeDeps({ ownerProfileId: async () => null });
    expect(await explorationDismissedLookup(deps)([], 6)).toEqual(new Set());
    expect(await explorationDismissedLookup(deps)([{ kind: "label", id: 1 }], 6)).toEqual(
      new Set(),
    );
    expect(deps.repo.subjectKinds).not.toHaveBeenCalled();
  });
});

describe("default deps (#1437)", () => {
  it("find the owner's library and profile", async () => {
    vi.stubEnv("DISCOGS_USERNAME", " dj ");
    mocks.findIdByUsername.mockResolvedValue(6);
    expect(await defaultExplorationDeps.ownerFriendId()).toBe(6);
    expect(mocks.findIdByUsername).toHaveBeenCalledWith("dj");
    vi.stubEnv("DISCOGS_USERNAME", "");
    expect(await defaultExplorationDeps.ownerFriendId()).toBeNull();
    vi.unstubAllEnvs();
    mocks.getHouseholdOwner.mockResolvedValue({ id: "owner" });
    expect(await defaultExplorationDeps.ownerProfileId()).toBe("owner");
    mocks.getHouseholdOwner.mockResolvedValue(null);
    expect(await defaultExplorationDeps.ownerProfileId()).toBeNull();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    defaultExplorationDeps.logError("boom", "x");
    expect(error).toHaveBeenCalledWith("[explorations] boom", "x");
  });
});
