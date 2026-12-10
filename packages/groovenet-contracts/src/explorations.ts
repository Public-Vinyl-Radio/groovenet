import { z } from "zod";

// The exploration log (#1437, epic #584): one append-only record of every
// step of a dig, per household profile. What was shown, viewed, wanted,
// dismissed or passed, so taste can be read from it later (#1438), and so a
// later chat dig carries on where the last one stopped.

/** Where an event came from. */
export const EXPLORATION_SOURCES = [
  "genre_explore",
  "mcp",
  "cli",
  "album_page",
  "wantlist",
] as const;
export const explorationSourceSchema = z.enum(EXPLORATION_SOURCES);

/**
 * What happened. `shown` and `viewed` are exposure; `note` is free text; the
 * rest are actions. `unwanted` is a release taken off the wantlist, `passed`
 * a suggestion skipped, `not_interested` a stronger "never again".
 */
export const EXPLORATION_KINDS = [
  "shown",
  "viewed",
  "wanted",
  "unwanted",
  "passed",
  "not_interested",
  "already_have",
  "note",
] as const;
export const explorationKindSchema = z.enum(EXPLORATION_KINDS);

/** The kinds that are a decision about a subject (not exposure, not a note). */
export const EXPLORATION_ACTION_KINDS = [
  "wanted",
  "unwanted",
  "passed",
  "not_interested",
  "already_have",
] as const satisfies readonly (typeof EXPLORATION_KINDS)[number][];

/** An action that means "don't show me this again" while it is the latest one. */
export const EXPLORATION_DISMISS_KINDS = [
  "unwanted",
  "passed",
  "not_interested",
] as const satisfies readonly (typeof EXPLORATION_KINDS)[number][];

/**
 * A dig's topic: a genre id when it came from a genre page, else a free-text
 * name ("Afrobeat"). Grouped case-insensitively.
 */
export const explorationTopicSchema = z.string().trim().min(1).max(200);

/** A Discogs id: a positive integer, sent as a number. */
const discogsId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

export const EXPLORATION_SUBJECT_TYPES = ["master", "release", "artist", "label"] as const;
export const explorationSubjectTypeSchema = z.enum(EXPLORATION_SUBJECT_TYPES);

/** One event to log. Every kind but `note` names at least one Discogs subject. */
export const explorationEventInputSchema = z
  .object({
    kind: explorationKindSchema,
    topic: explorationTopicSchema.optional(),
    /** Omitted: derived from the calling client (CLI, MCP), else `genre_explore`. */
    source: explorationSourceSchema.optional(),
    discogs_master_id: discogsId.optional(),
    discogs_release_id: discogsId.optional(),
    discogs_artist_id: discogsId.optional(),
    discogs_label_id: discogsId.optional(),
    /** Why it was shown: score parts, the reason text, the label or person that linked it. */
    evidence: z.record(z.string(), z.unknown()).optional(),
    /** Free text, stored as `evidence.note`. Required for a `note`. */
    note: z.string().trim().min(1).max(4000).optional(),
  })
  .strict()
  .refine(
    (e) =>
      e.kind === "note" ||
      e.discogs_master_id != null ||
      e.discogs_release_id != null ||
      e.discogs_artist_id != null ||
      e.discogs_label_id != null,
    { message: "An event needs a Discogs master, release, artist or label id" },
  )
  .refine((e) => e.kind !== "note" || e.note, { message: "A note needs its text" })
  .refine((e) => JSON.stringify(e.evidence ?? {}).length <= 8000, {
    message: "evidence is too large (8000 characters at most)",
  });

/** `POST /api/explorations/events`: a batch, logged in one statement. */
export const explorationEventsRequestSchema = z.object({
  events: z.array(explorationEventInputSchema).min(1).max(500),
});

export const explorationEventsResponseSchema = z.object({
  logged: z.number().int().nonnegative(),
});

/** One logged event, as read back. */
export const explorationEventSchema = z.object({
  id: z.number().int(),
  profile_id: z.string(),
  friend_id: z.number().int().nullable(),
  created_at: z.string(),
  topic: z.string().nullable(),
  source: explorationSourceSchema,
  kind: explorationKindSchema,
  discogs_master_id: z.number().int().nullable(),
  discogs_release_id: z.number().int().nullable(),
  discogs_artist_id: z.number().int().nullable(),
  discogs_label_id: z.number().int().nullable(),
  /** Our album's release id when the record was in the library at the time. */
  release_id: z.string().nullable(),
  evidence: z.record(z.string(), z.unknown()).nullable(),
});

