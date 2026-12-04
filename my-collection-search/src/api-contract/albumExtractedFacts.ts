import { z } from "zod";
import {
  albumExtractedFactsQuerySchema,
  albumExtractedFactsSchema,
  albumFactsBackfillEstimateQuerySchema,
  albumFactsBackfillEstimateSchema,
  albumFactsBackfillRequestSchema,
  albumFactsBackfillRunSchema,
  extractedFactUpdateSchema,
  localModelSettingsSchema,
  localModelSettingsUpdateSchema,
} from "@groovenet/contracts";
import type { ApiContractRoute } from "./routes";

const errorSchema = z.object({ error: z.string() });
const response = (name: string) => ({
  description: name,
  content: {
    "application/json": {
      schema:
        name === "ApiError"
          ? { type: "object", properties: { error: { type: "string" } }, required: ["error"] }
          : { $ref: `#/components/schemas/${name}` },
    },
  },
});
const jsonBody = (name: string, required = true) => ({
  required,
  content: { "application/json": { schema: { $ref: `#/components/schemas/${name}` } } },
});
const releaseId = { name: "releaseId", in: "path", required: true, schema: { type: "string" } };
const friendId = {
  name: "friend_id",
  in: "query",
  required: true,
  schema: { type: "integer", minimum: 1 },
};
const optional = (name: string, schema: Record<string, unknown>) => ({
  name,
  in: "query",
  required: false,
  schema,
});

/** Album facts extracted by a local model (#1334), and the setting that allows it. */
export const albumExtractedFactsContracts: ApiContractRoute[] = [
  {
    operationId: "getLocalModelSettings",
    method: "get",
    path: "/api/settings/local-model",
    summary: "Whether album text may go to the local model, which model, and why not when it can't",
    tags: ["Settings"],
    successSchema: localModelSettingsSchema,
    errorSchema,
    openapi: { responses: { "200": response("LocalModelSettings"), "500": response("ApiError") } },
  },
  {
    operationId: "updateLocalModelSettings",
    method: "put",
    path: "/api/settings/local-model",
    summary: "Turn local-model fact extraction on or off (owner only; off by default)",
    tags: ["Settings"],
    bodySchema: localModelSettingsUpdateSchema,
    successSchema: localModelSettingsSchema,
    errorSchema,
    openapi: {
      requestBody: jsonBody("LocalModelSettingsUpdate"),
      responses: {
        "200": response("LocalModelSettings"),
        "400": response("ApiError"),
        "403": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "getAlbumExtractedFacts",
    method: "get",
    path: "/api/albums/{releaseId}/extracted-facts",
    summary:
      "Scene, region, vocals, instrumentation and notable facts a local model extracted, each with its source passage",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumExtractedFactsQuerySchema,
    successSchema: albumExtractedFactsSchema,
    errorSchema,
    openapi: {
      parameters: [releaseId, friendId],
      responses: {
        "200": response("AlbumExtractedFacts"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "updateAlbumExtractedFact",
    method: "patch",
    path: "/api/albums/{releaseId}/extracted-facts/{factId}",
    summary:
      "Edit, reset or hide one extracted fact for every library (owner only); kept across re-extraction",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string(), factId: z.string() }),
    querySchema: albumExtractedFactsQuerySchema,
    bodySchema: extractedFactUpdateSchema,
    successSchema: albumExtractedFactsSchema,
    errorSchema,
    openapi: {
      parameters: [
        releaseId,
        { name: "factId", in: "path", required: true, schema: { type: "integer", minimum: 1 } },
        friendId,
      ],
      requestBody: jsonBody("ExtractedFactUpdate"),
      responses: {
        "200": response("AlbumExtractedFacts"),
        "400": response("ApiError"),
        "403": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "estimateAlbumFactsBackfill",
    method: "get",
    path: "/api/albums/extracted-facts/backfill/estimate",
    summary:
      "Albums a fact extraction run would send to the local model, and the time it should take; calls no model",
    tags: ["Albums"],
    querySchema: albumFactsBackfillEstimateQuerySchema,
    successSchema: albumFactsBackfillEstimateSchema,
    errorSchema,
    openapi: {
      parameters: [
        optional("friend_id", { type: "integer", minimum: 1 }),
        optional("limit", { type: "integer", minimum: 1, maximum: 10000 }),
        optional("release_id", { type: "string" }),
        optional("force", { type: "boolean" }),
      ],
      responses: {
        "200": response("AlbumFactsBackfillEstimate"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "409": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "startAlbumFactsBackfill",
    method: "post",
    path: "/api/albums/extracted-facts/backfill",
    summary:
      "Extract album facts with the local model; refused while the setting is off or Ollama is unavailable",
    tags: ["Albums"],
    bodySchema: albumFactsBackfillRequestSchema,
    successSchema: albumFactsBackfillRunSchema,
    errorSchema,
    openapi: {
      requestBody: jsonBody("AlbumFactsBackfillRequest", false),
      responses: {
        "202": response("AlbumFactsBackfillRun"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "409": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "getAlbumFactsBackfillRun",
    method: "get",
    path: "/api/albums/extracted-facts/backfill/{runId}",
    summary: "Progress for one album fact extraction run",
    tags: ["Albums"],
    paramsSchema: z.object({ runId: z.string() }),
    successSchema: albumFactsBackfillRunSchema,
    errorSchema,
    openapi: {
      parameters: [{ name: "runId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": response("AlbumFactsBackfillRun"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
];
