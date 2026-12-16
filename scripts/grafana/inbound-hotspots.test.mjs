// Guards the inbound hotspot dashboard (#1523): it is valid JSON, groups paths
// into route templates, splits by caller, and every LogQL query agrees with the
// proxy's log shape. The route template is also run here, in JavaScript, over
// the same patterns, to show the grouping does what the panel title says.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("./inbound-hotspots.json", import.meta.url));
const dashboard = JSON.parse(readFileSync(path, "utf8"));
const exprs = dashboard.panels.flatMap((p) => p.targets.map((t) => t.expr));

test("every panel queries Loki through the selector variable", () => {
  assert.equal(dashboard.uid, "groovenet-inbound-hotspots");
  assert.ok(dashboard.templating.list.some((v) => v.name === "selector"));
  assert.ok(exprs.length >= 5);
  for (const e of exprs) {
    assert.match(e, /\{\$\{selector\}\} \|= "handled request" \| json/);
    assert.match(e, /label_format route=/);
    assert.match(e, /label_format caller=/);
  }
});

test("top endpoints by count, p95 latency and callers are all covered", () => {
  assert.ok(exprs.some((e) => e.includes("count_over_time") && e.includes("by (route, caller)")));
  assert.ok(
    exprs.some((e) => e.includes("quantile_over_time(0.95") && e.includes("unwrap duration")),
  );
  assert.ok(exprs.some((e) => e.includes("rate(") && e.includes("by (caller)")));
});

test("the caller template mirrors sourceFromRequest", () => {
  const e = exprs[0];
  for (const c of ["cli", "mcp", "worker", "pipeline", "web"]) assert.ok(e.includes(c));
});

test("route templates collapse ids", () => {
  const template = exprs[0].match(
    /label_format route=`\{\{ regexReplaceAll "([^"]+)" \(regexReplaceAll "([^"]+)" \.path "([^"]+)"\) "([^"]+)" \}\}`/,
  );
  assert.ok(template, "route template not found");
  const [, num, uuid, , rep] = template;
  // Go's RE2 and JS agree on these constructs; the JSON holds `\\b` for a Go `\b`.
  const route = (p) =>
    p.replace(new RegExp(uuid, "g"), rep).replace(new RegExp(num.replace(/\\\\/g, "\\"), "g"), rep);
  assert.equal(route("/api/tracks/123"), "/api/tracks/:id");
  assert.equal(route("/api/albums/42/tracks/7"), "/api/albums/:id/tracks/:id");
  assert.equal(
    route("/api/playlists/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab/items"),
    "/api/playlists/:id/items",
  );
  assert.equal(route("/api/search"), "/api/search");
  assert.equal(route("/api/v2/tracks"), "/api/v2/tracks");
});
