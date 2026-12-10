import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

describe("wantlist tools over MCP stdio (#1416)", { timeout: 15_000 }, () => {
  let client;
  let api;
  let responses;
  const requests = [];

  before(async () => {
    api = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        requests.push({
          method: req.method,
          url: req.url,
          body: body ? JSON.parse(body) : undefined,
        });
        res.setHeader("Content-Type", "application/json");
        res.writeHead(200);
        res.end(JSON.stringify(responses[`${req.method} ${req.url}`]));
      });
    });
    api.listen(0, "127.0.0.1");
    await once(api, "listening");
    client = new Client({ name: "wantlist-test", version: "1.0.0" });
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
    responses = {};
  });

  const add = (outcome, error = null) => ({
    release_id: "9",
    outcome,
    ownership: outcome === "not_imported" ? null : "wanted",
    error,
  });
  const text = (result) => result.content[0].text;

  it("lists both tools and says they change the real Discogs account", async () => {
    const { tools } = await client.listTools();
    for (const name of ["add_to_wantlist", "remove_from_wantlist"]) {
      const tool = tools.find((t) => t.name === name);
      assert.ok(tool, name);
      assert.match(tool.description, /real Discogs/);
      assert.deepEqual(tool.inputSchema.required, ["release_id"]);
    }
  });

  it("adds a release with its notes", async () => {
    responses["POST /api/wantlist"] = add("added");
    const result = await client.callTool({
      name: "add_to_wantlist",
      arguments: { release_id: "9", notes: "first press" },
    });
    assert.deepEqual(requests[0], {
      method: "POST",
      url: "/api/wantlist",
      body: { release_id: "9", notes: "first press" },
    });
    assert.match(text(result), /Added release 9 to the Discogs wantlist/);
  });

  it("says plainly when the want was added but not imported, restored, or unchanged", async () => {
    responses["POST /api/wantlist"] = add("not_imported", "boom");
    let result = await client.callTool({ name: "add_to_wantlist", arguments: { release_id: "9" } });
    assert.equal(requests[0].body.notes, undefined);
    assert.match(text(result), /could not import it yet \(boom\)/);
    responses["POST /api/wantlist"] = add("not_imported");
    result = await client.callTool({ name: "add_to_wantlist", arguments: { release_id: "9" } });
    assert.match(text(result), /unknown error/);
    responses["POST /api/wantlist"] = add("restored");
    result = await client.callTool({ name: "add_to_wantlist", arguments: { release_id: "9" } });
    assert.match(text(result), /back on the Discogs wantlist/);
    responses["POST /api/wantlist"] = add("unchanged");
    result = await client.callTool({ name: "add_to_wantlist", arguments: { release_id: "9" } });
    assert.match(text(result), /already wanted/);
  });

  it("passes a dig's topic to the exploration log (#1437)", async () => {
    responses["POST /api/wantlist"] = add("added");
    await client.callTool({
      name: "add_to_wantlist",
      arguments: { release_id: "9", topic: "Afrobeat" },
    });
    assert.deepEqual(requests[0].body, { release_id: "9", topic: "Afrobeat" });
    responses["DELETE /api/wantlist/9?topic=Afrobeat"] = {
      release_id: "9",
      outcome: "removed",
      ownership: "passed",
    };
    await client.callTool({
      name: "remove_from_wantlist",
      arguments: { release_id: "9", topic: "Afrobeat" },
    });
    assert.equal(requests[1].url, "/api/wantlist/9?topic=Afrobeat");
  });

  it("removes a release, and reports a repeat as unchanged", async () => {
    responses["DELETE /api/wantlist/9"] = {
      release_id: "9",
      outcome: "removed",
      ownership: "passed",
    };
    let result = await client.callTool({
      name: "remove_from_wantlist",
      arguments: { release_id: "9" },
    });
    assert.equal(requests[0].method, "DELETE");
    assert.match(text(result), /Removed release 9 .* passed now/);
    responses["DELETE /api/wantlist/9"] = {
      release_id: "9",
      outcome: "unchanged",
      ownership: null,
    };
    result = await client.callTool({
      name: "remove_from_wantlist",
      arguments: { release_id: "9" },
    });
    assert.match(text(result), /Nothing changed here/);
  });
});
