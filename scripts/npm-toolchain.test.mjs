import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { checkNpmPins, checkNpmToolchain } from "./check-npm-toolchain.mjs";
import { bumpNpmToolchain, main, selectLatest } from "./bump-npm-toolchain.mjs";
import {
  PINS,
  compareVersions,
  readMiseLockVersions,
  selectNpmVersion,
} from "./npm-toolchain-pins.mjs";

const FILES = {
  "package.json": (v) => JSON.stringify({ engines: { npm: v } }, null, 2),
  "my-collection-search/package.json": (v) => JSON.stringify({ engines: { npm: v } }, null, 2),
  "site/package.json": (v) =>
    JSON.stringify({ name: "site", engines: { node: ">=22", npm: v } }, null, 2),
  ".mise.toml": (v) => `[tools]\nnode = "26"\nnpm = "${v}"\n`,
  ".github/docker/ci-base.Dockerfile": (v) =>
    `FROM node:26\nARG NPM_VERSION=${v}\nRUN npm install -g "npm@\${NPM_VERSION}"\n`,
  "site/netlify.toml": (v) =>
    `[build.environment]\n  NODE_VERSION = "22"\n  NPM_VERSION = "${v}"\n`,
  ".github/docker/README.md": (v) =>
    `docker buildx build \\\n  --build-arg NODE_VERSION=26 --build-arg NPM_VERSION=${v} \\\n  -f ci-base.Dockerfile\n`,
};

function miseLock(v) {
  const platform = (name) =>
    `[tools.npm."platforms.${name}"]\nchecksum = "sha256:abc"\nurl = "https://registry.npmjs.org/npm/-/npm-${v}.tgz"\n`;
  return [
    '[[tools.just]]\nversion = "1.40.0"\nspecifiers = ["1.40"]\n',
    `[[tools.npm]]\nversion = "${v}"\nbackend = "aqua:npm/cli"\nspecifiers = ["${v}"]\n`,
    platform("linux-x64"),
    platform("macos-arm64"),
    '[[tools.python]]\nversion = "3.12.14"\nspecifiers = ["3.12"]\n',
  ].join("\n");
}

