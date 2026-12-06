import {
  albumBandcampDecisionSchema,
  albumBandcampSchema,
  albumMarketQuerySchema,
  albumMarketRefreshResponseSchema,
  albumMarketSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// "Where to buy" (#1396). The components come from `albumMarketJsonSchemas`.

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

const parameters = [
  { name: "releaseId", in: "path", required: true, schema: { type: "string" } },
  { name: "friend_id", in: "query", required: true, schema: { type: "integer", minimum: 1 } },
];

export const albumMarketContracts: ApiContractRoute[] = [
  {
    operationId: "getAlbumMarket",
    method: "get",
    path: "/api/albums/{releaseId}/market",
    summary:
      "Where to buy a wanted album: the last Discogs marketplace refresh (stored data, never calls Discogs)",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumMarketQuerySchema,
    successSchema: albumMarketSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters,
      responses: {
        "200": {
          description:
            "This pressing, the cheapest other vinyl pressing, a suggested VG+ price and the Repress and Deal verdicts; `enabled` is false when the library does not track prices",
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/AlbumMarket" } },
          },
        },
        "400": errorResponse("Missing or invalid friend_id"),
        "404": errorResponse("Album not found in this library"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "refreshAlbumMarket",
    method: "post",
    path: "/api/albums/{releaseId}/market",
    summary: "Refresh a wanted album's Discogs marketplace prices now (runs in the background)",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumMarketQuerySchema,
    successSchema: albumMarketRefreshResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters,
      responses: {
        "202": {
          description: "Queued, or a refresh was already running; poll GET for `refreshing`",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AlbumMarketRefreshResponse" },
            },
          },
        },
        "400": errorResponse("Missing or invalid friend_id"),
        "404": errorResponse("Album not found in this library"),
        "409": errorResponse(
          "The album is not wanted, the library does not track prices, or the server has no Discogs token",
        ),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "refreshAlbumBandcamp",
    method: "post",
    path: "/api/albums/{releaseId}/bandcamp",
    summary:
      "Look a wanted album up on Bandcamp now (unofficial, runs in the background); poll the market GET for `bandcamp.refreshing`",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumMarketQuerySchema,
    successSchema: albumMarketRefreshResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters,
      responses: {
        "202": {
          description: "Queued, or a lookup was already running",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AlbumMarketRefreshResponse" },
            },
          },
        },
        "400": errorResponse("Missing or invalid friend_id"),
        "404": errorResponse("Album not found in this library"),
        "409": errorResponse("The album is not wanted, or the library has the lookup off"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "decideAlbumBandcamp",
    method: "patch",
    path: "/api/albums/{releaseId}/bandcamp",
    summary:
      "Confirm or reject the album's Bandcamp match (owner only). A confirmed match is kept by refreshes; a rejected URL is never offered for this album again",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumMarketQuerySchema,
    bodySchema: albumBandcampDecisionSchema,
    successSchema: albumBandcampSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters,
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/AlbumBandcampDecision" } },
        },
      },
      responses: {
        "200": {
          description: "The Bandcamp row after the decision",
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/AlbumBandcamp" } },
          },
        },
        "400": errorResponse("Invalid friend_id or decision"),
        "403": errorResponse("Owner profile required"),
        "404": errorResponse("Album not found in this library"),
        "409": errorResponse("The album is not wanted, the lookup is off, or there is no match"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
