import { beforeEach, describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: httpMock }));

import { addToWantlist, removeFromWantlist } from "./wantlist";

beforeEach(() => httpMock.mockReset().mockResolvedValue({}));

describe("wantlist API wrappers (#1416)", () => {
  it("posts the release with notes only when given", async () => {
    await addToWantlist("9", "first press");
    expect(httpMock).toHaveBeenLastCalledWith("/api/wantlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ release_id: "9", notes: "first press" }),
    });
    await addToWantlist("9");
    expect(JSON.parse(httpMock.mock.calls[1][1].body)).toEqual({ release_id: "9" });
  });

  it("deletes the release's want", async () => {
    await removeFromWantlist("9/x");
    expect(httpMock).toHaveBeenCalledWith("/api/wantlist/9%2Fx", { method: "DELETE" });
  });
});
