import { beforeEach, describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: httpMock }));

import { fetchImports, resolveImport, scanImports } from "./imports";

beforeEach(() => httpMock.mockReset().mockResolvedValue({}));

describe("imports API client (#1679)", () => {
  it("reads the review list uncached", async () => {
    await fetchImports();
    expect(httpMock).toHaveBeenCalledWith("/api/imports", { method: "GET", cache: "no-store" });
  });

  it("settles an import with a JSON body", async () => {
    await resolveImport(4, { action: "skip" });
    expect(httpMock).toHaveBeenCalledWith("/api/imports/4", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "skip" }),
    });
  });

  it("asks for a scan", async () => {
    await scanImports();
    expect(httpMock).toHaveBeenCalledWith("/api/imports/scan", { method: "POST" });
  });
});