/** A comma-separated query value as its trimmed, non-empty parts. */
const commaList = z.string().transform((value) =>
  value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean),
);

/** `GET /api/explorations`: newest first. */
export const explorationListQuerySchema = z.object({
  topic: explorationTopicSchema.optional(),
  /** One kind or several, comma-separated. */
  kind: commaList.pipe(z.array(explorationKindSchema).min(1)).optional(),
  since: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export const explorationListResponseSchema = z.object({
  events: z.array(explorationEventSchema),
});

const kindCountsSchema = z.partialRecord(explorationKindSchema, z.number().int().nonnegative());

/** One topic in "what have I explored". */
export const explorationTopicSummarySchema = z.object({
  /** Its latest spelling. */
  topic: z.string(),
  counts: kindCountsSchema,
  total: z.number().int().nonnegative(),
  first_at: z.string(),
  last_at: z.string(),
});

export const explorationTopicsResponseSchema = z.object({
  topics: z.array(explorationTopicSummarySchema),
});

/** A subject as `type:id`, e.g. `master:1234`. */
export const explorationSubjectRefSchema = z
  .string()
  .regex(/^(master|release|artist|label):[1-9]\d{0,15}$/, {
    message: "a subject is type:id, type one of master, release, artist, label",
  });

/** `GET /api/explorations/subjects?ids=master:1,release:2` (at most 500). */
export const explorationSubjectsQuerySchema = z.object({
  ids: commaList.pipe(z.array(explorationSubjectRefSchema).min(1).max(500)),
});

/**
 * The latest state of one subject for the profile. `last_action` is the
 * latest decision (null: shown or viewed only, never acted on); `dismissed`
 * is true while that decision is unwanted, passed or not interested.
 */
export const explorationSubjectStateSchema = z.object({
  subject: explorationSubjectRefSchema,
  type: explorationSubjectTypeSchema,
  id: z.number().int(),
  counts: kindCountsSchema,
  last_kind: explorationKindSchema,
  last_at: z.string(),
  last_action: z.enum(EXPLORATION_ACTION_KINDS).nullable(),
  last_action_at: z.string().nullable(),
  dismissed: z.boolean(),
  /** Topics it came up under, latest first. */
  topics: z.array(z.string()),
});

/** Only subjects with at least one event are listed. */
export const explorationSubjectsResponseSchema = z.object({
  subjects: z.array(explorationSubjectStateSchema),
});

export type ExplorationSource = z.infer<typeof explorationSourceSchema>;
export type ExplorationKind = z.infer<typeof explorationKindSchema>;
export type ExplorationActionKind = (typeof EXPLORATION_ACTION_KINDS)[number];
export type ExplorationSubjectType = z.infer<typeof explorationSubjectTypeSchema>;
export type ExplorationEventInput = z.input<typeof explorationEventInputSchema>;
export type ExplorationEventsRequest = z.input<typeof explorationEventsRequestSchema>;
export type ExplorationEventsResponse = z.infer<typeof explorationEventsResponseSchema>;
export type ExplorationEvent = z.infer<typeof explorationEventSchema>;
export type ExplorationListResponse = z.infer<typeof explorationListResponseSchema>;
export type ExplorationTopicSummary = z.infer<typeof explorationTopicSummarySchema>;
export type ExplorationTopicsResponse = z.infer<typeof explorationTopicsResponseSchema>;
export type ExplorationSubjectState = z.infer<typeof explorationSubjectStateSchema>;
export type ExplorationSubjectsResponse = z.infer<typeof explorationSubjectsResponseSchema>;

export const explorationJsonSchemas = {
  ExplorationEventInput: z.toJSONSchema(explorationEventInputSchema, { io: "input" }),
  ExplorationEventsRequest: z.toJSONSchema(explorationEventsRequestSchema, { io: "input" }),
  ExplorationEventsResponse: z.toJSONSchema(explorationEventsResponseSchema),
  ExplorationEvent: z.toJSONSchema(explorationEventSchema),
  ExplorationListResponse: z.toJSONSchema(explorationListResponseSchema),
  ExplorationTopicsResponse: z.toJSONSchema(explorationTopicsResponseSchema),
  ExplorationSubjectState: z.toJSONSchema(explorationSubjectStateSchema),
  ExplorationSubjectsResponse: z.toJSONSchema(explorationSubjectsResponseSchema),
};
