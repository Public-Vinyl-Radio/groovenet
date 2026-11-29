import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The original year (#1338): album and track reads show it, and the search
// tools forward a year range.
describe("original year over MCP stdio", { timeout: 15_000 }, () => {
  let client;
  let api;
  let responses;
  let requests;

  before(async () => {
    api = createServer((req, res) => {
      const url = new URL(req.url, "http://x");
      requests.push(url);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(responses[url.pathname] ?? {}));
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    client = new Client({ name: "album-years-test", version: "1.0.0" });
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
    if (api?.listening)
      await new Promise((resolve, reject) => api.close((err) => (err ? reject(err) : resolve())));
  });

  beforeEach(() => {
    requests = [];
    responses = {};
  });

  const call = async (name, args) =>
    (await client.callTool({ name, arguments: args })).content[0].text;

  it("lists albums by their original year and forwards a year range", async () => {
    responses["/api/albums"] = {
      hits: [
        {
          release_id: "31930465",
          friend_id: 6,
          title: "Time Out",
          artist: "B",
          year: "2024",
          original_year: 1959,
        },
        {
          release_id: "8133115",
          friend_id: 6,
          title: "Tico-Tico",
          artist: "E",
          year: "0",
          original_year: 1944,
        },
        { release_id: "9", friend_id: 6, title: "Unknown", artist: "U", year: "0" },
      ],
      estimatedTotalHits: 3,
      offset: 0,
      limit: 20,
    };
    const text = await call("search_albums", { year_min: 1940, year_max: 1962 });
    assert.match(text, /• Time Out — B \(1959\) \[31930465\]/);
    assert.match(text, /• Tico-Tico — E \(1944\) \[8133115\]/);
    assert.match(text, /• Unknown — U \[9\]/);
    const sent = requests.find((u) => u.pathname === "/api/albums");
    assert.equal(sent.searchParams.get("year_min"), "1940");
    assert.equal(sent.searchParams.get("year_max"), "1962");
  });

  it("names the pressing on an album when it differs", async () => {
    responses["/api/albums/31930465"] = {
      album: {
        release_id: "31930465",
        friend_id: 6,
        title: "Time Out",
        artist: "B",
        year: "2024",
        original_year: 1959,
      },
      tracks: [],
    };
    assert.match(
      await call("get_album", { release_id: "31930465", friend_id: 6 }),
      /Year: 1959 \(this pressing 2024\)/,
    );
  });

  it("forwards a year range on track search", async () => {
    responses["/api/tracks/search"] = {
      hits: [],
      estimatedTotalHits: 0,
      offset: 0,
      limit: 10,
      processingTimeMs: 1,
    };
    await call("search_tracks", { query: "x", year_min: 1958, year_max: 1959 });
    const sent = requests.find((u) => u.pathname === "/api/tracks/search");
    assert.equal(sent.searchParams.get("year_min"), "1958");
    assert.equal(sent.searchParams.get("year_max"), "1959");
  });
});
