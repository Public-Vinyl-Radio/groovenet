import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { destructive, integrationGlob, notInSharedRun, redis } from "../vitest.integration.shared";

const root = path.resolve(import.meta.dirname, "..");

function integrationFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return integrationFiles(full);
    return entry.endsWith(".integration.test.ts") ? [path.relative(root, full)] : [];
  });
}

// A new `*.integration.test.ts` is picked up by the glob on its own. This fails when
// a file would silently run nowhere (#1636): the glob no longer reaches it, or it is
// listed as excluded but gone, or an exclusion has no reason.
describe("integration test discovery", () => {
  const files = integrationFiles(path.join(root, "src"));

  it("finds the integration tests under the glob", () => {
    expect(integrationGlob).toBe("src/**/*.integration.test.ts");
    expect(files.length).toBeGreaterThan(50);
  });

  it("runs every file in exactly one of the shared, destructive or Redis runs", () => {
    const shared = files.filter((file) => !notInSharedRun.includes(file));
    const ran = [...shared, ...Object.keys(destructive), ...Object.keys(redis)];
    expect(new Set(ran).size).toBe(ran.length);
    expect([...ran].sort()).toEqual([...files].sort());
  });

  it("gives every exclusion a reason", () => {
    for (const [file, reason] of [...Object.entries(destructive), ...Object.entries(redis)]) {
      expect(reason.trim(), file).not.toBe("");
    }
  });
});
