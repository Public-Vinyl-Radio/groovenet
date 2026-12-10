import { beforeEach, describe, expect, it, vi } from "vitest";

const httpMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/http", () => ({ http: httpMock }));

import { buildExplore, getExplore, logExploreEvents, wantExplorePick } from "./explore";

beforeEach(() => httpMock.mockReset().mockResolvedValue({}));

const body = (call: number) => JSON.parse(httpMock.mock.calls[call][1].body);

describe("Explore API wrappers (#1438)", () => {
  it("reads a page of the cached result", async () => {
    await getExplore("afro beat", { limit: 24, offset: 48 });
    expect(httpMock).toHaveBeenCalledWith("/api/explore?genre=afro+beat&limit=24&offset=48");
  });

  it("starts a build, refreshing only when asked", async () => {
    await buildExplore("afrobeat", { limit: 24 });
    expect(httpMock.mock.calls[0][0]).toBe("/api/explore");
    expect(body(0)).toEqual({ genre: "afrobeat", limit: 24 });
    await buildExplore("afrobeat", { limit: 24, refresh: true });
    expect(body(1)).toEqual({ genre: "afrobeat", limit: 24, refresh: true });
  });

  it("wants a pick by release, else by master", async () => {
    await wantExplorePick("Afrobeat", { master_id: 1, release_id: 2 });
    expect(body(0)).toEqual({ topic: "Afrobeat", release_id: 2 });
    await wantExplorePick("Afrobeat", { master_id: 1, release_id: null });
    expect(body(1)).toEqual({ topic: "Afrobeat", master_id: 1 });
  });

  it("logs events, and skips an empty batch", async () => {
    await logExploreEvents([]);
    expect(httpMock).not.toHaveBeenCalled();
    await logExploreEvents([{ kind: "shown", topic: "Afrobeat", discogs_master_id: 1 }]);
    expect(httpMock.mock.calls[0][0]).toBe("/api/explorations/events");
    expect(body(0).events).toHaveLength(1);
  });
});
