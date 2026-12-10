import { z } from "zod";
import { discogsCommunitySchema } from "./discogsExplore.js";

// Explore on genre and style pages (#1438, epic #584): albums the owner does
// not have, by artists they like or by new artists linked to records they
// love (label, people, scene), ranked by their taste within the genre. Every
// pick is a real Discogs master or release, and every reason is built from
// stored evidence. One engine serves the genre page, MCP and the CLI.

/** How a pick is linked to the owner's records. */
export const EXPLORE_PICK_KINDS = ["artist", "label", "people", "scene"] as const;
export const explorePickKindSchema = z.enum(EXPLORE_PICK_KINDS);

/**
 * The ranking weights: score = Σ weight × part, each part in [0, 1]. Plain
 * rules, so a pick's score reads straight off its parts; blind review
 * (`scripts/eval/explore-blind-review`) decides the default.
 */
export const exploreWeightsSchema = z
  .object({
    /** How much you like the artist, label, person or scene that links it. */
    affinity: z.number().min(0).max(10),
    /** Community wants on Discogs, ranked within its source. */
    significance: z.number().min(0).max(10),
    /** Its styles against your favourites' in this genre. */
    fit: z.number().min(0).max(10),
    /** A small boost for an artist new to you. */
    novelty: z.number().min(0).max(10),
  })
  .strict();

/** One score part: the value used, and the raw value when it was unknown (null). */
export const explorePartsSchema = z.object({
  affinity: z.number(),
  significance: z.number().nullable(),
  fit: z.number().nullable(),
  novelty: z.number(),
});

/** What linked a pick: an artist, a label, a credited person, or a scene (style, era, country). */
export const exploreLinkSchema = z.object({
  type: explorePickKindSchema,
  /** The Discogs artist or label id; null for a scene. */
  id: z.number().int().nullable(),
  name: z.string(),
  /** In this genre, or from the whole library because the genre had too few. */
  scope: z.enum(["genre", "library"]),
});

export const explorePickSchema = z.object({
  /** `master:123` or `release:456`, the subject the exploration log keys on. */
  subject: z.string(),
  master_id: z.number().int().nullable(),
  /** The main release when known: what Want puts on the wantlist. */
  release_id: z.number().int().nullable(),
  title: z.string(),
  artist: z.string(),
  artist_id: z.number().int().nullable(),
  year: z.number().int().nullable(),
  styles: z.array(z.string()),
  label: z.string().nullable(),
  thumb: z.string().nullable(),
  community: discogsCommunitySchema,
  kind: explorePickKindSchema,
  link: exploreLinkSchema,
  /** One sentence, templated from `evidence` only. */
  reason: z.string(),
  evidence: z.record(z.string(), z.unknown()),
  parts: explorePartsSchema,
  score: z.number(),
  discogs_url: z.string(),
});

/** Why there are no picks, when there are none. */
export const EXPLORE_STATES = ["ready", "not_built", "no_style", "no_taste"] as const;

export const exploreBuildSchema = z.object({
  built_at: z.string().nullable(),
  /** Discogs requests this build made, and its cap. */
  requests: z.number().int().nonnegative(),
  request_cap: z.number().int().positive(),
  /** Sources the cap left for the next refresh, by kind. */
  skipped: z.object({
    artists: z.number().int().nonnegative(),
    labels: z.number().int().nonnegative(),
    people: z.number().int().nonnegative(),
    scene: z.number().int().nonnegative(),
    masters: z.number().int().nonnegative(),
  }),
  complete: z.boolean(),
  /** Candidates before exclusion. */
  candidates: z.number().int().nonnegative(),
});

/** A build in progress: what it is fetching now. */
export const exploreProgressSchema = z.object({
  phase: z.enum(["taste", "artists", "labels", "people", "scene", "masters", "saving"]),
  message: z.string(),
  started_at: z.string(),
});

