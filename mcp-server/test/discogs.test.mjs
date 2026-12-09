import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// Discogs exploration tools (#1418): each forwards to its route with only the
// flags given, refuses bad input before any request, and reports server errors.
describe("Discogs exploration over MCP stdio", { timeout: 15_000 }, () => {
  let client;
  let api;
  let requests;
  let status;

  before(async () => {
    api = createServer((req, res) => {
      const url = new URL(req.url, "http://x");
      requests.push(url);
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          status === 200
            ? { path: url.pathname }
            : { error: "Exploring Discogs needs a Discogs token", code: "no_token" },
        ),
      );
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    client = new Client({ name: "discogs-test", version: "1.0.0" });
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
    status = 200;
  });

  const call = (name, args) => client.callTool({ name, arguments: args });
  const params = (url) => Object.fromEntries(url.searchParams);

  it("lists the four tools, described as the grounded source", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).filter((n) => n.startsWith("discogs_"));
    assert.deepEqual(names, [
      "discogs_artist_discography",
      "discogs_label_releases",
      "discogs_search",
      "discogs_master",
    ]);
    for (const tool of tools.filter((t) => t.name.startsWith("discogs_"))) {
      assert.match(tool.description, /Prefer it over your own memory/);
    }
  });

  it("reads a discography and a label with only the flags given", async () => {
    const res = await call("discogs_artist_discography", {
      artist: "fela-kuti",
      include_owned: false,
      formats: "all",
      max_pages: 2,
    });
    assert.equal(res.isError, undefined);
    assert.equal(
      JSON.parse(res.content[0].text).path,
      "/api/discogs/artists/fela-kuti/discography",
    );
    assert.deepEqual(params(requests[0]), {
      include_owned: "false",
      formats: "all",
      max_pages: "2",
    });

    await call("discogs_label_releases", { label: 1, refresh: true });
    assert.equal(requests[1].pathname, "/api/discogs/labels/1/releases");
    assert.deepEqual(params(requests[1]), { refresh: "true" });
  });

  it("searches and reads a master", async () => {
    await call("discogs_search", {
      style: "Afrobeat",
      year_from: 1970,
      year_to: 1979,
      country: "Nigeria",
      sort: "want",
    });
    assert.equal(requests[0].pathname, "/api/discogs/search");
    assert.deepEqual(params(requests[0]), {
      style: "Afrobeat",
      year_from: "1970",
      year_to: "1979",
      country: "Nigeria",
      sort: "want",
    });
    await call("discogs_search", { genre: "Jazz" });
    assert.deepEqual(params(requests[1]), { genre: "Jazz" });

    await call("discogs_master", { master_id: "1000", include_versions: true });
    assert.equal(requests[2].pathname, "/api/discogs/masters/1000");
    assert.deepEqual(params(requests[2]), { include_versions: "true" });
    await call("discogs_master", { master_id: "1000", refresh: false });
    assert.deepEqual(params(requests[3]), { refresh: "false" });
  });

  it("refuses bad input before any request", async () => {
    const cases = [
      ["discogs_artist_discography", {}, /artist is required/],
      ["discogs_artist_discography", { artist: "x", formats: "singles" }, /formats must be/],
      ["discogs_artist_discography", { artist: "x", include_owned: "no" }, /include_owned must be/],
      ["discogs_label_releases", { label: "x", max_pages: 1.5 }, /max_pages must be an integer/],
      ["discogs_search", { country: "UK" }, /style or genre is required/],
      ["discogs_master", { master_id: "abc" }, /master_id must be digits/],
    ];
    for (const [name, args, message] of cases) {
      const res = await call(name, args);
      assert.equal(res.isError, true, name);
      assert.match(res.content[0].text, message);
    }
    assert.equal(requests.length, 0);
  });

  it("reports the server's refusal", async () => {
    status = 409;
    const res = await call("discogs_master", { master_id: "1000" });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /needs a Discogs token/);
  });
});
