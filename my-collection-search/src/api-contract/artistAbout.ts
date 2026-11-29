import { z } from "zod";
import {
  artistAboutSchema,
  artistBioUpdateSchema,
  artistAboutBackfillRequestSchema,
  artistAboutBackfillRunSchema,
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
export const artistAboutContracts: ApiContractRoute[] = [
  {
    operationId: "updateArtistBio",
    method: "patch",
    path: "/api/artists/{slug}/about",
    summary: "Edit the artist bio, preserving it across Discogs backfills",
    tags: ["Artists"],
    paramsSchema: z.object({ slug: z.string() }),
    bodySchema: artistBioUpdateSchema,
    successSchema: artistAboutSchema,
    errorSchema,
    openapi: {
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/ArtistBioUpdate" } },
        },
      },
      responses: {
        "200": response("ArtistAbout"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "uploadArtistImage",
    method: "post",
    path: "/api/artists/{slug}/image",
    summary: "Upload or replace a locally stored artist image (JPEG, PNG, WebP; 5MB)",
    tags: ["Artists"],
    paramsSchema: z.object({ slug: z.string() }),
    successSchema: artistAboutSchema,
    errorSchema,
    openapi: {
      parameters: [{ name: "slug", in: "path", required: true, schema: { type: "string" } }],
      requestBody: {
        required: true,
        content: {
          "multipart/form-data": {
            schema: {
              type: "object",
              required: ["file"],
              properties: { file: { type: "string", format: "binary" } },
            },
          },
        },
      },
      responses: {
        "200": response("ArtistAbout"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "startArtistAboutBackfill",
    method: "post",
    path: "/api/artists/about/backfill",
    summary:
      "Fetch missing Discogs artist profiles and images, explicitly opting in; scoped, resumable and rate limited",
    tags: ["Artists"],
    bodySchema: artistAboutBackfillRequestSchema,
    successSchema: artistAboutBackfillRunSchema,
    errorSchema,
    openapi: {
      requestBody: {
        required: false,
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/ArtistAboutBackfillRequest" },
          },
        },
      },
      responses: {
        "202": response("ArtistAboutBackfillRun"),
        "400": response("ApiError"),
        "409": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "getArtistAboutBackfillRun",
    method: "get",
    path: "/api/artists/about/backfill/{runId}",
    summary: "Progress for one artist backfill",
    tags: ["Artists"],
    paramsSchema: z.object({ runId: z.string() }),
    successSchema: artistAboutBackfillRunSchema,
    errorSchema,
    openapi: {
      parameters: [{ name: "runId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": response("ArtistAboutBackfillRun"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
];
