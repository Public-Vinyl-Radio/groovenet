import { z } from "zod";

/** A friend is a library: one Discogs collection, owner of its tracks and albums. */
export const friendSchema = z.object({
  id: z.number().int(),
  username: z.string(),
});

export const friendListResponseSchema = z.object({
  results: z.array(friendSchema),
});

export const friendCreateSchema = z.object({
  username: z.string().min(1),
});

export const friendCreateResponseSchema = z.object({
  message: z.string(),
});

/** A library on Settings → Libraries: a friends row with what it holds and when it last synced. */
export const libraryWithStatsSchema = friendSchema.extend({
  /** The server's own Discogs account (`DISCOGS_USERNAME`), which can't be removed. */
  is_account: z.boolean(),
  /** Whether there are any catalogued releases, including wanted or passed. */
  has_albums: z.boolean().optional(),
  /** Owned albums in this library. */
  release_count: z.number().int().nonnegative(),
  /** When its manifest was last written by a sync; null before the first sync. */
  last_synced_at: z.string().nullable(),
  /** Whether its Discogs import also reads the wantlist (#1384). Off by default. */
  import_wantlist: z.boolean(),
  /** Whether wanted albums get Discogs marketplace prices (#1396). Off by default. */
  track_market: z.boolean(),
  /** Whether wanted albums are looked up on Bandcamp, unofficially (#1397). Off by default. */
  bandcamp_lookup: z.boolean(),
});

/** Per-library settings (#1384), changed on Settings → Libraries. */
export const librarySettingsSchema = z.object({
  friend_id: z.number().int(),
  import_wantlist: z.boolean(),
  track_market: z.boolean(),
  bandcamp_lookup: z.boolean(),
});

export const librarySettingsUpdateSchema = z
  .object({
    import_wantlist: z.boolean().meta({
      description:
        "Read the Discogs wantlist on each import: wanted releases come in as `wanted` albums.",
    }),
    track_market: z.boolean().meta({
      description:
        "Refresh Discogs marketplace prices and represses for wanted albums each week (#1396).",
    }),
    bandcamp_lookup: z.boolean().meta({
      description:
        "Look wanted albums up on Bandcamp each week. Unofficial: it reads Bandcamp's own pages, which can change without notice (#1397).",
    }),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, { message: "Nothing to update" });

export const librariesListResponseSchema = z.object({
  results: z.array(libraryWithStatsSchema),
  /** `DISCOGS_USERNAME`, or null when the server has none. */
  account_username: z.string().nullable(),
  /** Whether `DISCOGS_USER_TOKEN` is set. A flag only: the token itself is never returned. */
  discogs_token_set: z.boolean(),
});

/** The library new sessions open on; null until one is chosen. */
export const defaultLibrarySettingsSchema = z.object({
  friend_id: z.number().int().nullable(),
});

export const defaultLibrarySettingsUpdateSchema = z.object({
  friend_id: z.number().int(),
});

export const defaultLibrarySettingsUpdateResponseSchema = z.object({
  friend_id: z.number().int(),
});

export type Friend = z.infer<typeof friendSchema>;
export type FriendListResponse = z.infer<typeof friendListResponseSchema>;
export type LibraryWithStats = z.infer<typeof libraryWithStatsSchema>;
export type LibrariesListResponse = z.infer<typeof librariesListResponseSchema>;
export type LibrarySettings = z.infer<typeof librarySettingsSchema>;
export type LibrarySettingsUpdate = z.infer<typeof librarySettingsUpdateSchema>;
export type FriendCreate = z.infer<typeof friendCreateSchema>;
export type FriendCreateResponse = z.infer<typeof friendCreateResponseSchema>;
export type DefaultLibrarySettings = z.infer<typeof defaultLibrarySettingsSchema>;
export type DefaultLibrarySettingsUpdate = z.infer<typeof defaultLibrarySettingsUpdateSchema>;
export type DefaultLibrarySettingsUpdateResponse = z.infer<
  typeof defaultLibrarySettingsUpdateResponseSchema
>;

// Request bodies publish their input shape: the routes strip unknown fields
// rather than reject them, so OpenAPI must not claim `additionalProperties: false`.
export const friendJsonSchemas = {
  Friend: z.toJSONSchema(friendSchema),
  FriendListResponse: z.toJSONSchema(friendListResponseSchema),
  LibraryWithStats: z.toJSONSchema(libraryWithStatsSchema),
  LibrariesListResponse: z.toJSONSchema(librariesListResponseSchema),
  LibrarySettings: z.toJSONSchema(librarySettingsSchema),
  LibrarySettingsUpdate: z.toJSONSchema(librarySettingsUpdateSchema, { io: "input" }),
  FriendCreate: z.toJSONSchema(friendCreateSchema, { io: "input" }),
  FriendCreateResponse: z.toJSONSchema(friendCreateResponseSchema),
  DefaultLibrarySettings: z.toJSONSchema(defaultLibrarySettingsSchema),
  DefaultLibrarySettingsUpdate: z.toJSONSchema(defaultLibrarySettingsUpdateSchema, { io: "input" }),
  DefaultLibrarySettingsUpdateResponse: z.toJSONSchema(defaultLibrarySettingsUpdateResponseSchema),
};
