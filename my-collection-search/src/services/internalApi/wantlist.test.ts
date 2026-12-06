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
    await removeFromWantlist("249504");
    expect(httpMock).toHaveBeenCalledWith("/api/wantlist/249504", { method: "DELETE" });
  });

  it("refuses anything that is not a release id before building the URL", async () => {
    httpMock.mockClear();
    await expect(removeFromWantlist("9/../x")).rejects.toThrow("Invalid release id");
    expect(httpMock).not.toHaveBeenCalled();
  });
});
