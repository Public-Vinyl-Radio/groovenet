import {
  exploreBuildRequestSchema,
  exploreQuerySchema,
  exploreResponseSchema,
  exploreWantRequestSchema,
  wantlistAddResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// Explore on genre and style pages (#1438). Owner profile only, 409 without a
// Discogs token. The components come from `exploreJsonSchemas`.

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

const json = (ref: string, description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
});

const errorSchema = z.object({ error: z.string() });

const errors = {
  "400": errorResponse("Invalid query or body"),
  "403": errorResponse("Owner profile required"),
  "404": errorResponse("Unknown genre"),
  "409": errorResponse("No Discogs token on the server"),
  "500": errorResponse("Server error"),
};

const topicParams = [
  {
    name: "genre",
    in: "query",
    required: false,
    description: "A taxonomy genre, by slug or id (genre or style)",
    schema: { type: "string" },
  },
  {
    name: "style",
    in: "query",
    required: false,
    description: "A Discogs style, for a dig with no taxonomy genre (genre or style)",
    schema: { type: "string" },
  },
];

export const exploreGenreContracts: ApiContractRoute[] = [
  {
    operationId: "getExplore",
    method: "get",
    path: "/api/explore",
    summary:
      "Explore picks for a genre or style: the last built result, re-ranked against the library and exploration log; never fetches",
    tags: ["Explore"],
    querySchema: exploreQuerySchema,
    successSchema: exploreResponseSchema,
    errorSchema,
    openapi: {
      parameters: [
        ...topicParams,
        {
          name: "limit",
          in: "query",
          required: false,
          description: "Picks per page (default 24); the variety caps apply per page",
          schema: { type: "integer", minimum: 1, maximum: 100 },
        },
        {
          name: "offset",
          in: "query",
          required: false,
          description: "Picks to skip",
          schema: { type: "integer", minimum: 0 },
        },
      ],
      responses: {
        "200": json("ExploreResponse", "Ranked picks, or why there are none"),
        ...errors,
      },
    },
  },
  {
    operationId: "buildExplore",
    method: "post",
    path: "/api/explore",
    summary:
      "Build Explore picks for a genre or style through the paced Discogs client, capped; with wait, answer a page and log it as shown",
    tags: ["Explore"],
    bodySchema: exploreBuildRequestSchema,
    successSchema: exploreResponseSchema,
    errorSchema,
    openapi: {
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/ExploreBuildRequest" } },
        },
      },
      responses: {
        "200": json("ExploreResponse", "With wait: built (when needed) and logged as shown"),
        "202": json("ExploreResponse", "Without wait: the build carries on; poll GET"),
        ...errors,
        "502": errorResponse("Discogs refused a request"),
      },
    },
  },
  {
    operationId: "wantExplorePick",
    method: "post",
    path: "/api/explore/want",
    summary:
      "Put an Explore pick (its release, else its master's main release) on the owner's Discogs wantlist, logged under its topic",
    tags: ["Explore"],
    bodySchema: exploreWantRequestSchema,
    successSchema: wantlistAddResponseSchema,
    errorSchema,
    openapi: {
      requestBody: {
        required: true,
        content: {
          "application/json": { schema: { $ref: "#/components/schemas/ExploreWantRequest" } },
        },
      },
      responses: {
        "200": json("WantlistAddResponse", "On the wantlist"),
        ...errors,
        "502": errorResponse("Discogs refused the want; nothing changed"),
      },
    },
  },
];
