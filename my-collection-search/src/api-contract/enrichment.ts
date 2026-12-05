import { z } from "zod";
import {
  providerAlbumMetadataBodySchema,
  providerAlbumMetadataResponseSchema,
  providerAppleMusicAlbumMatchBodySchema,
  providerAppleMusicAlbumMatchResponseSchema,
  trackBulkUpdateBodySchema,
  trackBulkUpdateResponseSchema,
} from "./schemas";
import type { ApiContractRoute } from "./routes";

// Album enrichment (#1390). Components come from `providerJsonSchemas` and `trackJsonSchemas`.

const apiError = z.object({ error: z.string() });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const jsonBody = (name: string) => ({
  required: true,
  content: { "application/json": { schema: ref(name) } },
});
const json = (description: string, name: string) => ({
  description,
  content: { "application/json": { schema: ref(name) } },
});
const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": {
      schema: { type: "object", properties: { error: { type: "string" } }, required: ["error"] },
    },
  },
});

export const enrichmentContracts: ApiContractRoute[] = [
  {
    operationId: "generateProviderOpenAiAlbumMetadata",
    method: "post",
    path: "/api/providers/openai/album-metadata",
    summary:
      "Genres, descriptors and notes for every track of an album, from one OpenAI call (and one web search) per 15 tracks",
    tags: ["Providers"],
    bodySchema: providerAlbumMetadataBodySchema,
    successSchema: providerAlbumMetadataResponseSchema,
    errorSchema: apiError,
    openapi: {
      requestBody: jsonBody("ProviderAlbumMetadataRequest"),
      responses: {
        "200": json(
          "Suggestions keyed by track_id, and what they cost",
          "ProviderAlbumMetadataResponse",
        ),
        "400": errorResponse("Invalid body"),
        "404": errorResponse("None of the tracks were found"),
        "500": errorResponse("Provider or server error"),
      },
    },
  },
  {
    operationId: "matchProviderAppleMusicAlbum",
    method: "post",
    path: "/api/providers/apple-music/album-match",
    summary:
      "Find the album on Apple Music once and match its tracks to the album's tracklist by position, title and duration",
    tags: ["Providers"],
    bodySchema: providerAppleMusicAlbumMatchBodySchema,
    successSchema: providerAppleMusicAlbumMatchResponseSchema,
    errorSchema: apiError,
    openapi: {
      requestBody: jsonBody("ProviderAppleMusicAlbumMatchRequest"),
      responses: {
        "200": json("A match and its confidence per track", "ProviderAppleMusicAlbumMatchResponse"),
        "400": errorResponse("Invalid body"),
        "500": errorResponse("Provider or server error"),
      },
    },
  },
  {
    operationId: "bulkUpdateTracks",
    method: "patch",
    path: "/api/tracks/bulk",
    summary:
      "Apply several PATCH /api/tracks bodies in one request; each track succeeds or fails on its own",
    tags: ["Tracks"],
    bodySchema: trackBulkUpdateBodySchema,
    successSchema: trackBulkUpdateResponseSchema,
    errorSchema: apiError,
    openapi: {
      requestBody: jsonBody("TrackBulkUpdateRequest"),
      responses: {
        "200": json(
          "Each track's status, and the updated track when it saved",
          "TrackBulkUpdateResponse",
        ),
        "400": errorResponse("Invalid body"),
      },
    },
  },
];
