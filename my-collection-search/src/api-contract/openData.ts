import { z } from "zod";
import {
  artistAboutSchema,
  artistImageChoiceUpdateSchema,
  artistWikipediaUpdateSchema,
  artistContextBackfillRequestSchema,
  artistContextBackfillRunSchema,
  openDataSettingsSchema,
  openDataSettingsUpdateSchema,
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

/** Artist context from open sources (#1333). */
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
];
