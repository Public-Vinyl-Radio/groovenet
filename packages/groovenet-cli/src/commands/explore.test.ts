import { Command, InvalidArgumentError } from "commander";
import chalk from "chalk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ExplorationEvent,
  ExplorePick,
  ExploreResponse,
  GroovenetClient,
} from "@groovenet/client";
import {
  addExploreCommands,
  eventFromFlags,
  formatEvent,
  formatExplore,
  formatHistory,
  runExploreGenre,
  formatTopics,
  idOption,
  kindOption,
  kindsOption,
  runHistory,
  runLog,
  runTopics,
  sinceOption,
  subjectText,
} from "./explore.js";

chalk.level = 0;

const event: ExplorationEvent = {
  id: 1,
  profile_id: "owner",
  friend_id: 6,
  created_at: "2026-12-09T10:15:00.000Z",
  topic: "Afrobeat",
  source: "mcp",
  kind: "passed",
  discogs_master_id: 12,
  discogs_release_id: 34,
  discogs_artist_id: null,
  discogs_label_id: null,
  release_id: null,
  evidence: null,
};

describe("explore option parsing (#1437)", () => {
  it("accepts known kinds, alone or comma-separated", () => {
    expect(kindOption("not_interested")).toBe("not_interested");
    expect(() => kindOption("liked")).toThrow(InvalidArgumentError);
    expect(kindsOption("passed, wanted,")).toEqual(["passed", "wanted"]);
  });

  it("accepts Discogs ids only", () => {
    expect(idOption(" 123 ")).toBe(123);
    for (const bad of ["0", "abc", "-1", "1.5"]) expect(() => idOption(bad)).toThrow();
  });

  it("reads since as a span, a date or an ISO time", () => {
    const now = () => new Date("2026-12-09T12:00:00Z");
    expect(sinceOption("7d", now)).toBe("2026-12-02T12:00:00.000Z");
    expect(sinceOption("12h", now)).toBe("2026-12-09T00:00:00.000Z");
    expect(sinceOption("2026-12-01")).toBe("2026-12-01T00:00:00.000Z");
    expect(sinceOption("2026-12-01T05:00:00+01:00")).toBe("2026-12-01T04:00:00.000Z");
    expect(sinceOption("1d").length).toBeGreaterThan(0);
    for (const bad of ["yesterday", "2026-13-45", "12"]) {
      expect(() => sinceOption(bad)).toThrow(InvalidArgumentError);
    }
  });
});

describe("explore formatting (#1437)", () => {
  it("names the subjects", () => {
    expect(subjectText(event)).toBe("master 12 · release 34");
    expect(subjectText({ discogs_artist_id: 5, discogs_label_id: 6 })).toBe("artist 5 · label 6");
    expect(subjectText({})).toBe("");
  });

  it("renders an event, a note and an empty history", () => {
    expect(formatEvent(event)).toBe(
      "2026-12-09 10:15  passed         master 12 · release 34 [Afrobeat] mcp",
    );
    const note = {
      ...event,
      kind: "note" as const,
      topic: null,
      discogs_master_id: null,
      discogs_release_id: null,
      evidence: { note: "try Ghana" },
    };
    expect(formatEvent(note)).toBe('2026-12-09 10:15  note           — mcp  "try Ghana"');
    expect(formatHistory([])).toEqual(["Nothing logged yet."]);
    expect(formatHistory([event])).toHaveLength(1);
  });

  it("renders topics", () => {
    expect(formatTopics([])).toEqual(["No topics explored yet."]);
    expect(
      formatTopics([
        {
          topic: "Afrobeat",
          counts: { shown: 4, passed: 1 },
          total: 5,
          first_at: "2026-12-01T00:00:00.000Z",
          last_at: "2026-12-09T00:00:00.000Z",
        },
      ]),
    ).toEqual(["Afrobeat  4 shown, 1 passed  last 2026-12-09"]);
  });
});

