import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  eventsFromArgs,
  subjectLabel,
  summariseEvents,
  summariseExplore,
} from "../build/explorations.js";

const ev = (over) => ({
  id: 1,
  profile_id: "owner",
  friend_id: 6,
  created_at: "2026-12-09T10:00:00.000Z",
  topic: "Afrobeat",
  source: "mcp",
  kind: "shown",
  discogs_master_id: null,
  discogs_release_id: null,
  discogs_artist_id: null,
  discogs_label_id: null,
  release_id: null,
  evidence: null,
  ...over,
});

const pick = (over = {}) => ({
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
  ...over,
});

const explored = (over = {}) => ({
  topic: "Afrobeat",
  genre: null,
  styles: ["Afrobeat"],
  state: "ready",
  picks: [pick()],
  total: 1,
  offset: 0,
  limit: 12,
  has_more: false,
  excluded: { owned: 2, wanted: 0, passed: 0, dismissed: 1, already_have: 0, ignored: 0 },
  build: {
    built_at: null,
    requests: 10,
    request_cap: 60,
    skipped: {},
    complete: true,
    candidates: 3,
  },
  building: null,
  weights: { affinity: 0.4, significance: 0.3, fit: 0.2, novelty: 0.1 },
  ...over,
});

// Explore on genre pages, as an MCP tool (#1438).
describe("explore_genre summary", () => {
  it("lists each pick with its reason and the ids to want it by", () => {
    assert.equal(
      summariseExplore(explored()),
      [
        'Explore "Afrobeat" (Discogs styles: Afrobeat): picks 1–1 of 1 (left out: 2 owned, 1 dismissed).',
        "",
        "- Ebo Taylor — My Love And Music (1976) [artist; score 0.90]",
        "  You own 2 Ebo Taylor records. This is the most-wanted one you don't have.",
        "  Afrobeat, Highlife · Essiebons · release_id 1010, master_id 101",
        "  https://www.discogs.com/master/101",
      ].join("\n"),
    );
  });

  it("says when the cap stopped the build, when more remain, and when nothing is left", () => {
    const partial = summariseExplore(
      explored({
        has_more: true,
        total: 30,
        excluded: { owned: 0 },
        build: { requests: 60, request_cap: 60, complete: false },
        picks: [pick({ year: null, release_id: null, master_id: null, styles: [], label: null })],
      }),
    );
    assert.match(partial, /picks 1–1 of 30\.\n/);
    assert.match(partial, /request cap \(60\/60\); refresh continues it/);
    assert.match(partial, /- Ebo Taylor — My Love And Music \[artist/);
    assert.match(partial, /More: offset 1\./);
    assert.match(summariseExplore(explored({ picks: [], build: null })), /No picks left/);
  });

  it("explains each empty state", () => {
    assert.match(
      summariseExplore(explored({ state: "no_style", styles: [] })),
      /styles: none\): This genre has no Discogs style/,
    );
    assert.match(summariseExplore(explored({ state: "no_taste" })), /too few records/);
    assert.match(summariseExplore(explored({ state: "not_built" })), /refresh: true/);
  });
});

