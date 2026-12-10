import { z } from "zod";
import { albumOwnershipSchema } from "./ownership.js";
import { explorationSourceSchema, explorationTopicSchema } from "./explorations.js";

// Adding to and removing from the Discogs wantlist from Groovenet (#1416, epic
// #1383). Only the library whose Discogs token the server holds can be written
// (the household owner's); friends' libraries are read-only. There is no
// friend_id in any of this: the target is always that one library.

/** A Discogs release ID: digits only. */
export const wantlistReleaseIdSchema = z.string().regex(/^[1-9]\d{0,17}$/, {
  message: "release_id must be a Discogs release ID (digits only)",
});

export const wantlistAddRequestSchema = z.object({
  release_id: wantlistReleaseIdSchema,
  notes: z.string().trim().max(4000).optional().meta({
    description: "A note to put on the Discogs want. Omitted, the want has none.",
  }),
  topic: explorationTopicSchema.optional().meta({
    description:
      'The dig this came from (#1437): logged with the want, and added to its Discogs notes as "Dig: <topic>"',
  }),
  source: explorationSourceSchema.optional().meta({
    description:
      "Where the add came from, for the exploration log. Omitted: the calling client (cli, mcp), else album_page",
  }),
});

/** `DELETE /api/wantlist/{releaseId}?topic=&source=`: both optional, for the exploration log (#1437). */
export const wantlistRemoveQuerySchema = z.object({
  topic: explorationTopicSchema.optional(),
  source: explorationSourceSchema.optional(),
});

export const wantlistRemoveParamsSchema = z.object({ releaseId: wantlistReleaseIdSchema });

/**
 * How an add ended. `added` is a new want, `restored` a passed album wanted
 * again, `unchanged` one that was already wanted. `not_imported` means Discogs
 * has the want but Groovenet could not ingest the release: the next import
 * picks it up, and `error` says why.
 */
export const WANTLIST_ADD_OUTCOMES = ["added", "restored", "unchanged", "not_imported"] as const;

export const wantlistAddResponseSchema = z.object({
  release_id: z.string(),
  outcome: z.enum(WANTLIST_ADD_OUTCOMES),
  /** The album's ownership in the owner's library after the call; null when it is not there yet. */
  ownership: albumOwnershipSchema.nullable(),
  /** Why the release was not ingested; set only for `not_imported`. */
  error: z.string().nullable(),
});

/** `removed` took a wanted album to passed; `unchanged` was already off the list or not wanted. */
export const WANTLIST_REMOVE_OUTCOMES = ["removed", "unchanged"] as const;

export const wantlistRemoveResponseSchema = z.object({
  release_id: z.string(),
  outcome: z.enum(WANTLIST_REMOVE_OUTCOMES),
  ownership: albumOwnershipSchema.nullable(),
});

export type WantlistAddRequest = z.infer<typeof wantlistAddRequestSchema>;
export type WantlistAddResponse = z.infer<typeof wantlistAddResponseSchema>;
export type WantlistRemoveResponse = z.infer<typeof wantlistRemoveResponseSchema>;
export type WantlistRemoveQuery = z.infer<typeof wantlistRemoveQuerySchema>;

export const wantlistJsonSchemas = {
  WantlistAddRequest: z.toJSONSchema(wantlistAddRequestSchema, { io: "input" }),
  WantlistAddResponse: z.toJSONSchema(wantlistAddResponseSchema),
  WantlistRemoveResponse: z.toJSONSchema(wantlistRemoveResponseSchema),
};
