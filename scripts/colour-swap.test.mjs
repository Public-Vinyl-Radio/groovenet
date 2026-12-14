// Unit tests for scripts/colour-swap.sh (#1477): colour selection, the health
// wait and its failure path, the pre-proxy migration, all against a fake
// `docker` that records each call. Runs the script with `sh` (dash on CI).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./colour-swap.sh", import.meta.url));

// The fake answers `ps --status running -q <svc>` from $FAKE_RUNNING, fails an
// app's health probe until $FAKE_HEALTHY_AFTER probes, says whether the old app
// publishes port 3000, and can make the proxy fail its probe.
const fakeDocker = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_LOG"
case "$*" in
  *"ps --status running -q "*)
    svc=$(printf '%s' "$*" | sed 's/.* -q //')
    case ",$FAKE_RUNNING," in *",$svc,"*) echo "id-$svc" ;; esac
    ;;
  *" config --services"*) [ "$FAKE_SERVICES" != fail ] || exit 1; printf '%s\\n' $FAKE_SERVICES ;;
  *"exec -T proxy "*) [ "$FAKE_PROXY_DOWN" != 1 ] || exit 1 ;;
  *"exec -T app-"*)
    n=$(cat "$FAKE_DIR/probes" 2>/dev/null || echo 0)
    n=$((n + 1)); echo "$n" > "$FAKE_DIR/probes"
    [ "$n" -gt "$FAKE_HEALTHY_AFTER" ] || exit 1
    ;;
  *"port app 3000"*) [ "$FAKE_PROXY_PORT_TAKEN" = 1 ] || exit 1 ;;