export const exploreResponseSchema = z.object({
  topic: z.string(),
  genre: z.object({ id: z.string(), slug: z.string(), name: z.string() }).nullable(),
  /** The Discogs styles (or genres) this topic searches. */
  styles: z.array(z.string()),
  state: z.enum(EXPLORE_STATES),
  picks: z.array(explorePickSchema),
  /** Picks after exclusion, across every page. */
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  has_more: z.boolean(),
  /** What was hidden on this read, from the library and the exploration log. */
  excluded: z.object({
    owned: z.number().int().nonnegative(),
    wanted: z.number().int().nonnegative(),
    passed: z.number().int().nonnegative(),
    dismissed: z.number().int().nonnegative(),
    already_have: z.number().int().nonnegative(),
    ignored: z.number().int().nonnegative(),
  }),
  build: exploreBuildSchema.nullable(),
  building: exploreProgressSchema.nullable(),
  weights: exploreWeightsSchema,
});

const topicFields = {
  /** A taxonomy genre, by slug or id. */
  genre: z.string().trim().min(1).max(200).optional(),
  /** A Discogs style, for a dig that maps to no taxonomy genre ("Afrobeat"). */
  style: z.string().trim().min(1).max(100).optional(),
};
const oneTopic = <T extends { genre?: string; style?: string }>(q: T) =>
  Boolean(q.genre) !== Boolean(q.style);
const oneTopicMessage = { message: "Give genre or style, not both" };

/** `GET /api/explore`: the cached result, re-ranked; never fetches. */
export const exploreQuerySchema = z
  .object({
    ...topicFields,
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(10_000).optional(),
  })
  .refine(oneTopic, oneTopicMessage);

/**
 * `POST /api/explore`: build (or rebuild) the result. `wait` answers once the
 * build is done (MCP, CLI) and logs the page shown; otherwise it answers at
 * once and the build carries on (the genre page polls the GET). Without
 * `refresh`, a cached result is re-ranked and nothing is fetched.
 */
export const exploreBuildRequestSchema = z
  .object({
    ...topicFields,
    refresh: z.boolean().optional(),
    wait: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    offset: z.number().int().min(0).max(10_000).optional(),
    /** Discogs requests this build may make (default 60). */
    request_cap: z.number().int().min(1).max(500).optional(),
  })
  .strict()
  .refine(oneTopic, oneTopicMessage);

/** `POST /api/explore/want`: put a pick on the wantlist, logged under its topic. */
export const exploreWantRequestSchema = z
  .object({
    topic: z.string().trim().min(1).max(200),
    master_id: z.number().int().positive().optional(),
    release_id: z.number().int().positive().optional(),
  })
  .strict()
  .refine((b) => b.master_id != null || b.release_id != null, {
    message: "master_id or release_id is required",
  });

export type ExplorePickKind = z.infer<typeof explorePickKindSchema>;
export type ExploreWeights = z.infer<typeof exploreWeightsSchema>;
export type ExploreParts = z.infer<typeof explorePartsSchema>;
export type ExploreLink = z.infer<typeof exploreLinkSchema>;
export type ExplorePick = z.infer<typeof explorePickSchema>;
export type ExploreState = (typeof EXPLORE_STATES)[number];
export type ExploreBuild = z.infer<typeof exploreBuildSchema>;
export type ExploreProgress = z.infer<typeof exploreProgressSchema>;
export type ExploreResponse = z.infer<typeof exploreResponseSchema>;
export type ExploreQuery = z.input<typeof exploreQuerySchema>;
export type ExploreBuildRequest = z.input<typeof exploreBuildRequestSchema>;
export type ExploreWantRequest = z.input<typeof exploreWantRequestSchema>;

export const exploreJsonSchemas = {
  ExploreResponse: z.toJSONSchema(exploreResponseSchema),
  ExploreBuildRequest: z.toJSONSchema(exploreBuildRequestSchema, { io: "input" }),
  ExploreWantRequest: z.toJSONSchema(exploreWantRequestSchema, { io: "input" }),
};
