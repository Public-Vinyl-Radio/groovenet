import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const manifest = vi.hoisted(() => ({
  deleteRelease: vi.fn((_u: string, id: string) => id !== "9"),
  getManifestPath: vi.fn(() => "/tmp/manifest.json"),
  getManifestReleaseIds: vi.fn(() => ["1", "2", "3"]),
  saveManifest: vi.fn(),
  parseManifestFile: vi.fn(() => ({ username: "dj", manifest: { deletedReleaseIds: ["0"] } })),
  getManifestFiles: vi.fn(() => ["manifest.json"]),
}));
const cleanup = vi.hoisted(() => ({ cleanupDiscogsReleases: vi.fn() }));
vi.mock("@/server/services/discogsManifestService", () => manifest);
vi.mock("@/server/services/discogsCleanupService", () => cleanup);

import { POST } from "../route";

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/discogs/delete-releases", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/discogs/delete-releases", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cleanup.cleanupDiscogsReleases.mockResolvedValue({
      deletedTrackIds: ["1-A1"],
      deletedTracksCount: 1,
      keptReleaseIds: ["3"],
    });
  });

  it("deletes files only for releases the cleanup deleted, keeping wanted and passed ones (#1384)", async () => {
    const res = await post({ username: "dj", releaseIds: ["1", "3", "9"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      message: "Deleted 3 releases",
      deletedFiles: ["1"],
      failedDeletes: ["9"],
      deletedTrackIds: ["1-A1"],
      deletedFromDb: 1,
      keptReleaseIds: ["3"],
    });
    expect(manifest.deleteRelease.mock.calls.map((c) => c[1])).toEqual(["1", "9"]);
    expect(manifest.saveManifest).toHaveBeenCalledWith(
      "/tmp/manifest.json",
      ["2"],
      ["0", "1", "3", "9"],
    );
  });

  it("returns 400 without a username or releaseIds array", async () => {
    expect((await post({ username: "dj" })).status).toBe(400);
    expect(cleanup.cleanupDiscogsReleases).not.toHaveBeenCalled();
  });

  it("returns 500 when the cleanup fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    cleanup.cleanupDiscogsReleases.mockRejectedValueOnce(new Error("db down"));
    const res = await post({ username: "dj", releaseIds: ["1"] });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
  });
});
