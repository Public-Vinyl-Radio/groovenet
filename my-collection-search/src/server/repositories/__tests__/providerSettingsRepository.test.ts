import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery }));

import { providerSettingsRepository } from "../providerSettingsRepository";

beforeEach(() => vi.resetAllMocks());

describe("providerSettingsRepository", () => {
  it("reads a provider's values for a library, or null", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [{ values: { quality: "best" } }] });
    await expect(providerSettingsRepository.get("apple-music", 1)).resolves.toEqual({
      quality: "best",
    });
    expect(dbQuery).toHaveBeenCalledWith(expect.stringContaining("FROM provider_settings"), [
      "apple-music",
      1,
    ]);
    dbQuery.mockResolvedValueOnce({ rows: [] });
    await expect(providerSettingsRepository.get("apple-music", 2)).resolves.toBeNull();
  });

  it("replaces the values with an upsert", async () => {
    dbQuery.mockResolvedValue({ rows: [] });
    await providerSettingsRepository.put("apple-music", 1, { quality: "lossless" });
    expect(dbQuery).toHaveBeenCalledWith(
      expect.stringContaining("ON CONFLICT (provider_id, friend_id)"),
      ["apple-music", 1, '{"quality":"lossless"}'],
    );
  });
});
