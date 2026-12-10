import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The Bandcamp discography tool (#1430): forwards to its route with only the
// arguments given, refuses bad input before any request, reports server errors.
describe("Bandcamp discography over MCP stdio", { timeout: 15_000 }, () => {
  let client;
  let api;
  let requests;
  let status;

  before(async () => {
    api = createServer((req, res) => {
      const url = new URL(req.url, "http://x");
      requests.push({ url, client: req.headers["x-groovenet-client"] });
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          status === 200
            ? { path: url.pathname, state: "ok" }
            : { error: "Owner profile required" },
        ),
      );
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    client = new Client({ name: "bandcamp-test", version: "1.0.0" });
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

  it("lists the tool, saying it needs the Discogs link and never guesses", async () => {
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "bandcamp_discography");
    assert.ok(tool);
    assert.match(tool.description, /Bandcamp link on their Discogs profile/);
    assert.match(tool.description, /never guesses or searches/);
    assert.deepEqual(tool.inputSchema.required, ["artist"]);
  });

  it("reads an artist, sending only the arguments given and naming itself", async () => {
    const res = await call("bandcamp_discography", { artist: "fela-kuti" });
    assert.equal(res.isError, undefined);
    assert.equal(JSON.parse(res.content[0].text).path, "/api/artists/fela-kuti/bandcamp");
    assert.deepEqual(params(requests[0].url), {});
    assert.equal(requests[0].client, "mcp");

    await call("bandcamp_discography", {
      artist: 30724,
      topic: " Afrobeat ",
      refresh: true,
    });
    assert.equal(requests[1].url.pathname, "/api/artists/30724/bandcamp");
    assert.deepEqual(params(requests[1].url), { topic: "Afrobeat", refresh: "true" });
    await call("bandcamp_discography", { artist: "x", topic: " ", refresh: false });
    assert.deepEqual(params(requests[2].url), { refresh: "false" });
  });

  it("refuses bad input before any request", async () => {
    const cases = [
      [{}, /artist is required/],
      [{ artist: "  " }, /artist is required/],
      [{ artist: "x", refresh: "yes" }, /refresh must be true or false/],
      [{ artist: "x", topic: {} }, /topic must be text/],
    ];
    for (const [args, message] of cases) {
      const res = await call("bandcamp_discography", args);
      assert.equal(res.isError, true);
      assert.match(res.content[0].text, message);
    }
    assert.equal(requests.length, 0);
  });

  it("reports the server's refusal", async () => {
    status = 403;
    const res = await call("bandcamp_discography", { artist: "x" });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /Owner profile required/);
  });
});
