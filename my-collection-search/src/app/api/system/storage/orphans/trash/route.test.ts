import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({ moveToTrash: vi.fn() }));
vi.mock("@/server/services/audioTrashService", () => svc);

import { POST } from "./route";

const done = {
  dry_run: false,
  batch_id: "20261230T101530Z-abcd",
  files: 2,
  size_bytes: 20,
  albums: 1,
  tracks_unlinked: 1,
  skipped: [{ target: "t2", reason: "in_playlist" }],
};
const post = (body: unknown) =>
  POST(
    new Request("http://x/api/system/storage/orphans/trash", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/system/storage/orphans/trash", () => {
  it("moves what the body names and returns the result", async () => {
    svc.moveToTrash.mockResolvedValue(done);
    const res = await post({ all_passed: true, dry_run: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(done);
    expect(svc.moveToTrash).toHaveBeenCalledWith(
      { all_passed: true, dry_run: true },
      { track: { request: expect.any(Request) } },
    );
  });

  it.each([
    ["not json", "{"],
    ["nothing chosen", {}],
    ["two choices", { all_passed: true, all_unmatched: true }],
    ["an empty path list", { paths: [] }],
    ["playlist tracks without albums", { all_passed: true, include_playlist_tracks: true }],
  ])("rejects %s", async (_name, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(svc.moveToTrash).not.toHaveBeenCalled();
  });

  it("accepts paths, and albums with the playlist second confirmation", async () => {
    svc.moveToTrash.mockResolvedValue(done);
    expect((await post({ paths: ["a.mp3"] })).status).toBe(200);
    const albums = {
      release_ids: [{ release_id: "R", friend_id: 1 }],
      include_playlist_tracks: true,
    };
    expect((await post(albums)).status).toBe(200);
  });

  it("is a 500 when the move fails", async () => {
    svc.moveToTrash.mockRejectedValue(new Error("disk"));
    expect((await post({ all_unmatched: true })).status).toBe(500);
  });
});
