import {
  ALBUM_OF_THE_DAY_MAX_DAYS,
  albumOfTheDayOpenBodySchema,
  albumOfTheDayOpenResponseSchema,
  ALBUM_OF_THE_DAY_MAX_STATS_DAYS,
  albumOfTheDayStatsQuerySchema,
  albumOfTheDayStatsResponseSchema,
  albumOfTheDayQuerySchema,
  albumOfTheDayResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// Album of the day (#1627). The component comes from `albumOfTheDayJsonSchemas`.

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

export const albumOfTheDayContracts: ApiContractRoute[] = [
  {
    operationId: "getAlbumsOfTheDay",
    method: "get",
    path: "/api/albums/of-the-day",
    summary: "The calling profile's recent album-of-the-day picks and what came of them",
    tags: ["Albums"],
    querySchema: albumOfTheDayQuerySchema,
    successSchema: albumOfTheDayResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [
        {
          name: "date",
          in: "query",
          required: false,
          description:
            "The last local date (YYYY-MM-DD). Omitted: today, in the install's time zone",
          schema: { type: "string", format: "date" },
        },
        {
          name: "days",
          in: "query",
          required: false,
          description: "How many days back from date, newest first. Omitted: 7",
          schema: { type: "integer", minimum: 1, maximum: ALBUM_OF_THE_DAY_MAX_DAYS },
        },
      ],
      responses: {
        "200": {
          description:
            "Days with their picks (slot 1 is the headline), hits, and the vinyl-day counts once evaluated",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AlbumOfTheDayResponse" },
            },
          },
        },
        "400": errorResponse("Invalid date or days"),
        "401": errorResponse("Profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "openAlbumOfTheDayPick",
    method: "post",
    path: "/api/albums/of-the-day/open",
    summary: "Record that a pick's card was opened on iOS or the web (the first open sticks)",
    tags: ["Albums"],
    bodySchema: albumOfTheDayOpenBodySchema,
    successSchema: albumOfTheDayOpenResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      responses: {
        "200": {
          description: "When the card was first opened",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AlbumOfTheDayOpenResponse" },
            },
          },
        },
        "400": errorResponse("Invalid date or slot"),
        "401": errorResponse("Profile required"),
        "404": errorResponse("The profile has no such pick"),
        "500": errorResponse("Server error"),
      },
    },
  },
  {
    operationId: "getAlbumOfTheDayStats",
    method: "get",
    path: "/api/albums/of-the-day/stats",
    summary:
      "Per-engine hit rates for album of the day, the random baseline and the vinyl-day rate",
    tags: ["Albums"],
    querySchema: albumOfTheDayStatsQuerySchema,
    successSchema: albumOfTheDayStatsResponseSchema,
    errorSchema: z.object({ error: z.string() }),
    openapi: {
      parameters: [
        {
          name: "days",
          in: "query",
          required: false,
          description: "How many local days back, today included. Omitted: 90. Not with since",
          schema: { type: "integer", minimum: 1, maximum: ALBUM_OF_THE_DAY_MAX_STATS_DAYS },
        },
        {
          name: "since",
          in: "query",
          required: false,
          description: "The first local date to count (YYYY-MM-DD). Not with days",
          schema: { type: "string", format: "date" },
        },
      ],
      responses: {
        "200": {
          description:
            "Per engine: picks shown, hit rate with sample size, hit rate by slot and Ollama fallbacks; the random baseline; the vinyl-day rate before and after the first pick",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/AlbumOfTheDayStatsResponse" },
            },
          },
        },
        "400": errorResponse("Invalid days or since"),
        "401": errorResponse("Profile required"),
        "500": errorResponse("Server error"),
      },
    },
  },
];
