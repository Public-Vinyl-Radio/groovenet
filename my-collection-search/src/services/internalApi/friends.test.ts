import { describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("../http", () => ({ http: httpMock, streamLines: vi.fn() }));

import { updateLibrarySettings } from "./friends";

describe("updateLibrarySettings (#1384)", () => {
  it("PATCHes the library's settings as JSON", async () => {
    httpMock.mockResolvedValue({ friend_id: 4, import_wantlist: true });
    await expect(updateLibrarySettings(4, { import_wantlist: true })).resolves.toEqual({
      friend_id: 4,
      import_wantlist: true,
    });
    expect(httpMock).toHaveBeenCalledWith("/api/friends/libraries/4", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ import_wantlist: true }),
    });
  });
});