/** A temp copy of every pin file, all at `version` unless overridden by `overrides`. */
function fixture(t, { version = "12.0.0", ...overrides } = {}) {
  const root = mkdtempSync(join(tmpdir(), "groovenet-515-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, render] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), overrides[file] ?? render(version));
  }
  writeFileSync(join(root, "mise.lock"), overrides["mise.lock"] ?? miseLock(version));
  return root;
}

const read = (root, file) => readFileSync(join(root, file), "utf8");

const script = (name) => fileURLToPath(new URL(`./${name}`, import.meta.url));
const lockLines = (root) => readMiseLockVersions(root).map(([, version]) => version);

test("accepts matching pins and the installed npm version", (t) => {
  const root = fixture(t);
  assert.equal(
    checkNpmToolchain(root, (command, args, options) => {
      assert.equal(command, "npm");
      assert.deepEqual(args, ["--version"]);
      assert.equal(options.encoding, "utf8");
      return "12.0.0\n";
    }),
    "12.0.0",
  );
});

for (const rootPin of ["^12.0.0", "latest", "12", null]) {
  test(`rejects a non-exact root pin: ${rootPin}`, (t) => {
    const manifest = JSON.stringify({ engines: rootPin === null ? {} : { npm: rootPin } });
    assert.throws(
      () => checkNpmToolchain(fixture(t, { "package.json": manifest })),
      /must pin an exact npm version/,
    );
  });
}

test("rejects a root manifest without engines", (t) => {
  assert.throws(
    () => checkNpmToolchain(fixture(t, { "package.json": "{}" })),
    /must pin an exact npm version/,
  );
});

// Editing any single pin by hand must fail the check, whichever file it is in.
for (const pin of PINS) {
  if (pin.file === "package.json") continue;
  test(`rejects drift in ${pin.label}`, (t) => {
    const root = fixture(t);
    const text = read(root, pin.file);
    writeFileSync(join(root, pin.file), text.replace(pin.pattern, "$1" + "11.18.0" + "$3"));
    assert.throws(
      () => checkNpmToolchain(root, () => "12.0.0"),
      new RegExp(
        `${pin.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: expected npm 12.0.0, got 11.18.0`,
      ),
    );
  });

  test(`rejects a missing pin in ${pin.label}`, (t) => {
    const root = fixture(t, { [pin.file]: "{}" });
    assert.throws(
      () => checkNpmToolchain(root, () => "12.0.0"),
      /expected npm 12.0.0, got undefined/,
    );
  });
}

for (const [name, mutate] of [
  ["version", (text) => text.replace('version = "12.0.0"', 'version = "11.18.0"')],
  ["specifiers", (text) => text.replace('specifiers = ["12.0.0"]', 'specifiers = ["11.18.0"]')],
  ["one platform url", (text) => text.replace("npm-12.0.0.tgz", "npm-11.18.0.tgz")],
]) {
  test(`rejects mise.lock drift in the npm ${name}`, (t) => {
    const root = fixture(t);
    writeFileSync(join(root, "mise.lock"), mutate(read(root, "mise.lock")));
    assert.throws(
      () => checkNpmToolchain(root, () => "12.0.0"),
      /mise\.lock npm .*: expected npm 12\.0\.0, got 11\.18\.0/,
    );
  });
}

test("rejects a mise.lock without an npm entry", (t) => {
  const root = fixture(t, { "mise.lock": '[[tools.just]]\nversion = "1.40.0"\n' });
  assert.throws(() => checkNpmToolchain(root, () => "12.0.0"), /mise\.lock: no npm entry/);
});

test("reads the last npm entry in mise.lock", (t) => {
  const root = fixture(t, { "mise.lock": miseLock("12.0.0").split("\n[[tools.python]]")[0] });
  assert.deepEqual(lockLines(root), ["12.0.0", "12.0.0", "12.0.0", "12.0.0"]);
});

test("allows a comment on the mise pin", (t) => {
  const root = fixture(t, { ".mise.toml": '[tools]\nnpm = "12.0.0" # pinned\n' });
  assert.equal(
    checkNpmToolchain(root, () => "12.0.0"),
    "12.0.0",
  );
});

test("rejects the wrong npm on PATH", (t) => {
  assert.throws(
    () => checkNpmToolchain(fixture(t), () => "11.18.0\n"),
    /npm on PATH: expected npm 12.0.0, got 11.18.0/,
  );
});

test("checkNpmPins ignores the npm on PATH", (t) => {
  assert.equal(checkNpmPins(fixture(t)), "12.0.0");
});

test("propagates npm execution failure", (t) => {
  assert.throws(
    () =>
      checkNpmToolchain(fixture(t), () => {
        throw new Error("npm unavailable");
      }),
    /npm unavailable/,
  );
});

test("CLI resolves configuration from the repository, regardless of cwd", (t) => {
  const cwd = fixture(t, { "package.json": '{"engines":{"npm":"wrong"}}' });
  assert.equal(
    execFileSync(process.execPath, [script("check-npm-toolchain.mjs")], { cwd, encoding: "utf8" }),
    `npm toolchain verified: ${checkNpmToolchain()}\n`,
  );
});

test("CLI fails before installs when npm on PATH has drifted", (t) => {
  const cwd = fixture(t);
  writeFileSync(join(cwd, "npm"), "#!/bin/sh\necho 11.18.0\n", { mode: 0o755 });
  const result = spawnSync(process.execPath, [script("check-npm-toolchain.mjs")], {
    cwd,
    env: { ...process.env, PATH: `${cwd}:${process.env.PATH}` },
    encoding: "utf8",
  });
  assert.equal(result.status, 1);
  assert.ok(
    result.stderr.includes(`npm on PATH: expected npm ${checkNpmToolchain()}, got 11.18.0`),
  );
});

// --- version selection -------------------------------------------------------

const NOW = new Date("2026-12-01T00:00:00Z");
const daysAgo = (days) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
const select = (time, current = "12.0.1") => selectNpmVersion({ time, current, now: NOW });

test("compareVersions orders numerically, not lexically", () => {
  assert.ok(compareVersions("12.10.0", "12.9.9") > 0);
  assert.ok(compareVersions("12.0.1", "12.0.2") < 0);
  assert.ok(compareVersions("12.1.0", "12.0.9") > 0);
  assert.equal(compareVersions("12.0.1", "12.0.1"), 0);
});

test("picks the newest version in the current major", () => {
  const time = {
    created: daysAgo(900),
    "12.0.1": daysAgo(100),
    "12.2.2": daysAgo(30),
    "12.10.0": daysAgo(20),
    "12.9.9": daysAgo(25),
  };
  assert.equal(select(time), "12.10.0");
});

test("skips versions inside the 14 day cooldown", () => {
  const time = { "12.0.1": daysAgo(100), "12.2.2": daysAgo(30), "12.2.3": daysAgo(13.9) };
  assert.equal(select(time), "12.2.2");
});

test("accepts a version exactly 14 days old", () => {
  assert.equal(select({ "12.0.1": daysAgo(100), "12.3.0": daysAgo(14) }), "12.3.0");
});

test("stays inside the current major", () => {
  const time = { "12.0.1": daysAgo(100), "11.21.3": daysAgo(20), "13.0.0": daysAgo(40) };
  assert.equal(select(time), null);
});

test("ignores prereleases and non-version keys", () => {
  const time = {
    "12.0.1": daysAgo(100),
    "12.3.0-pre.1": daysAgo(40),
    "12.3.0-next.0": daysAgo(40),
    created: daysAgo(900),
    modified: daysAgo(1),
    latest: daysAgo(40),
  };
  assert.equal(select(time), null);
});

test("is a no-op when the pin is already the newest eligible version", () => {
  const time = { "12.0.1": daysAgo(100), "12.2.2": daysAgo(30), "12.2.3": daysAgo(3) };
  assert.equal(select(time, "12.2.2"), null);
});

test("never selects a downgrade", () => {
  assert.equal(select({ "12.0.1": daysAgo(100), "12.0.0": daysAgo(200) }, "12.0.1"), null);
});

test("honours a custom cooldown", () => {
  const time = { "12.0.1": daysAgo(100), "12.2.3": daysAgo(3) };
  assert.equal(selectNpmVersion({ time, current: "12.0.1", now: NOW, cooldownDays: 2 }), "12.2.3");
});

test("selectLatest reads the pin and parses npm's array output", (t) => {
  const root = fixture(t, { version: "12.0.1" });
  const time = { "12.0.1": daysAgo(100), "12.2.2": daysAgo(30) };
  const calls = [];
  const run = (command, args, options) => {
    calls.push([command, ...args]);
    assert.equal(options.encoding, "utf8");
    return JSON.stringify([time]);
  };
  assert.equal(selectLatest({ root, run, now: NOW }), "12.2.2");
  assert.deepEqual(calls, [["npm", "view", "npm", "time", "--json"]]);
  assert.equal(selectLatest({ root, run: () => JSON.stringify(time), now: NOW }), "12.2.2");
});

// --- bump --------------------------------------------------------------------

/** Stand-in for `mise lock npm`: rewrites the npm entry the way mise would. */
const fakeMise = (root, version) => (command, args, options) => {
  assert.deepEqual([command, ...args], ["mise", "lock", "npm"]);
  assert.equal(options.cwd, root);
  writeFileSync(join(root, "mise.lock"), miseLock(version));
};

test("bump rewrites every pin and refreshes mise.lock", (t) => {
  const root = fixture(t);
  const changed = bumpNpmToolchain("12.2.3", { root, run: fakeMise(root, "12.2.3") });
  assert.deepEqual(changed, [...PINS.map((pin) => pin.file), "mise.lock"]);
  assert.equal(checkNpmPins(root), "12.2.3");
  for (const pin of PINS) assert.ok(read(root, pin.file).includes("12.2.3"), pin.file);
  assert.ok(!read(root, "mise.lock").includes("12.0.0"));
  // Only the pin changes: the surrounding text of each file is preserved.
  assert.equal(read(root, "site/package.json"), FILES["site/package.json"]("12.2.3"));
  assert.equal(
    read(root, ".github/docker/ci-base.Dockerfile"),
    FILES[".github/docker/ci-base.Dockerfile"]("12.2.3"),
  );
  assert.equal(read(root, ".github/docker/README.md"), FILES[".github/docker/README.md"]("12.2.3"));
});

test("bump refuses to start from pins that already disagree", (t) => {
  const root = fixture(t, { "site/netlify.toml": FILES["site/netlify.toml"]("11.18.0") });
  assert.throws(
    () => bumpNpmToolchain("12.2.3", { root, run: fakeMise(root, "12.2.3") }),
    /site\/netlify.toml NPM_VERSION: expected npm 12.0.0/,
  );
});

for (const bad of ["12", "12.2", "v12.2.3", "12.2.3-pre.1", "^12.2.3", "latest", "", undefined]) {
  test(`bump rejects a non-semver argument: ${bad}`, (t) => {
    const root = fixture(t);
    assert.throws(
      () => bumpNpmToolchain(bad, { root, run: () => assert.fail("must not run mise") }),
      /not an exact semver version/,
    );
    assert.equal(checkNpmPins(root), "12.0.0");
  });
}

test("bump refuses a major change unless --major is passed", (t) => {
  const root = fixture(t);
  assert.throws(
    () => bumpNpmToolchain("13.0.0", { root, run: () => assert.fail("must not run mise") }),
    /major change/,
  );
  assert.equal(checkNpmPins(root), "12.0.0");
  bumpNpmToolchain("13.0.0", { root, major: true, run: fakeMise(root, "13.0.0") });
  assert.equal(checkNpmPins(root), "13.0.0");
});

test("bump fails when mise leaves mise.lock stale", (t) => {
  const root = fixture(t);
  assert.throws(
    () => bumpNpmToolchain("12.2.3", { root, run: () => {} }),
    /mise\.lock npm version: expected npm 12\.2\.3, got 12\.0\.0/,
  );
});

test("bump CLI: usage, refusals and success", (t) => {
  const run = (...args) =>
    spawnSync(process.execPath, [script("bump-npm-toolchain.mjs"), ...args], { encoding: "utf8" });
  const usage = run();
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage:/);
  assert.equal(run("--bogus").status, 2);
  const bad = run("not-a-version");
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /not an exact semver version/);
  const major = run("99.0.0");
  assert.equal(major.status, 1);
  assert.match(major.stderr, /major change/);
});

test("main prints the selected version, or an empty line when nothing is newer", (t) => {
  const logs = [];
  t.mock.method(console, "log", (line) => logs.push(line));
  assert.equal(main(["--select"], { select: () => "12.2.3" }), 0);
  assert.equal(main(["--select"], { select: () => null }), 0);
  assert.deepEqual(logs, ["12.2.3", ""]);
});

test("main passes --major through and reports the changed files", (t) => {
  const logs = [];
  t.mock.method(console, "log", (line) => logs.push(line));
  const calls = [];
  const bump = (version, options) => {
    calls.push([version, options]);
    return ["package.json", "mise.lock"];
  };
  assert.equal(main(["13.0.0", "--major"], { bump }), 0);
  assert.equal(main(["12.2.3"], { bump }), 0);
  assert.deepEqual(calls, [
    ["13.0.0", { major: true }],
    ["12.2.3", { major: false }],
  ]);
  assert.match(logs[0], /bumped to 13\.0\.0:\n {2}package\.json\n {2}mise\.lock/);
});
