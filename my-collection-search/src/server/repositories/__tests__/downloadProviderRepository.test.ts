import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadProviderRepository } from "../downloadProviderRepository";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

beforeEach(() => vi.resetAllMocks());

const upsert = {
  id: "apple-music",
  name: "Apple Music",
  version: "1.0.0",
  kind: "fetch",
  contract: 1,
  manifest: { id: "apple-music" },
  health: { state: "ok" },
};

describe("downloadProviderRepository (#1676)", () => {
  it("upserts a heartbeat, keeping enabled and first_seen_at", async () => {
    dbQuery.mockResolvedValue({ rows: [{ id: "apple-music" }] });
    expect(await downloadProviderRepository.upsertHeartbeat(upsert)).toEqual({ id: "apple-music" });
    const [sql, values] = dbQuery.mock.calls[0];
    expect(sql).toContain("ON CONFLICT (id) DO UPDATE");
    expect(sql).not.toMatch(/enabled\s*=\s*EXCLUDED/);
    expect(sql).not.toMatch(/first_seen_at\s*=\s*EXCLUDED/);
    expect(values).toEqual([
      "apple-music",
      "Apple Music",
      "1.0.0",
      "fetch",
      1,
      '{"id":"apple-music"}',
      '{"state":"ok"}',
    ]);
  });

  it("lists every provider by id", async () => {
    dbQuery.mockResolvedValue({ rows: [{ id: "a" }, { id: "b" }] });
    expect(await downloadProviderRepository.list()).toHaveLength(2);
    expect(dbQuery.mock.calls[0][0]).toContain("ORDER BY id");
  });

  it("gets one provider, or null", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ id: "a" }] });
    expect(await downloadProviderRepository.get("a")).toEqual({ id: "a" });
    expect(dbQuery.mock.calls[0][1]).toEqual(["a"]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    expect(await downloadProviderRepository.get("b")).toBeNull();
  });
});