// The exploration log tools (#1437).
describe("exploration log helpers", () => {
  it("builds one event per subject, or one bare note", () => {
    assert.deepEqual(
      eventsFromArgs({
        kind: "passed",
        topic: " Afrobeat ",
        reason: "same label",
        note: "too smooth",
        subjects: [{ master_id: 12 }, { release_id: "34", label_id: 5 }],
      }),
      [
        {
          kind: "passed",
          topic: "Afrobeat",
          note: "too smooth",
          evidence: { reason: "same label" },
          discogs_master_id: 12,
        },
        {
          kind: "passed",
          topic: "Afrobeat",
          note: "too smooth",
          evidence: { reason: "same label" },
          discogs_release_id: 34,
          discogs_label_id: 5,
        },
      ],
    );
    assert.deepEqual(eventsFromArgs({ kind: "note", note: "try Ghana" }), [
      { kind: "note", note: "try Ghana" },
    ]);
  });

  it("refuses what the server would refuse, before any request", () => {
    assert.throws(() => eventsFromArgs({ kind: "liked" }), /kind must be one of/);
    assert.throws(() => eventsFromArgs({ kind: "passed" }), /at least one subject/);
    assert.throws(() => eventsFromArgs({ kind: "note" }), /needs its text/);
    assert.throws(() => eventsFromArgs({ kind: "shown", subjects: "x" }), /must be a list/);
    assert.throws(() => eventsFromArgs({ kind: "shown", subjects: [{}] }), /needs a master_id/);
    assert.throws(() => eventsFromArgs({ kind: "shown", subjects: [null] }), /needs a master_id/);
    assert.throws(
      () => eventsFromArgs({ kind: "shown", subjects: [{ master_id: -1 }] }),
      /must be a Discogs id/,
    );
    assert.throws(() => eventsFromArgs({ kind: "note", note: 5 }), /must be text/);
  });

  it("labels every subject an event names", () => {
    assert.equal(
      subjectLabel(
        ev({
          discogs_master_id: 1,
          discogs_release_id: 2,
          discogs_artist_id: 3,
          discogs_label_id: 4,
        }),
      ),
      "master 1 · release 2 · artist 3 · label 4",
    );
    assert.equal(subjectLabel(ev({})), "");
  });

  it("summarises per subject: the latest decision, exposure and notes", () => {
    const text = summariseEvents(
      [
        ev({
          kind: "passed",
          discogs_master_id: 12,
          created_at: "2026-12-09T10:00:00.000Z",
          evidence: { note: "too smooth" },
        }),
        ev({ kind: "wanted", discogs_master_id: 12, created_at: "2026-12-08T10:00:00.000Z" }),
        ev({ kind: "shown", discogs_master_id: 12 }),
        ev({ kind: "shown", discogs_master_id: 12 }),
        ev({ kind: "viewed", discogs_master_id: 12 }),
        ev({ kind: "shown", discogs_master_id: 99 }),
        ev({
          kind: "note",
          evidence: { note: "go to Ghana next" },
          created_at: "2026-12-07T00:00:00.000Z",
        }),
      ],
      "Afrobeat",
    );
    assert.match(text, /^Dig "Afrobeat": 7 event\(s\), 2 record/);
    assert.match(text, /- master 12: PASSED 2026-12-09; shown ×2, viewed ×1 — "too smooth"/);
    assert.match(text, /- master 99: no decision yet; shown ×1/);
    assert.match(text, /Notes:\n- 2026-12-07: go to Ghana next/);
    assert.match(text, /Don't suggest records marked PASSED/);
  });

  it("names topics in recent activity, and says when nothing is logged", () => {
    const text = summariseEvents([
      ev({ kind: "not_interested", discogs_label_id: 3 }),
      ev({ kind: "note", topic: "Jazz", evidence: { note: "x" } }),
      ev({ kind: "shown", topic: null, discogs_artist_id: 4 }),
    ]);
    assert.match(text, /^Recent exploration activity/);
    assert.match(text, /- label 3: NOT_INTERESTED 2026-12-09 \[Afrobeat\]/);
    assert.match(text, /- artist 4: no decision yet; shown ×1$/m);
    assert.match(text, /\[Jazz\]: x/);
    assert.match(summariseEvents([], "Afrobeat"), /fresh dig/);
    assert.equal(summariseEvents([]), "Recent exploration activity: nothing logged yet.");
  });
});

describe("exploration tools over MCP stdio", { timeout: 15_000 }, () => {
  let client;
  let api;
  let requests;
  let responses;

  before(async () => {
    api = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        requests.push({
          method: req.method,
          url: req.url,
          client: req.headers["x-groovenet-client"],
          body: body ? JSON.parse(body) : undefined,
        });
        const path = new URL(req.url, "http://x").pathname;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(responses[`${req.method} ${path}`] ?? {}));
      });
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    client = new Client({ name: "explorations-test", version: "1.0.0" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL("../build/index.js", import.meta.url))],
        env: {
          ...process.env,
          API_BASE: `http://127.0.0.1:${api.address().port}/api`,
          API_KEY: "",
          DEFAULT_FRIEND_ID: "6",
        },
        stderr: "pipe",
      }),
    );
  });

  after(async () => {
    await client?.close();
    if (api?.listening) await new Promise((resolve) => api.close(resolve));
  });

  beforeEach(() => {
    requests = [];
    responses = {};
  });

  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const text = (result) => result.content[0].text;

  it("lists the tools, telling a model to read the log first", async () => {
    const { tools } = await client.listTools();
    const get = tools.find((t) => t.name === "get_explorations");
    assert.match(get.description, /call this FIRST when starting or resuming a dig/);
    assert.ok(tools.find((t) => t.name === "get_exploration_topics"));
    assert.deepEqual(tools.find((t) => t.name === "log_exploration").inputSchema.required, [
      "kind",
    ]);
    const add = tools.find((t) => t.name === "add_to_wantlist");
    assert.ok(add.inputSchema.properties.topic);
  });

  it("logs events as the MCP client", async () => {
    responses["POST /api/explorations/events"] = { logged: 2 };
    const result = await call("log_exploration", {
      kind: "shown",
      topic: "Afrobeat",
      subjects: [{ master_id: 1 }, { master_id: 2 }],
    });
    assert.equal(text(result), "✓ Logged 2 shown event(s).");
    assert.equal(requests[0].client, "mcp");
    assert.deepEqual(requests[0].body.events, [
      { kind: "shown", topic: "Afrobeat", discogs_master_id: 1 },
      { kind: "shown", topic: "Afrobeat", discogs_master_id: 2 },
    ]);
    const bad = await call("log_exploration", { kind: "passed" });
    assert.equal(bad.isError, true);
    assert.equal(requests.length, 1);
  });

  it("reads a dig summarised per subject, with only the filters given", async () => {
    responses["GET /api/explorations"] = {
      events: [ev({ kind: "passed", discogs_master_id: 12 })],
    };
    let result = await call("get_explorations", { topic: "Afrobeat" });
    assert.match(text(result), /master 12: PASSED/);
    assert.equal(requests[0].url, "/api/explorations?topic=Afrobeat&limit=200");
    result = await call("get_explorations", {
      kind: ["passed", "wanted"],
      since: "2026-12-01T00:00:00Z",
      limit: 10,
    });
    assert.equal(
      requests[1].url,
      "/api/explorations?kind=passed,wanted&since=2026-12-01T00:00:00Z&limit=10",
    );
    await call("get_explorations", { kind: "passed" });
    assert.match(requests[2].url, /kind=passed&/);
    for (const args of [{ limit: 0 }, { limit: 501 }, { kind: ["liked"] }]) {
      assert.equal((await call("get_explorations", args)).isError, true);
    }
    assert.equal(requests.length, 3);
  });

  it("explores a genre, waiting for the build, as the MCP client (#1438)", async () => {
    responses["POST /api/explore"] = explored();
    const result = await call("explore_genre", { genre: "afrobeat" });
    assert.match(text(result), /Ebo Taylor — My Love And Music/);
    assert.equal(requests[0].client, "mcp");
    assert.deepEqual(requests[0].body, { genre: "afrobeat", wait: true, limit: 12 });
    await call("explore_genre", { style: "Highlife", limit: 5, offset: 5, refresh: true });
    assert.deepEqual(requests[1].body, {
      style: "Highlife",
      wait: true,
      refresh: true,
      limit: 5,
      offset: 5,
    });
    for (const args of [
      {},
      { genre: "a", style: "b" },
      { genre: "a", limit: 0 },
      { genre: "a", offset: "x" },
    ]) {
      assert.equal((await call("explore_genre", args)).isError, true);
    }
    assert.equal(requests.length, 2);
  });

  it("lists topics", async () => {
    responses["GET /api/explorations/topics"] = { topics: [] };
    assert.equal(text(await call("get_exploration_topics")), "No digs explored yet.");
    responses["GET /api/explorations/topics"] = {
      topics: [
        {
          topic: "Afrobeat",
          counts: { shown: 4, passed: 1 },
          total: 5,
          first_at: "2026-12-01T00:00:00.000Z",
          last_at: "2026-12-09T00:00:00.000Z",
        },
      ],
    };
    assert.equal(
      text(await call("get_exploration_topics")),
      "- Afrobeat: 4 shown, 1 passed (last active 2026-12-09)",
    );
  });
});
