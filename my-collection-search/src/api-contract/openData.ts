import { z } from "zod";
import {
  artistAboutSchema,
  artistImageChoiceUpdateSchema,
  artistWikipediaUpdateSchema,
  artistContextBackfillRequestSchema,
  artistContextBackfillRunSchema,
  openDataSettingsSchema,
  openDataSettingsUpdateSchema,
  albumContextSchema,
  albumContextQuerySchema,
  albumWikipediaUpdateSchema,
  albumContextBackfillRequestSchema,
  albumContextBackfillRunSchema,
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
const jsonBody = (name: string, required = true) => ({
  required,
  content: { "application/json": { schema: { $ref: `#/components/schemas/${name}` } } },
});
const slug = [{ name: "slug", in: "path", required: true, schema: { type: "string" } }];
const albumParams = [
  { name: "releaseId", in: "path", required: true, schema: { type: "string" } },
  { name: "friend_id", in: "query", required: true, schema: { type: "integer", minimum: 1 } },
];

/** Artist (#1333) and album (#1371) context from open sources. */
export const openDataContracts: ApiContractRoute[] = [
  {
    operationId: "getOpenDataSettings",
    method: "get",
    path: "/api/settings/open-data",
    summary: "Whether this install may contact open-data sites, and which sites",
    tags: ["Settings"],
    successSchema: openDataSettingsSchema,
    errorSchema,
    openapi: { responses: { "200": response("OpenDataSettings"), "500": response("ApiError") } },
  },
  {
    operationId: "updateOpenDataSettings",
    method: "put",
    path: "/api/settings/open-data",
    summary: "Turn open-data sources on or off (owner only; off by default)",
    tags: ["Settings"],
    bodySchema: openDataSettingsUpdateSchema,
    successSchema: openDataSettingsSchema,
    errorSchema,
    openapi: {
      requestBody: jsonBody("OpenDataSettingsUpdate"),
      responses: {
        "200": response("OpenDataSettings"),
        "400": response("ApiError"),
        "403": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "chooseArtistImage",
    method: "put",
    path: "/api/artists/{slug}/image/choice",
    summary: "Pick the artist image shown: Discogs, Commons, manual or none",
    tags: ["Artists"],
    paramsSchema: z.object({ slug: z.string() }),
    bodySchema: artistImageChoiceUpdateSchema,
    successSchema: artistAboutSchema,
    errorSchema,
    openapi: {
      parameters: slug,
      requestBody: jsonBody("ArtistImageChoiceUpdate"),
      responses: {
        "200": response("ArtistAbout"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "updateArtistWikipedia",
    method: "patch",
    path: "/api/artists/{slug}/wikipedia",
    summary: "Hide or show the artist's Wikipedia summary, kept across re-fetches",
    tags: ["Artists"],
    paramsSchema: z.object({ slug: z.string() }),
    bodySchema: artistWikipediaUpdateSchema,
    successSchema: artistAboutSchema,
    errorSchema,
    openapi: {
      parameters: slug,
      requestBody: jsonBody("ArtistWikipediaUpdate"),
      responses: {
        "200": response("ArtistAbout"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "startArtistContextBackfill",
    method: "post",
    path: "/api/artists/context/backfill",
    summary:
      "Match artists to Wikipedia, Wikidata, MusicBrainz and Commons; refused while open data is off",
    tags: ["Artists"],
    bodySchema: artistContextBackfillRequestSchema,
    successSchema: artistContextBackfillRunSchema,
    errorSchema,
    openapi: {
      requestBody: jsonBody("ArtistContextBackfillRequest", false),
      responses: {
        "202": response("ArtistContextBackfillRun"),
        "400": response("ApiError"),
        "409": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "getArtistContextBackfillRun",
    method: "get",
    path: "/api/artists/context/backfill/{runId}",
    summary: "Progress for one open-data backfill",
    tags: ["Artists"],
    paramsSchema: z.object({ runId: z.string() }),
    successSchema: artistContextBackfillRunSchema,
    errorSchema,
    openapi: {
      parameters: [{ name: "runId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": response("ArtistContextBackfillRun"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "getAlbumContext",
    method: "get",
    path: "/api/albums/{releaseId}/context",
    summary:
      "Album context from open sources: Wikipedia summary, Wikidata and MusicBrainz IDs, artists' Bandcamp links",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumContextQuerySchema,
    successSchema: albumContextSchema,
    errorSchema,
    openapi: {
      parameters: albumParams,
      responses: {
        "200": response("AlbumContext"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "updateAlbumWikipedia",
    method: "patch",
    path: "/api/albums/{releaseId}/wikipedia",
    summary:
      "Hide or show the album's Wikipedia summary for every library (owner only), kept across re-fetches",
    tags: ["Albums"],
    paramsSchema: z.object({ releaseId: z.string() }),
    querySchema: albumContextQuerySchema,
    bodySchema: albumWikipediaUpdateSchema,
    successSchema: albumContextSchema,
    errorSchema,
    openapi: {
      parameters: albumParams,
      requestBody: jsonBody("AlbumWikipediaUpdate"),
      responses: {
        "200": response("AlbumContext"),
        "400": response("ApiError"),
        "403": response("ApiError"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "startAlbumContextBackfill",
    method: "post",
    path: "/api/albums/context/backfill",
    summary:
      "Match albums to Wikidata and Wikipedia through their artists' discographies; refused while open data is off",
    tags: ["Albums"],
    bodySchema: albumContextBackfillRequestSchema,
    successSchema: albumContextBackfillRunSchema,
    errorSchema,
    openapi: {
      requestBody: jsonBody("AlbumContextBackfillRequest", false),
      responses: {
        "202": response("AlbumContextBackfillRun"),
        "400": response("ApiError"),
        "404": response("ApiError"),
        "409": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
  {
    operationId: "getAlbumContextBackfillRun",
    method: "get",
    path: "/api/albums/context/backfill/{runId}",
    summary: "Progress for one album open-data backfill",
    tags: ["Albums"],
    paramsSchema: z.object({ runId: z.string() }),
    successSchema: albumContextBackfillRunSchema,
    errorSchema,
    openapi: {
      parameters: [{ name: "runId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": response("AlbumContextBackfillRun"),
        "404": response("ApiError"),
        "500": response("ApiError"),
      },
    },
  },
];
