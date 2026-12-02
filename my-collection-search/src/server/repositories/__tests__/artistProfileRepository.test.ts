import { beforeEach, describe, expect, it, vi } from "vitest";
const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery: query }));
import { ArtistProfileRepository } from "../artistProfileRepository";
const repo = new ArtistProfileRepository();
beforeEach(() => query.mockResolvedValue({ rows: [] }));
describe("artist profile repository", () => {
  it("reads absent and present profiles", async () => {
    expect(await repo.get(4)).toBeNull();
    query.mockResolvedValueOnce({ rows: [{ bio: "Text" }] });
    expect(await repo.get(4)).toEqual({ bio: "Text" });
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("artist_id = $1"), [4]);
  });
  it("scopes the missing-only queue and caps requests", async () => {
    expect(await repo.candidates()).toEqual([]);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("p.fetched_at IS NULL"), [
      null,
      null,
    ]);
    await repo.candidates(6, 10);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("a.friend_id = $1"), [6, 10]);
  });
  it("stores the raw payload with field-wise manual precedence and caches 404s", async () => {
    await repo.saveFetched(4, { urls: ["wiki"], members: [{ id: 1 }] }, "Bio", "/image");
    expect(query).toHaveBeenLastCalledWith(
      expect.stringContaining("artist_profiles.bio_source = 'manual'"),
      [4, { urls: ["wiki"], members: [{ id: 1 }] }, "Bio", "/image", "found"],
    );
    await repo.saveFetched(4, null, null, null);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("WHERE $4::text IS NOT NULL"), [
      4,
      null,
      null,
      null,
      "not_found",
    ]);
  });
  it("marks manual bio and image independently", async () => {
    await repo.saveBio(4, "");
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("bio_source = 'manual'"), [
      4,
      "",
    ]);
    await repo.saveImage(4, "/manual");
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("image_choice = 'manual'"), [
      4,
      "/manual",
    ]);
    expect(query.mock.lastCall?.[0]).toContain("VALUES ($1, 'manual', $2)");
  });
});
