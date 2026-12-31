import { beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({ listTrash: vi.fn(), restoreTrash: vi.fn(), emptyTrash: vi.fn() }));
vi.mock("@/server/services/audioTrashService", () => svc);

import { GET, POST } from "./route";

const action = {
  action: "restore",
  files: 1,
  size_bytes: 5,
  tracks_relinked: 1,
  skipped: [],
};
const post = (body: unknown) =>
  POST(
    new Request("http://x/api/system/storage/trash", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("GET /api/system/storage/trash", () => {
  it("lists the trash", async () => {
    const list = { retention_days: 30, file_count: 0, size_bytes: 0, batches: [] };
    svc.listTrash.mockResolvedValue(list);
    const res = await GET();
    expect(await res.json()).toEqual(list);
  });

  it("is a 500 when it cannot be read", async () => {
    svc.listTrash.mockRejectedValue(new Error("x"));
    expect((await GET()).status).toBe(500);
  });
});

describe("POST /api/system/storage/trash", () => {
  it("restores one batch or all of them", async () => {
    svc.restoreTrash.mockResolvedValue(action);
    expect((await post({ action: "restore", batch_id: "b" })).status).toBe(200);
    expect(svc.restoreTrash).toHaveBeenCalledWith("b", { track: { request: expect.any(Request) } });
    await post({ action: "restore" });
    expect(svc.restoreTrash).toHaveBeenLastCalledWith(undefined, expect.anything());
  });

  it("empties the trash", async () => {
    svc.emptyTrash.mockResolvedValue({ ...action, action: "empty", tracks_relinked: 0 });
    const res = await post({ action: "empty" });
    expect((await res.json()).action).toBe("empty");
    expect(svc.restoreTrash).not.toHaveBeenCalled();
  });

  it.each([
    ["not json", "{"],
    ["unknown action", { action: "burn" }],
    ["no body", null],
  ])("rejects %s", async (_n, body) => {
    expect((await post(body)).status).toBe(400);
  });

  it("is a 500 when the action fails", async () => {
    svc.emptyTrash.mockRejectedValue(new Error("x"));
    expect((await post({ action: "empty" })).status).toBe(500);
  });
});
