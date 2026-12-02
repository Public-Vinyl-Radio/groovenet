import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  EXACT_VERSION,
  PINS,
  readMiseLockVersions,
  readPin,
  repositoryRoot,
} from "./npm-toolchain-pins.mjs";

/** Verify every pin agrees with root package.json; returns the pinned version. */
export function checkNpmPins(root = repositoryRoot) {
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const pin = manifest.engines?.npm;
  if (!EXACT_VERSION.test(pin)) {
    throw new Error("package.json engines.npm must pin an exact npm version");
  }

  const lock = readMiseLockVersions(root);
  if (lock.length === 0) {
    throw new Error("mise.lock: no npm entry; run `mise lock npm`");
  }
  for (const [source, version] of [
    ...PINS.map((candidate) => [candidate.label, readPin(root, candidate)]),
    ...lock,
  ]) {
    if (version !== pin) {
      throw new Error(`${source}: expected npm ${pin}, got ${version}`);
    }
  }
  return pin;
}

export function checkNpmToolchain(root = repositoryRoot, run = execFileSync) {
  const pin = checkNpmPins(root);
  const installed = run("npm", ["--version"], { encoding: "utf8" }).trim();
  if (installed !== pin) {
    throw new Error(`npm on PATH: expected npm ${pin}, got ${installed}`);
  }
  return pin;
}

if (import.meta.main) {
  console.log(`npm toolchain verified: ${checkNpmToolchain()}`);
}
