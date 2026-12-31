import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { providerSecretFileRepository } from "../providerSecretFileRepository";

beforeEach(() => vi.resetAllMocks());

describe("providerSecretFileRepository", () => {
  it("lists what is stored without selecting the content", async () => {
    const rows = [{ key: "cookies", filename: "c.txt", size_bytes: 3, updated_at: new Date() }];
    dbQuery.mockResolvedValue({ rows });
    await expect(providerSecretFileRepository.list("apple-music")).resolves.toBe(rows);
    const sql = dbQuery.mock.calls[0][0] as string;
    expect(sql).toContain("octet_length(content)");
    expect(sql).not.toMatch(/SELECT\s+key, filename, content/);
    expect(dbQuery.mock.calls[0][1]).toEqual(["apple-music"]);
  });

  it("reads one file, or null", async () => {
    const row = { filename: "c.txt", content: Buffer.from("abc"), updated_at: new Date() };
    dbQuery.mockResolvedValueOnce({ rows: [row] });
    await expect(providerSecretFileRepository.get("apple-music", "cookies")).resolves.toBe(row);
    expect(dbQuery).toHaveBeenCalledWith(expect.stringContaining("provider_id = $1 AND key = $2"), [
      "apple-music",
      "cookies",
    ]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    await expect(providerSecretFileRepository.get("apple-music", "none")).resolves.toBeNull();
  });

  it("replaces a file with an upsert and returns its metadata", async () => {
    const meta = { key: "cookies", filename: "c.txt", size_bytes: 3, updated_at: new Date() };
    dbQuery.mockResolvedValue({ rows: [meta] });
    const content = Buffer.from("abc");
    await expect(
      providerSecretFileRepository.put("apple-music", "cookies", "c.txt", content),
    ).resolves.toBe(meta);
    expect(dbQuery).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT (provider_id, key)"),
      ["apple-music", "cookies", "c.txt", content],
    );
  });

  it("deletes a file", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await providerSecretFileRepository.delete("apple-music", "cookies");
    expect(dbQuery).toHaveBeenCalledWith(expect.stringContaining("DELETE FROM"), [
      "apple-music",
      "cookies",
    ]);
  });
});