describe("explore runs (#1437)", () => {
  const io = { log: vi.fn(), write: vi.fn() };
  beforeEach(() => vi.clearAllMocks());

  it("builds one event from the flags and refuses one with nothing to name", () => {
    expect(
      eventFromFlags("passed", {
        topic: "Afrobeat",
        master: 1,
        release: 2,
        artist: 3,
        label: 4,
        note: "too smooth",
      }),
    ).toEqual({
      kind: "passed",
      topic: "Afrobeat",
      discogs_master_id: 1,
      discogs_release_id: 2,
      discogs_artist_id: 3,
      discogs_label_id: 4,
      note: "too smooth",
    });
    expect(() => eventFromFlags("passed", { topic: "x" })).toThrow(/--master/);
    expect(() => eventFromFlags("note", {})).toThrow(/--note/);
    expect(eventFromFlags("note", { note: "x" })).toEqual({ kind: "note", note: "x" });
  });

  it("logs, in text and JSON", async () => {
    const client = { logExplorations: vi.fn(async () => ({ logged: 1 })) };
    await runLog(client, "passed", { master: 12 }, io);
    expect(client.logExplorations).toHaveBeenCalledWith([
      { kind: "passed", discogs_master_id: 12 },
    ]);
    expect(io.log).toHaveBeenCalledWith("Logged passed for master 12.");
    await runLog(client, "note", { note: "x" }, io);
    expect(io.log).toHaveBeenLastCalledWith("Logged note.");
    await runLog(client, "note", { note: "x", json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual({ logged: 1 });
  });

  it("reads history with only the filters given", async () => {
    const client = { getExplorations: vi.fn(async () => ({ events: [event] })) };
    await runHistory(client, {}, io);
    expect(client.getExplorations).toHaveBeenCalledWith({});
    expect(io.log).toHaveBeenCalledTimes(1);
    await runHistory(
      client,
      {
        topic: "Afrobeat",
        kind: ["passed"],
        since: "2026-12-01T00:00:00.000Z",
        limit: 5,
        json: true,
      },
      io,
    );
    expect(client.getExplorations).toHaveBeenLastCalledWith({
      topic: "Afrobeat",
      kind: ["passed"],
      since: "2026-12-01T00:00:00.000Z",
      limit: 5,
    });
    expect(JSON.parse(io.write.mock.calls[0][0]).events).toHaveLength(1);
  });

  it("reads topics, in text and JSON", async () => {
    const client = { getExplorationTopics: vi.fn(async () => ({ topics: [] })) };
    await runTopics(client, {}, io);
    expect(io.log).toHaveBeenCalledWith("No topics explored yet.");
    await runTopics(client, { json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual({ topics: [] });
  });
});

describe("groovenet explore wiring (#1437)", () => {
  const client = {
    logExplorations: vi.fn(async () => ({ logged: 1 })),
    getExplorations: vi.fn(async () => ({ events: [] })),
    getExplorationTopics: vi.fn(async () => ({ topics: [] })),
    exploreGenre: vi.fn(async () => explored),
  };
  let program: Command;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    program = new Command().exitOverride();
    addExploreCommands(program, () => client as unknown as GroovenetClient);
    process.exitCode = undefined;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = undefined;
  });

  const run = (...args: string[]) => program.parseAsync(["node", "groovenet", "explore", ...args]);

  it("logs, reads history and topics", async () => {
    await run("log", "not_interested", "--master", "12", "--topic", "Afrobeat");
    expect(client.logExplorations).toHaveBeenCalledWith([
      { kind: "not_interested", topic: "Afrobeat", discogs_master_id: 12 },
    ]);
    await run("history", "--kind", "passed,wanted", "--since", "2026-12-01", "--limit", "3");
    expect(client.getExplorations).toHaveBeenCalledWith({
      kind: ["passed", "wanted"],
      since: "2026-12-01T00:00:00.000Z",
      limit: 3,
    });
    await run("topics", "--json");
    expect(client.getExplorationTopics).toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
  });

  it("explores a genre or a style (#1438)", async () => {
    await run("genre", "afrobeat", "--limit", "5", "--refresh");
    expect(client.exploreGenre).toHaveBeenCalledWith(
      { genre: "afrobeat" },
      { refresh: true, limit: 5 },
    );
    await run("genre", "Afrobeat", "--style", "--offset", "24", "--json");
    expect(client.exploreGenre).toHaveBeenLastCalledWith({ style: "Afrobeat" }, { offset: 24 });
    expect(process.exitCode).toBeUndefined();
  });

  it("reports a bad kind, a missing subject and a server error as exit code 1", async () => {
    await run("log", "liked", "--master", "1");
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
    await run("log", "passed");
    expect(process.exitCode).toBe(1);
    expect(client.logExplorations).not.toHaveBeenCalled();
    process.exitCode = undefined;
    client.getExplorationTopics.mockRejectedValueOnce("plain");
    await run("topics");
    expect(process.exitCode).toBe(1);
  });
});

const pick: ExplorePick = {
  subject: "master:101",
  master_id: 101,
  release_id: 1010,
  title: "My Love And Music",
  artist: "Ebo Taylor",
  artist_id: 10,
  year: 1976,
  styles: ["Afrobeat", "Highlife"],
  label: "Essiebons",
  thumb: null,
  community: { have: 90, want: 900 },
  kind: "artist",
  link: { type: "artist", id: 10, name: "Ebo Taylor", scope: "genre" },
  reason: "You own 2 Ebo Taylor records. This is the most-wanted one you don't have.",
  evidence: {},
  parts: { affinity: 1, significance: 1, fit: 1, novelty: 0 },
  score: 0.9,
  discogs_url: "https://www.discogs.com/master/101",
};

const explored: ExploreResponse = {
  topic: "Afrobeat",
  genre: { id: "g", slug: "afrobeat", name: "Afrobeat" },
  styles: ["Afrobeat"],
  state: "ready",
  picks: [
    pick,
    { ...pick, subject: "release:5", master_id: null, year: null, styles: [], kind: "scene" },
  ],
  total: 5,
  offset: 0,
  limit: 2,
  has_more: true,
  excluded: { owned: 1, wanted: 0, passed: 0, dismissed: 0, already_have: 0, ignored: 0 },
  build: {
    built_at: "2026-12-09T12:00:00.000Z",
    requests: 40,
    request_cap: 60,
    skipped: { artists: 0, labels: 2, people: 0, scene: 0, masters: 0 },
    complete: false,
    candidates: 30,
  },
  building: null,
  weights: { affinity: 0.4, significance: 0.3, fit: 0.2, novelty: 0.1 },
};

describe("explore genre (#1438)", () => {
  it("formats picks with their reason, kind and what the cap left", () => {
    expect(formatExplore(explored)).toEqual([
      "Afrobeat  Afrobeat",
      "Built 2026-12-09 12:00 · 40/60 Discogs requests · left for the next refresh: 2 labels",
      "  1. Ebo Taylor — My Love And Music (1976)  [Artist you like]  score 0.90  Afrobeat, Highlife",
      "     You own 2 Ebo Taylor records. This is the most-wanted one you don't have.",
      "     https://www.discogs.com/master/101",
      "  2. Ebo Taylor — My Love And Music  [Scene]  score 0.90",
      "     You own 2 Ebo Taylor records. This is the most-wanted one you don't have.",
      "     https://www.discogs.com/master/101",
      "3 more: --offset 2",
    ]);
  });

  it("says why there is nothing to show", () => {
    const base = { ...explored, build: null, picks: [], has_more: false };
    expect(formatExplore({ ...base, state: "no_style" }).at(-1)).toMatch(/Discogs style/);
    expect(formatExplore({ ...base, state: "no_taste" }).at(-1)).toMatch(/Own or rate/);
    expect(formatExplore({ ...base, state: "not_built" }).at(-1)).toMatch(/--refresh/);
    expect(formatExplore(base).at(-1)).toMatch(/No picks left/);
    expect(formatExplore({ ...explored, has_more: false }).at(-1)).toBe(
      "     https://www.discogs.com/master/101",
    );
    const complete = {
      ...explored.build!,
      built_at: null,
      skipped: { ...explored.build!.skipped, labels: 0 },
    };
    expect(formatExplore({ ...base, build: complete })[1]).toBe("Built — · 40/60 Discogs requests");
  });

  it("prints JSON or lines", async () => {
    const io = { log: vi.fn(), write: vi.fn() };
    const client = { exploreGenre: vi.fn(async () => explored) };
    await runExploreGenre(client, "afrobeat", { json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual(explored);
    await runExploreGenre(client, "afrobeat", {}, io);
    expect(io.log).toHaveBeenCalledWith("Afrobeat  Afrobeat");
  });
});
