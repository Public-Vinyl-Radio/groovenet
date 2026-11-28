import {
  albumAboutBackfillRequestSchema,
  albumAboutBackfillRunSchema,
  albumAboutQuerySchema,
  albumAboutSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// "About this record" (#1331). Components come from `albumAboutJsonSchemas`.

const apiError = z.object({ error: z.string() });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (description: string, name: string) => ({
  description,
  content: { "application/json": { schema: ref(name) } },
});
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

export const albumAboutContracts: ApiContractRoute[] = [
  {
    operationId: "getAlbumAbout",
    method: "get",
    path: "/api/albums/{releaseId}/about",
    summary:
      "Credits by role, original year vs. this pressing, cleaned notes and companies, from the saved Discogs release",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumAboutQuerySchema,
    successSchema: albumAboutSchema,
    errorSchema: apiError,
    openapi: {
      parameters: [
        { name: "releaseId", in: "path", required: true, schema: { type: "string" } },
        { name: "friend_id", in: "query", required: true, schema: { type: "integer", minimum: 1 } },
      ],
      responses: {
        "200": json(
          "The album's facts; `parsed: false` before its release file was read",
          "AlbumAbout",
        ),
        "400": errorResponse("Missing or invalid friend_id"),
        "404": errorResponse("Album not found in this library"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "startAlbumAboutBackfill",
    method: "post",
    path: "/api/albums/about/backfill",
    summary:
      "Parse every saved Discogs release into album facts, then fetch missing master years (rate limited)",
    tags: ["Albums"],
    bodySchema: albumAboutBackfillRequestSchema,
    successSchema: albumAboutBackfillRunSchema,
    errorSchema: apiError,
    openapi: {
      requestBody: {
        required: false,
        content: { "application/json": { schema: ref("AlbumAboutBackfillRequest") } },
      },
      responses: {
        "202": json("Run started; poll the run for progress", "AlbumAboutBackfillRun"),
        "400": errorResponse("Invalid request"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "getAlbumAboutBackfillRun",
    method: "get",
    path: "/api/albums/about/backfill/{runId}",
    summary: "Progress and report for one album facts backfill",
    tags: ["Albums"],
    paramsSchema: z.object({ runId: z.string() }),
    successSchema: albumAboutBackfillRunSchema,
    errorSchema: apiError,
    openapi: {
      parameters: [{ name: "runId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": json("Run counters", "AlbumAboutBackfillRun"),
        "404": errorResponse("Run not found or expired"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
