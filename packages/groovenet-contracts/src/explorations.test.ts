import { describe, expect, it } from "vitest";
import {
  EXPLORATION_ACTION_KINDS,
  EXPLORATION_DISMISS_KINDS,
  EXPLORATION_KINDS,
  EXPLORATION_SOURCES,
  explorationEventInputSchema,
  explorationEventSchema,
  explorationEventsRequestSchema,
  explorationJsonSchemas,
  explorationListQuerySchema,
  explorationSubjectStateSchema,
  explorationSubjectsQuerySchema,
  explorationTopicsResponseSchema,
} from "./explorations.js";
import { wantlistAddRequestSchema, wantlistRemoveQuerySchema } from "./wantlist.js";

describe("exploration log contracts (#1437)", () => {
  it("names the sources and kinds the issue decided", () => {
    expect(EXPLORATION_SOURCES).toEqual(["genre_explore", "mcp", "cli", "album_page", "wantlist"]);
    expect(EXPLORATION_KINDS).toContain("not_interested");
    for (const kind of EXPLORATION_DISMISS_KINDS) expect(EXPLORATION_ACTION_KINDS).toContain(kind);
    expect(EXPLORATION_ACTION_KINDS).not.toContain("shown");
  });

  it("accepts an event with a subject, a topic and evidence", () => {
    const event = {
      kind: "shown",
      topic: "  Afrobeat ",
      source: "mcp",
      discogs_master_id: 123,
      evidence: { score: 0.8, reason: "Same label" },
    };
    expect(explorationEventInputSchema.parse(event)).toEqual({ ...event, topic: "Afrobeat" });
  });

  it("needs a subject for every kind but a note, and text for a note", () => {
    const bad = explorationEventInputSchema.safeParse({ kind: "passed", topic: "x" });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].message).toMatch(/master, release, artist or label/);
    expect(
      explorationEventInputSchema.safeParse({ kind: "note", note: "dig deeper" }).success,
    ).toBe(true);
    expect(explorationEventInputSchema.safeParse({ kind: "note" }).success).toBe(false);
  });

  it("refuses unknown fields, bad ids and oversized evidence", () => {
    const base = { kind: "viewed", discogs_release_id: 5 };
    expect(explorationEventInputSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(
      explorationEventInputSchema.safeParse({ kind: "viewed", discogs_release_id: 0 }).success,
    ).toBe(false);
    expect(
      explorationEventInputSchema.safeParse({ kind: "viewed", discogs_label_id: 1.5 }).success,
    ).toBe(false);
    expect(explorationEventInputSchema.safeParse({ ...base, kind: "liked" }).success).toBe(false);
    expect(
      explorationEventInputSchema.safeParse({ ...base, evidence: { big: "x".repeat(8001) } })
        .success,
    ).toBe(false);
  });

  it("takes a batch of 1 to 500 events", () => {
    const one = { kind: "viewed", discogs_artist_id: 9 };
    expect(explorationEventsRequestSchema.safeParse({ events: [one] }).success).toBe(true);
    expect(explorationEventsRequestSchema.safeParse({ events: [] }).success).toBe(false);
    expect(explorationEventsRequestSchema.safeParse({ events: Array(501).fill(one) }).success).toBe(
      false,
    );
  });

  it("parses the list query: kinds comma-separated, an ISO since and a bounded limit", () => {
    expect(
      explorationListQuerySchema.parse({
        topic: "Afrobeat",
        kind: "passed, wanted",
        since: "2026-12-01T00:00:00Z",
        limit: "20",
      }),
    ).toEqual({
      topic: "Afrobeat",
      kind: ["passed", "wanted"],
      since: "2026-12-01T00:00:00Z",
      limit: 20,
    });
    expect(explorationListQuerySchema.safeParse({ kind: "liked" }).success).toBe(false);
    expect(explorationListQuerySchema.safeParse({ kind: " , " }).success).toBe(false);
    expect(explorationListQuerySchema.safeParse({ since: "yesterday" }).success).toBe(false);
    expect(explorationListQuerySchema.safeParse({ limit: "501" }).success).toBe(false);
  });

  it("parses subject ids as type:id", () => {
    expect(explorationSubjectsQuerySchema.parse({ ids: "master:1, release:22" })).toEqual({
      ids: ["master:1", "release:22"],
    });
    for (const ids of ["", "track:1", "master:0", "master:x", "master:1;drop"]) {
      expect(explorationSubjectsQuerySchema.safeParse({ ids }).success).toBe(false);
    }
  });

  it("describes events, topics and subject states as read", () => {
    const event = {
      id: 1,
      profile_id: "u",
      friend_id: null,
      created_at: "2026-12-09T00:00:00.000Z",
      topic: null,
      source: "cli",
      kind: "note",
      discogs_master_id: null,
      discogs_release_id: null,
      discogs_artist_id: null,
      discogs_label_id: null,
      release_id: null,
      evidence: { note: "x" },
    };
    expect(explorationEventSchema.parse(event)).toEqual(event);
    const topics = {
      topics: [{ topic: "Afrobeat", counts: { shown: 4 }, total: 4, first_at: "a", last_at: "b" }],
    };
    expect(explorationTopicsResponseSchema.parse(topics)).toEqual(topics);
    const state = {
      subject: "master:1",
      type: "master",
      id: 1,
      counts: { shown: 4 },
      last_kind: "shown",
      last_at: "b",
      last_action: null,
      last_action_at: null,
      dismissed: false,
      topics: ["Afrobeat"],
    };
    expect(explorationSubjectStateSchema.parse(state)).toEqual(state);
    expect(
      explorationSubjectStateSchema.safeParse({ ...state, last_action: "shown" }).success,
    ).toBe(false);
  });

  it("publishes JSON schemas for every component", () => {
    expect(Object.keys(explorationJsonSchemas)).toContain("ExplorationEventsRequest");
    expect(explorationJsonSchemas.ExplorationEvent).toHaveProperty("type", "object");
  });

  it("lets a wantlist add or remove carry a topic and source", () => {
    expect(
      wantlistAddRequestSchema.parse({ release_id: "7", topic: " Afrobeat ", source: "mcp" }),
    ).toEqual({ release_id: "7", topic: "Afrobeat", source: "mcp" });
    expect(wantlistAddRequestSchema.safeParse({ release_id: "7", source: "web" }).success).toBe(
      false,
    );
    expect(wantlistRemoveQuerySchema.parse({ topic: "Jazz" })).toEqual({ topic: "Jazz" });
    expect(wantlistRemoveQuerySchema.safeParse({ source: "x" }).success).toBe(false);
  });
});
