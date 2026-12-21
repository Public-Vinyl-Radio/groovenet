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

// Every box-shadow / boxShadow value written out, in a string or in CSS.
const values = /box-?shadow["']?\s*[:=]\s*\{?\s*["'`]?([^"'`;}]*)/gi;

// An offset shadow: the shadow colour, or a non-zero x or y offset. A ring with
// no offset (`0 0 0 1px var(--ink)`, a border stand-in) is unaffected by the setting.
function isOffsetShadow(value: string): boolean {
  if (value.includes("--gn-shadow")) return true;
  const [x, y] = value
    .replace(/^\s*inset\s+/, "")
    .trim()
    .split(/\s+/);
  return [x, y].some((length) => length !== undefined && /^-?(\d*\.)?\d*[1-9]\d*px$/.test(length));
}

const hasLiteral = (source: string) =>
  [...source.matchAll(values)].some((match) => isOffsetShadow(match[1]));

describe("shadow literals", () => {
  it("has no box-shadow literal outside houseStyle.ts", () => {
    const offenders = walk(root)
      .filter((file) => !allowed.has(relative(root, file)))
      .filter((file) => hasLiteral(readFileSync(file, "utf8")))
      .map((file) => relative(root, file));
    expect(offenders).toEqual([]);
  });

  it("does recognise a literal", () => {
    expect(hasLiteral('boxShadow: "2px 2px 0 0 var(--gn-shadow)"')).toBe(true);
    expect(hasLiteral('boxShadow="3px 0 0 0 red"')).toBe(true);
    expect(hasLiteral("box-shadow: inset 0 2px 0 0 red;")).toBe(true);
    expect(hasLiteral("box-shadow: none;")).toBe(false);
    expect(hasLiteral('boxShadow="md"')).toBe(false);
    expect(hasLiteral("box-shadow: var(--chakra-shadows-md);")).toBe(false);
    expect(hasLiteral('boxShadow: "0 0 0 1px var(--chakra-colors-border-ink)"')).toBe(false);
  });
});
