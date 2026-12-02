import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkNpmPins } from "./check-npm-toolchain.mjs";
import { EXACT_VERSION, PINS, repositoryRoot, selectNpmVersion } from "./npm-toolchain-pins.mjs";

const USAGE = `usage:
  bump-npm-toolchain.mjs <version> [--major]   rewrite every pin and refresh mise.lock
  bump-npm-toolchain.mjs --select              print the newest eligible version, if any`;

/**
 * Rewrite every pin to `version` and refresh mise.lock through mise itself, so
 * it keeps the complete per-platform checksums the bootstrap workflow expects.
 * Returns the files that were rewritten by hand (mise.lock is refreshed by `run`).
 */
export function bumpNpmToolchain(
  version,
  { root = repositoryRoot, major = false, run = execFileSync } = {},
) {
  if (!EXACT_VERSION.test(version ?? "")) {
    throw new Error(`"${version}" is not an exact semver version (X.Y.Z)`);
  }
  const current = checkNpmPins(root);
  if (version.split(".")[0] !== current.split(".")[0] && !major) {
    throw new Error(
      `npm ${current} -> ${version} is a major change; majors are manual, pass --major to allow it`,
    );
  }

  const changed = [];
  for (const pin of PINS) {
    const path = join(root, pin.file);
    const text = readFileSync(path, "utf8");
    const next = text.replace(
      pin.pattern,
      (_match, prefix, _old, suffix) => `${prefix}${version}${suffix}`,
    );
    if (next !== text) {
      writeFileSync(path, next);
      changed.push(pin.file);
    }
  }

  run("mise", ["lock", "npm"], { cwd: root, stdio: "inherit" });
  changed.push("mise.lock");

  // Fails if `mise lock` left a stale entry behind.
  checkNpmPins(root);
  return [...new Set(changed)];
}

/** Newest eligible npm version, or null. `run` returns the `npm view npm time --json` text. */
export function selectLatest({ root = repositoryRoot, run = execFileSync, now = new Date() } = {}) {
  const parsed = JSON.parse(run("npm", ["view", "npm", "time", "--json"], { encoding: "utf8" }));
  // npm 12 wraps the object in an array; older npm prints the object itself.
  const time = Array.isArray(parsed) ? Object.assign({}, ...parsed) : parsed;
  return selectNpmVersion({ time, current: checkNpmPins(root), now });
}

export function main(argv, { select = selectLatest, bump = bumpNpmToolchain } = {}) {
  const args = argv.filter((arg) => arg !== "--major");
  const major = args.length !== argv.length;
  if (args.length === 1 && args[0] === "--select") {
    const version = select();
    console.log(version ?? "");
    return 0;
  }
  if (args.length !== 1 || args[0].startsWith("--")) {
    console.error(USAGE);
    return 2;
  }
  try {
    const changed = bump(args[0], { major });
    console.log(
      `npm toolchain bumped to ${args[0]}:\n${changed.map((file) => `  ${file}`).join("\n")}`,
    );
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