esac
exit 0
`;

function swap({
  running = [],
  recorded,
  healthyAfter = 0,
  portTaken = false,
  proxyDown = false,
  args = [],
  compose = ["docker", "compose", "-p", "t"],
  env = {},
  noState = false,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), "colour-swap-"));
  try {
    writeFileSync(join(dir, "docker"), fakeDocker, { mode: 0o755 });
    const state = join(dir, "live-colour");
    if (recorded !== undefined) writeFileSync(state, `${recorded}\n`);
    const log = join(dir, "calls");
    writeFileSync(log, "");
    const result = spawnSync(
      "sh",
      [script, ...(noState ? [] : ["--state", state]), ...args, "--", ...compose],
      {
        encoding: "utf8",
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          FAKE_LOG: log,
          FAKE_DIR: dir,
          FAKE_RUNNING: running.join(","),
          FAKE_HEALTHY_AFTER: String(healthyAfter),
          FAKE_PROXY_PORT_TAKEN: portTaken ? "1" : "0",
          FAKE_PROXY_DOWN: proxyDown ? "1" : "0",
          COLOUR_SWAP_SLEEP: "true",
          ...env,
        },
      },
    );
    const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    const live = existsSync(state) ? readFileSync(state, "utf8") : null;
    return { ...result, calls, live };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const index = (calls, text) => calls.findIndex((call) => call.includes(text));
const actions = (run) =>
  run.calls.filter((call) => ![" ps ", " exec ", " port "].some((query) => call.includes(query)));

test("a fresh stack starts blue and the proxy, and records blue", () => {
  const run = swap();
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(actions(run), [
    "compose -p t up -d proxy app-blue",
    "compose -p t up -d --remove-orphans",
  ]);
  assert.equal(run.live, "blue\n");
  assert.match(run.stdout, /Live: nothing; starting app-blue/);
});

test("blue live: green starts, passes health, then blue drains and is removed", () => {
  const run = swap({ running: ["app-blue"], recorded: "blue" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(actions(run), [
    "compose -p t up -d proxy app-green",
    "compose -p t stop app-blue",
    "compose -p t rm -f app-blue",
    // A plain `up` would start blue again (it is not profile-gated).
    "compose -p t up -d --remove-orphans --scale app-blue=0",
  ]);
  const probe = index(run.calls, "exec -T app-green node -e");
  assert.ok(probe > index(run.calls, "up -d proxy app-green"));
  assert.ok(probe < index(run.calls, "stop app-blue"));
  assert.equal(run.live, "green\n");
});

test("green live: blue starts and green is retired; no scale needed", () => {
  const run = swap({ running: ["app-green"] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(actions(run), [
    "compose -p t up -d proxy app-blue",
    "compose -p t stop app-green",
    "compose -p t rm -f app-green",
    "compose -p t up -d --remove-orphans",
  ]);
  assert.equal(run.live, "blue\n");
});

test("both colours running (an interrupted swap): the recorded colour is live", () => {
  const recordedGreen = swap({ running: ["app-blue", "app-green"], recorded: "green" });
  assert.equal(recordedGreen.status, 0, recordedGreen.stderr);
  assert.ok(recordedGreen.calls.includes("compose -p t up -d proxy app-blue"));
  assert.ok(recordedGreen.calls.includes("compose -p t stop app-green"));
  assert.equal(recordedGreen.live, "blue\n");

  const unrecorded = swap({ running: ["app-blue", "app-green"] });
  assert.ok(unrecorded.calls.includes("compose -p t up -d proxy app-green"));
  assert.ok(unrecorded.calls.includes("compose -p t stop app-blue"));
});

test("nothing running: the colour after the recorded one; junk state is ignored", () => {
  assert.equal(swap({ recorded: "blue" }).live, "green\n");
  assert.equal(swap({ recorded: "green" }).live, "blue\n");
  assert.equal(swap({ recorded: "purple" }).live, "blue\n");
});

test("a target that becomes healthy after a few probes still swaps", () => {
  const run = swap({ running: ["app-blue"], healthyAfter: 3 });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.calls.filter((call) => call.includes("exec -T app-green")).length, 4);
  assert.equal(run.live, "green\n");
});

test("a target that never gets healthy fails, stops itself and leaves the live colour", () => {
  const run = swap({
    running: ["app-blue"],
    recorded: "blue",
    healthyAfter: 1000,
    env: { APP_HEALTH_TIMEOUT: "6" },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /app-green did not become healthy within 6s/);
  assert.match(run.stderr, /app-blue is still serving/);
  assert.equal(run.calls.filter((call) => call.includes("exec -T app-green")).length, 4);
  assert.ok(run.calls.includes("compose -p t logs --tail 80 app-green"));
  assert.ok(run.calls.includes("compose -p t stop app-green"));
  assert.ok(!run.calls.some((call) => call.includes("app-blue") && !call.includes(" ps ")));
  assert.ok(!run.calls.some((call) => call.includes("--remove-orphans")));
  assert.equal(run.live, "blue\n");
});

test("first deploy: the pre-proxy app keeps serving until blue is healthy", () => {
  const run = swap({ running: ["app"] });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(actions(run), [
    // Production: nothing published, so the proxy starts beside the old app.
    "compose -p t up -d proxy app-blue",
    "compose -p t stop -t 300 app",
    "compose -p t rm -f app",
    "compose -p t up -d --remove-orphans",
  ]);
  assert.ok(index(run.calls, "exec -T app-blue") < index(run.calls, "stop -t 300 app"));
  assert.ok(index(run.calls, "exec -T proxy wget") < index(run.calls, "stop -t 300 app"));
  assert.match(run.stdout, /Live: the pre-proxy app container; starting app-blue/);
  assert.equal(run.live, "blue\n");
});

test("first deploy where the old app holds the port: the proxy starts after it", () => {
  const run = swap({ running: ["app"], portTaken: true, env: { APP_DRAIN_SECONDS: "30" } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(actions(run), [
    "compose -p t up -d app-blue",
    "compose -p t stop -t 30 app",
    "compose -p t rm -f app",
    "compose -p t up -d --no-deps proxy",
    "compose -p t up -d --remove-orphans",
  ]);
  // Checked through the proxy only once it can have started.
  assert.ok(index(run.calls, "exec -T proxy wget") > index(run.calls, "up -d --no-deps proxy"));
  assert.match(run.stdout, /expect a gap of about a second/);
});

test("a proxy that does not answer stops the deploy before anything old is touched", () => {
  for (const running of [["app-blue"], ["app"]]) {
    const run = swap({ running, proxyDown: true, env: { APP_HEALTH_TIMEOUT: "4" } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /the proxy does not answer \/api\/health/);
    assert.ok(run.calls.includes("compose -p t logs --tail 80 proxy"));
    const [old] = running;
    const target = old === "app" ? "app-blue" : "app-green";
    assert.ok(run.calls.includes(`compose -p t stop ${target}`));
    // The live app is never stopped or removed.
    const touched = new RegExp(` (stop|rm)( -[a-z]+)*( \\d+)? ${old}$`);
    assert.ok(!run.calls.some((call) => touched.test(call)), run.calls.join("\n"));
    assert.ok(!run.calls.some((call) => call.includes("--remove-orphans")));
  }
});

test("a proxy that fails after the old app freed its port says nothing is serving", () => {
  const run = swap({
    running: ["app"],
    portTaken: true,
    proxyDown: true,
    env: { APP_HEALTH_TIMEOUT: "4" },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /nothing is serving/);
  assert.match(run.stderr, /install the previous release again/);
  assert.ok(!run.calls.some((call) => call.includes("--remove-orphans")));
});

test("extra up arguments reach the final up; no --state records nothing", () => {
  const run = swap({ args: ["--up-args", "--quiet-pull"], noState: true });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.calls.at(-1), "compose -p t up -d --remove-orphans --quiet-pull");
  assert.equal(run.live, null);
});

test("compose arguments with spaces and quotes pass through intact", () => {
  const run = swap({ compose: ["docker", "compose", "--env-file", "/tmp/a b/it's.env"] });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.calls.includes("compose --env-file /tmp/a b/it's.env up -d proxy app-blue"));
});

test("usage errors exit 2", () => {
  const missing = spawnSync("sh", [script, "--state", "/dev/null"], { encoding: "utf8" });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /usage: colour-swap.sh/);
  const unknown = spawnSync("sh", [script, "--colour", "red", "--", "docker"], {
    encoding: "utf8",
  });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /unknown option --colour/);
});

test("--skip names every other service, so the skipped one is not recreated (#1513)", () => {
  const run = swap({
    running: ["app-blue"],
    recorded: "blue",
    args: ["--skip", "player-worker"],
    env: { FAKE_SERVICES: "db app-blue app-green proxy player-worker player-engine-a" },
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(
    actions(run).at(-1),
    "compose -p t up -d --remove-orphans --scale app-blue=0 db proxy player-engine-a",
  );
});

test("--skip without a service list falls back to a plain up, with a warning", () => {
  const run = swap({ args: ["--skip", "player-worker"], env: { FAKE_SERVICES: "fail" } });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(actions(run).at(-1), "compose -p t up -d --remove-orphans");
  assert.match(run.stdout, /WARNING: could not list services; not skipping player-worker/);
});
