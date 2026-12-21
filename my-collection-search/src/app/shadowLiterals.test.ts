// Every shadow comes from a token in houseStyle.ts, so the Shadows setting can
// zero them all in one place. A literal offset anywhere else would stay on.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const allowed = new Set(["app/houseStyle.ts"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return walk(path);
    return /\.(tsx?|css)$/.test(name) &&
      !/\.(test|stories)\.tsx?$/.test(name) &&
      !path.includes("__tests__")
      ? [path]
      : [];
  });
}

// A box-shadow / boxShadow value written with a length, or the shadow colour.
const literal = /box-?shadow["']?\s*[:=]\s*\{?\s*["'`][^"'`]*(?:\d+px|--gn-shadow\b)/i;

describe("shadow literals", () => {
  it("has no box-shadow literal outside houseStyle.ts", () => {
    const offenders = walk(root)
      .filter((file) => !allowed.has(relative(root, file)))
      .filter((file) => literal.test(readFileSync(file, "utf8")))
      .map((file) => relative(root, file));
    expect(offenders).toEqual([]);
  });

  it("does recognise a literal", () => {
    expect(literal.test('boxShadow: "2px 2px 0 0 var(--gn-shadow)"')).toBe(true);
    expect(literal.test('boxShadow="md"')).toBe(false);
    expect(literal.test("box-shadow: var(--chakra-shadows-md);")).toBe(false);
  });
});
