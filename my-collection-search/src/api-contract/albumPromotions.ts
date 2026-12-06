import {
  albumPromotionDetailSchema,
  albumPromotionIdParamsSchema,
  albumPromotionKeepResponseSchema,
  albumPromotionListQuerySchema,
  albumPromotionListResponseSchema,
  albumPromotionPromoteRequestSchema,
  albumPromotionPromoteResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// Wanted-album promotions (#1387). Components come from `albumPromotionJsonSchemas`.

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

const json = (description: string, ref: string) => ({
  description,
  content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
});

const idParameter = {
  name: "id",
  in: "path",
  required: true,
  schema: { type: "integer", minimum: 1 },
};

export const albumPromotionContracts: ApiContractRoute[] = [
  {
    operationId: "listAlbumPromotions",
    method: "get",
    path: "/api/albums/promotions",
    summary: "Wanted albums whose other pressing was bought, waiting for promote or keep both",
    tags: ["Albums"],
    querySchema: albumPromotionListQuerySchema,
    successSchema: albumPromotionListResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [
        {
          name: "friend_id",
          in: "query",
          required: false,
          schema: { type: "integer", minimum: 1 },
        },
        {
          name: "release_id",
          in: "query",
          required: false,
          description: "Promotions where this release is the wanted or the owned album",
          schema: { type: "string" },
        },
        {
          name: "status",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["pending", "promoted", "kept"], default: "pending" },
        },
      ],
      responses: {
        "200": json("Promotions, newest first", "AlbumPromotionList"),
        "400": errorResponse("Invalid friend_id, release_id or status"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "getAlbumPromotion",
    method: "get",
    path: "/api/albums/promotions/{id}",
    summary: "One promotion with both tracklists and the track mapping a promote would use",
    tags: ["Albums"],
    paramsSchema: albumPromotionIdParamsSchema,
    successSchema: albumPromotionDetailSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [idParameter],
      responses: {
        "200": json("The promotion; `mapping` is null once decided", "AlbumPromotionDetail"),
        "400": errorResponse("Invalid id"),
        "404": errorResponse("Promotion not found"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "promoteAlbumPromotion",
    method: "post",
    path: "/api/albums/promotions/{id}/promote",
    summary:
      "Move the wanted album's audio, ratings, plays, notes and playlist entries to the owned pressing (or a dry run)",
    tags: ["Albums"],
    paramsSchema: albumPromotionIdParamsSchema,
    bodySchema: albumPromotionPromoteRequestSchema,
    successSchema: albumPromotionPromoteResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [idParameter],
      requestBody: {
        required: false,
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/AlbumPromotionPromoteRequest" },
          },
        },
      },
      responses: {
        "200": json(
          "Promoted (or the dry run's mapping); a repeat returns the first result with `already_promoted`",
          "AlbumPromotionPromoteResponse",
        ),
        "400": errorResponse("Invalid id, body or pair fix"),
        "404": errorResponse("Promotion not found"),
        "409": errorResponse(
          "Both albums were kept, or the wanted album is no longer wanted or the other no longer owned",
        ),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "keepAlbumPromotion",
    method: "post",
    path: "/api/albums/promotions/{id}/keep",
    summary: "Keep both albums: the wanted one stays wanted and the pair is never offered again",
    tags: ["Albums"],
    paramsSchema: albumPromotionIdParamsSchema,
    successSchema: albumPromotionKeepResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [idParameter],
      responses: {
        "200": json("Kept", "AlbumPromotionKeepResponse"),
        "400": errorResponse("Invalid id"),
        "404": errorResponse("Promotion not found"),
        "409": errorResponse("Already promoted"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
