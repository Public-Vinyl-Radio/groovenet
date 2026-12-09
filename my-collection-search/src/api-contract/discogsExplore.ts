import {
  discogsDiscographyResponseSchema,
  discogsExploreQuerySchema,
  discogsExploreRefParamsSchema,
  discogsLabelResponseSchema,
  discogsMasterParamsSchema,
  discogsMasterQuerySchema,
  discogsMasterResponseSchema,
  discogsSearchQuerySchema,
  discogsSearchResponseSchema,
} from "@groovenet/contracts";
import { z } from "zod";
import type { ApiContractRoute } from "./routes";

// Discogs exploration data (#1418). The components come from
// `discogsExploreJsonSchemas`. Owner profile only for now; every route needs
// the server's Discogs token.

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

const json = (ref: string, description: string) => ({
  description,
  content: { "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } },
});

const flag = (name: string, description: string) => ({
  name,
  in: "query",
  required: false,
  description,
  schema: { type: "string", enum: ["true", "false", "1", "0"] },
});

const sharedParameters = [
  flag("include_owned", "False hides results the library already owns (default true)"),
  {
    name: "formats",
    in: "query",
    required: false,
    description:
      "albums (default): studio and live albums only; all: also compilations, singles, EPs, promos",
    schema: { type: "string", enum: ["albums", "all"] },
  },
  flag("refresh", "Ask Discogs again even when the cache is fresh"),
  {
    name: "max_pages",
    in: "query",
    required: false,
    description: "Pages of 100 to fetch at most (default 5); more is reported as truncated",
    schema: { type: "integer", minimum: 1, maximum: 20 },
  },
];

const refParameter = (what: string) => ({
  name: "id",
  in: "path",
  required: true,
  description: `A Discogs ${what} id, or a ${what} slug from the owner's library`,
  schema: { type: "string" },
});

const commonErrors = {
  "400": errorResponse("Invalid parameters, or a shared id such as Various or Not On Label"),
  "403": errorResponse("Owner profile required"),
  "404": errorResponse("Discogs has no such record, or the library slug is unknown"),
  "409": errorResponse("The server has no Discogs token"),
  "502": errorResponse("Discogs refused or failed the request (rate limit after retries, 5xx)"),
  "500": errorResponse("Server error"),
};

const errorSchema = z.object({ error: z.string(), code: z.string().optional() });

export const discogsExploreContracts: ApiContractRoute[] = [
  {
    operationId: "getDiscogsArtistDiscography",
    method: "get",
    path: "/api/discogs/artists/{id}/discography",
    summary:
      "An artist's Discogs discography (main masters and master-less releases), each marked owned / wanted / passed",
    tags: ["Discogs"],
    paramsSchema: discogsExploreRefParamsSchema,
    querySchema: discogsExploreQuerySchema,
    successSchema: discogsDiscographyResponseSchema,
    errorSchema,
    openapi: {
      parameters: [refParameter("artist"), ...sharedParameters],
      responses: {
        "200": json(
          "DiscogsDiscographyResponse",
          "Oldest first, from the cache unless stale or refresh was asked",
        ),
        ...commonErrors,
      },
    },
  },
  {
    operationId: "getDiscogsLabelReleases",
    method: "get",
    path: "/api/discogs/labels/{id}/releases",
    summary:
      "A label's Discogs catalogue, grouped to masters where known, each marked owned / wanted / passed",
    tags: ["Discogs"],
    paramsSchema: discogsExploreRefParamsSchema,
    querySchema: discogsExploreQuerySchema,
    successSchema: discogsLabelResponseSchema,
    errorSchema,
    openapi: {
      parameters: [refParameter("label"), ...sharedParameters],
      responses: {
        "200": json("DiscogsLabelResponse", "Catalogue order, from the cache unless stale"),
        ...commonErrors,
      },
    },
  },
  {
    operationId: "searchDiscogsMasters",
    method: "get",
    path: "/api/discogs/search",
    summary:
      "Discogs masters by style and/or genre, year range and country, each marked owned / wanted / passed",
    tags: ["Discogs"],
    querySchema: discogsSearchQuerySchema,
    successSchema: discogsSearchResponseSchema,
    errorSchema,
    openapi: {
      parameters: [
        { name: "style", in: "query", required: false, schema: { type: "string" } },
        { name: "genre", in: "query", required: false, schema: { type: "string" } },
        { name: "year_from", in: "query", required: false, schema: { type: "integer" } },
        { name: "year_to", in: "query", required: false, schema: { type: "integer" } },
        { name: "country", in: "query", required: false, schema: { type: "string" } },
        {
          name: "sort",
          in: "query",
          required: false,
          schema: { type: "string", enum: ["relevance", "want", "have", "year", "title"] },
        },
        ...sharedParameters,
      ],
      responses: {
        "200": json("DiscogsSearchResponse", "Cached for 7 days by default"),
        ...commonErrors,
      },
    },
  },
  {
    operationId: "getDiscogsMaster",
    method: "get",
    path: "/api/discogs/masters/{id}",
    summary:
      "A Discogs master: styles, genres, tracklist, year, community counts and optionally its vinyl pressings, marked against the library",
    tags: ["Discogs"],
    paramsSchema: discogsMasterParamsSchema,
    querySchema: discogsMasterQuerySchema,
    successSchema: discogsMasterResponseSchema,
    errorSchema,
    openapi: {
      parameters: [
        { name: "id", in: "path", required: true, schema: { type: "string", pattern: "^\\d+$" } },
        flag("include_versions", "Also list its vinyl pressings, newest first (up to 100)"),
        flag("refresh", "Ask Discogs again even when the cache is fresh"),
      ],
      responses: {
        "200": json("DiscogsMasterResponse", "From the cache unless stale or refresh was asked"),
        ...commonErrors,
      },
    },
  },
];
