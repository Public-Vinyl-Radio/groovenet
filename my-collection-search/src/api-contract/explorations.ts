import {
  explorationEventsRequestSchema,
  explorationEventsResponseSchema,
  explorationListQuerySchema,
  explorationListResponseSchema,
  explorationSubjectsQuerySchema,
  explorationSubjectsResponseSchema,
  explorationTopicsResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// The exploration log (#1437). The components come from
// `explorationJsonSchemas`. Reads are the current profile's own events;
// writes need the owner profile for now.

const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { error: { type: "string" } },
        required: ["error"],
      },
    },
  },
});

const json = (ref: string, description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
});

const errorSchema = z.object({ error: z.string() });

const readErrors = {
  "400": errorResponse("Invalid query"),
  "403": errorResponse("Profile required"),
  "500": errorResponse("Server error"),
};

export const explorationContracts: ApiContractRoute[] = [
  {
    operationId: "logExplorationEvents",
    method: "post",
    path: "/api/explorations/events",
    summary:
      "Log a batch of exploration events (shown, viewed, wanted, passed, not interested, notes) for the owner profile",
    tags: ["Explorations"],
    bodySchema: explorationEventsRequestSchema,
    successSchema: explorationEventsResponseSchema,
    errorSchema,
    openapi: {
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/ExplorationEventsRequest" },
          },
        },
      },
      responses: {
        "200": json(
          "ExplorationEventsResponse",
          "Logged. An event without a source takes the calling client's (cli, mcp), else genre_explore",
        ),
        "400": errorResponse("Invalid JSON or event (every kind but note needs a Discogs id)"),
        "403": errorResponse("Owner profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "listExplorations",
    method: "get",
    path: "/api/explorations",
    summary: "The current profile's exploration log, newest first",
    tags: ["Explorations"],
    querySchema: explorationListQuerySchema,
    successSchema: explorationListResponseSchema,
    errorSchema,
    openapi: {
      parameters: [
        {
          name: "topic",
          in: "query",
          required: false,
          description: "A dig's topic, matched case-insensitively",
          schema: { type: "string" },
        },
        {
          name: "kind",
          in: "query",
          required: false,
          description: "One kind or several, comma-separated",
          schema: { type: "string" },
        },
        {
          name: "since",
          in: "query",
          required: false,
          description: "ISO 8601 time; only events at or after it",
          schema: { type: "string", format: "date-time" },
        },
        {
          name: "limit",
          in: "query",
          required: false,
          description: "At most this many (default 50)",
          schema: { type: "integer", minimum: 1, maximum: 500 },
        },
      ],
      responses: {
        "200": json("ExplorationListResponse", "Newest first"),
        ...readErrors,
      },
    },
  },
  {
    operationId: "listExplorationTopics",
    method: "get",
    path: "/api/explorations/topics",
    summary: "Each topic the current profile explored, with counts by kind and last activity",
    tags: ["Explorations"],
    successSchema: explorationTopicsResponseSchema,
    errorSchema,
    openapi: {
      responses: {
        "200": json("ExplorationTopicsResponse", "Most recently active first"),
        ...readErrors,
      },
    },
  },
  {
    operationId: "getExplorationSubjects",
    method: "get",
    path: "/api/explorations/subjects",
    summary:
      "The current profile's latest state for a set of Discogs subjects: counts by kind, last action, dismissed",
    tags: ["Explorations"],
    querySchema: explorationSubjectsQuerySchema,
    successSchema: explorationSubjectsResponseSchema,
    errorSchema,
    openapi: {
      parameters: [
        {
          name: "ids",
          in: "query",
          required: true,
          description:
            "Comma-separated type:id, type one of master, release, artist, label (at most 500)",
          schema: { type: "string" },
        },
      ],
      responses: {
        "200": json("ExplorationSubjectsResponse", "Only subjects with events, in the order asked"),
        ...readErrors,
      },
    },
  },
];
