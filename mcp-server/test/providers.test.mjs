import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const provider = (overrides) => ({
  id: "apple-music",
  name: "Apple Music",
  version: "1.0.0",
  kind: "fetch",
  contract: 1,
  enabled: true,
  state: "ok",
  routable: true,
  health: {
    state: "ok",
    checks: [{ id: "session", label: "Session", state: "signed_out", checked_at: "x" }],
  },
  first_seen_at: "2026-12-24T00:00:00.000Z",
  last_heartbeat_at: "2026-12-24T00:00:00.000Z",
  heartbeat_age_seconds: 5,
  queue_depth: 1,
  ...overrides,
});

describe("list_providers over MCP stdio (#1676)", { timeout: 15_000 }, () => {
  let client;
  let api;
  let providers;
  const requests = [];

  before(async () => {
    api = createServer((req, res) => {
      requests.push(req.url);
      res.setHeader("Content-Type", "application/json");
      res.writeHead(200);
      res.end(JSON.stringify({ providers }));
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    client = new Client({ name: "providers-test", version: "1.0.0" });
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
    requests.length = 0;
  });

  const call = async () =>
    (await client.callTool({ name: "list_providers", arguments: {} })).content[0].text;

  it("lists each provider with its state, routing and checks", async () => {
    providers = [
      provider(),
      provider({
        id: "yt-dlp",
        name: "yt-dlp",
        state: "down",
        routable: false,
        enabled: false,
        detail: "No heartbeat for 200 s",
        health: { state: "ok" },
      }),
    ];
    const out = await call();
    assert.equal(requests[0], "/api/providers");
    assert.match(
      out,
      /• apple-music {2}Apple Music 1\.0\.0 \(ok; routable; heartbeat 5s ago; queue 1; Session: signed out\)/,
    );
    assert.match(
      out,
      /• yt-dlp {2}yt-dlp 1\.0\.0 \(down; not routed; disabled; heartbeat 5s ago; queue 1; No heartbeat for 200 s\)/,
    );
  });

  it("says so when nothing has registered", async () => {
    providers = [];
    assert.equal(await call(), "No download provider has registered.");
  });
});
