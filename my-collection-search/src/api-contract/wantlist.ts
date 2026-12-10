import {
  wantlistAddRequestSchema,
  wantlistAddResponseSchema,
  wantlistRemoveParamsSchema,
  wantlistRemoveQuerySchema,
  wantlistRemoveResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// Add to and remove from the Discogs wantlist (#1416). The components come from
// `wantlistJsonSchemas`. Owner only; the target is always the server account's
// library, so there is no friend_id.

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

export const wantlistContracts: ApiContractRoute[] = [
  {
    operationId: "addToWantlist",
    method: "post",
    path: "/api/wantlist",
    summary:
      "Add a release to the owner's Discogs wantlist and make it a wanted album now (owner only)",
    tags: ["Albums"],
    bodySchema: wantlistAddRequestSchema,
    successSchema: wantlistAddResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/WantlistAddRequest" } },
        },
      },
      responses: {
        "200": {
          description:
            "Discogs has the want. `outcome` is added, restored (a passed album), unchanged, or not_imported when the release could not be ingested yet (see `error`); the next import picks that up",
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/WantlistAddResponse" } },
          },
        },
        "400": errorResponse("Invalid release_id or notes"),
        "403": errorResponse("Owner profile required"),
        "404": errorResponse("Discogs has no such release"),
        "409": errorResponse(
          "The record is already in the collection, or the server has no Discogs token or account",
        ),
        "502": errorResponse("Discogs refused or failed the request; nothing changed here"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "removeFromWantlist",
    method: "delete",
    path: "/api/wantlist/{releaseId}",
    summary:
      "Remove a release from the owner's Discogs wantlist and mark its album passed now (owner only)",
    tags: ["Albums"],
    paramsSchema: wantlistRemoveParamsSchema,
    querySchema: wantlistRemoveQuerySchema,
    successSchema: wantlistRemoveResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [
        { name: "releaseId", in: "path", required: true, schema: { type: "string" } },
        {
          name: "topic",
          in: "query",
          required: false,
          description: "The dig this came from, for the exploration log (#1437)",
          schema: { type: "string" },
        },
        {
          name: "source",
          in: "query",
          required: false,
          description:
            "Where the removal came from, for the exploration log. Omitted: the calling client (cli, mcp), else album_page",
          schema: {
            type: "string",
            enum: ["genre_explore", "mcp", "cli", "album_page", "wantlist"],
          },
        },
      ],
      responses: {
        "200": {
          description:
            "Off the wantlist. A release that was not on it, or an album that is not wanted, is `unchanged`, not an error",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/WantlistRemoveResponse" },
            },
          },
        },
        "400": errorResponse("Invalid release id, topic or source"),
        "403": errorResponse("Owner profile required"),
        "409": errorResponse("The server has no Discogs token or account"),
        "502": errorResponse("Discogs refused or failed the request; nothing changed here"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
