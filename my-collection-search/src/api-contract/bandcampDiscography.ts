import {
  bandcampDiscographyQuerySchema,
  bandcampDiscographyResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// An artist's Bandcamp discography (#1430). The component comes from
// `bandcampDiscographyJsonSchemas`. Owner profile only: a lookup reads
// Bandcamp (paced, cached) and writes to the exploration log.

const errorResponse = (description: string) => ({
  description,
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: { error: { type: "string" }, code: { type: "string" } },
        required: ["error"],
      },
    },
  },
});

const errorSchema = z.object({ error: z.string(), code: z.string().optional() });

export const bandcampDiscographyContracts: ApiContractRoute[] = [
  {
    operationId: "getArtistBandcampDiscography",
    method: "get",
    path: "/api/artists/{slug}/bandcamp",
    summary:
      "An artist's Bandcamp releases, matched to the library and to the cached Discogs discography",
    tags: ["Explorations"],
    paramsSchema: z.object({ slug: z.string().trim().min(1).max(200) }),
    querySchema: bandcampDiscographyQuerySchema,
    successSchema: bandcampDiscographyResponseSchema,
    errorSchema,
    openapi: {
      parameters: [
        {
          name: "slug",
          in: "path",
          required: true,
          description: "A library artist slug, or a Discogs artist id for an artist not in it",
          schema: { type: "string" },
        },
        {
          name: "refresh",
          in: "query",
          required: false,
          description: "Ask Bandcamp again even when the cache is fresh",
          schema: { type: "string", enum: ["true", "false", "1", "0"] },
        },
        {
          name: "topic",
          in: "query",
          required: false,
          description: "The dig this lookup belongs to, for the exploration log",
          schema: { type: "string" },
        },
      ],
      responses: {
        "200": {
          description:
            "The artist's Bandcamp page comes only from their Discogs links. `state` says when there is no link, the library's Bandcamp lookup is off, or Bandcamp could not be read",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/BandcampDiscographyResponse" },
            },
          },
        },
        "400": errorResponse("Invalid query"),
        "403": errorResponse("Owner profile required"),
        "404": errorResponse("Unknown artist"),
        "409": errorResponse("A Discogs artist id was given and the server has no Discogs token"),
        "502": errorResponse("Discogs refused or failed the request"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
