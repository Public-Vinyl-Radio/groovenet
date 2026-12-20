import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { up } from "../../../migrations/1797950000000_drop-old-default-ai-prompts.js";

const dir = path.join(process.cwd(), "content", "prompts");
const current = fs.readFileSync(path.join(dir, "track-metadata.txt"), "utf-8").trim();
const previousDir = path.join(dir, "track-metadata.previous");
const previous = fs
  .readdirSync(previousDir)
  .map((name) => fs.readFileSync(path.join(previousDir, name), "utf-8").trim());

describe("default track metadata prompt (#1588)", () => {
  it("is guidance only: no JSON shape, and no BPM or key claims", () => {
    expect(current).not.toMatch(/[{}]/);
    expect(current).toMatch(/Never state BPM or key/);
  });

  it("keeps the previous defaults, none equal to the current one", () => {
    expect(previous.length).toBeGreaterThan(0);
    for (const text of previous) expect(text).not.toBe(current);
  });
});

describe("migration dropping saved copies of an old default", () => {
  it("deletes by exact trimmed match on every previous default", () => {
    const sql: string[] = [];
    up({ sql: (text: string) => sql.push(text) });
    expect(sql).toHaveLength(1);
    expect(sql[0]).toMatch(/^DELETE FROM ai_prompt_settings WHERE btrim\(prompt, /);
    for (const text of previous) expect(sql[0]).toContain(`$gn$${text}$gn$`);
    expect(sql[0]).not.toContain(current);
  });
});
