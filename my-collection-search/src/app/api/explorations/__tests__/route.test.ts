import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const service = vi.hoisted(() => ({
  listExplorations: vi.fn(),
  logExplorations: vi.fn(),
  explorationTopics: vi.fn(),
  explorationSubjects: vi.fn(),
}));
const getCurrentUser = vi.hoisted(() => vi.fn());
vi.mock("@/server/auth/currentUser", () => ({ getCurrentUser }));
vi.mock("@/server/services/explorationService", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/explorationService")>()),
  ...service,
}));

import { GET as list } from "../route";
import { POST as logEvents } from "../events/route";
import { GET as topics } from "../topics/route";
import { GET as subjects } from "../subjects/route";

const get = (path: string) => new NextRequest(`http://app/api/explorations${path}`);
const post = (body: unknown, headers: Record<string, string> = {}) =>
  logEvents(
    new NextRequest("http://app/api/explorations/events", {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

const event = {
  id: 1,
  profile_id: "owner",
  friend_id: 6,
  created_at: "2026-12-09T10:00:00.000Z",
  topic: "Afrobeat",
  source: "mcp",
  kind: "passed",
  discogs_master_id: 12,
  discogs_release_id: null,
  discogs_artist_id: null,
  discogs_label_id: null,
  release_id: null,
  evidence: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  getCurrentUser.mockResolvedValue({ id: "owner", is_owner: true });
});

describe("GET /api/explorations (#1437)", () => {
  it("lists the current profile's events with the parsed filters", async () => {
    getCurrentUser.mockResolvedValue({ id: "guest", is_owner: false });
    service.listExplorations.mockResolvedValue([event]);
    const res = await list(get("?topic=Afrobeat&kind=passed,wanted&limit=10"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ events: [event] });
    expect(service.listExplorations).toHaveBeenCalledWith("guest", {
      topic: "Afrobeat",
      kind: ["passed", "wanted"],
      limit: 10,
    });
  });

  it("needs a profile, and refuses a bad query", async () => {
    getCurrentUser.mockResolvedValue(null);
    expect((await list(get(""))).status).toBe(403);
    getCurrentUser.mockResolvedValue({ id: "owner", is_owner: true });
    const res = await list(get("?kind=liked"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/^kind/);
    expect(service.listExplorations).not.toHaveBeenCalled();
  });

  it("answers 500 when the service fails", async () => {
    service.listExplorations.mockRejectedValue(new Error("db down"));
    const res = await list(get(""));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "db down" });
    service.listExplorations.mockRejectedValue("odd");
    expect(await (await list(get(""))).json()).toEqual({ error: "Unknown error" });
  });
});

describe("POST /api/explorations/events (#1437)", () => {
  const body = { events: [{ kind: "shown", topic: "Afrobeat", discogs_master_id: 12 }] };

  it("logs the batch for the owner, with the calling client as the default source", async () => {
    service.logExplorations.mockResolvedValue(1);
    const res = await post(body, { "X-Groovenet-Client": "mcp" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ logged: 1 });
    expect(service.logExplorations).toHaveBeenCalledWith("owner", body.events, "mcp");
    await post(body);
    expect(service.logExplorations).toHaveBeenLastCalledWith("owner", body.events, "genre_explore");
  });

  it("is owner only", async () => {
    getCurrentUser.mockResolvedValue({ id: "guest", is_owner: false });
    const res = await post(body);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Owner profile required" });
    expect(service.logExplorations).not.toHaveBeenCalled();
  });

  it("refuses bad JSON and an event without a subject", async () => {
    expect((await post("{")).status).toBe(400);
    const notAnObject = await post([]);
    expect(notAnObject.status).toBe(400);
    expect((await notAnObject.json()).error).not.toMatch(/^\w+: /);
    const res = await post({ events: [{ kind: "passed" }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/master, release, artist or label/);
    expect(service.logExplorations).not.toHaveBeenCalled();
  });
});

describe("GET /api/explorations/topics and /subjects (#1437)", () => {
  it("summarises topics", async () => {
    const summary = {
      topic: "Afrobeat",
      counts: { shown: 3 },
      total: 3,
      first_at: "2026-12-01T00:00:00.000Z",
      last_at: "2026-12-09T00:00:00.000Z",
    };
    service.explorationTopics.mockResolvedValue([summary]);
    const res = await topics(get("/topics"));
    expect(await res.json()).toEqual({ topics: [summary] });
    expect(service.explorationTopics).toHaveBeenCalledWith("owner");
  });

  it("answers the latest state of the subjects asked", async () => {
    const state = {
      subject: "master:12",
      type: "master",
      id: 12,
      counts: { shown: 4 },
      last_kind: "shown",
      last_at: "2026-12-09T00:00:00.000Z",
      last_action: null,
      last_action_at: null,
      dismissed: false,
      topics: ["Afrobeat"],
    };
    service.explorationSubjects.mockResolvedValue([state]);
    const res = await subjects(get("/subjects?ids=master:12,release:3"));
    expect(await res.json()).toEqual({ subjects: [state] });
    expect(service.explorationSubjects).toHaveBeenCalledWith("owner", ["master:12", "release:3"]);
    expect((await subjects(get("/subjects?ids=track:1"))).status).toBe(400);
    expect((await subjects(get("/subjects"))).status).toBe(400);
  });
});
