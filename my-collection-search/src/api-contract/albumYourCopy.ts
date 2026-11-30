import { albumYourCopyQuerySchema, albumYourCopySchema } from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// "Your copy" (#1332). The component comes from `albumYourCopyJsonSchemas`.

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

export const albumYourCopyContracts: ApiContractRoute[] = [
  {
    operationId: "getAlbumYourCopy",
    method: "get",
    path: "/api/albums/{releaseId}/your-copy",
    summary:
      "Your history with a record: when it was added, spins, care and the playlists you can see its tracks in",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumYourCopyQuerySchema,
    successSchema: albumYourCopySchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [
        { name: "releaseId", in: "path", required: true, schema: { type: "string" } },
        { name: "friend_id", in: "query", required: true, schema: { type: "integer", minimum: 1 } },
      ],
      responses: {
        "200": {
          description:
            "Events oldest first, plus playlists filtered to the requesting profile (a private playlist of someone else's is left out and not counted)",
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/AlbumYourCopy" } },
          },
        },
        "400": errorResponse("Missing or invalid friend_id"),
        "404": errorResponse("Album not found in this library"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
