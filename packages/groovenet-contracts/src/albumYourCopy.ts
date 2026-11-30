import { z } from "zod";

// "Your copy" (#1332): the owner's own history with a record, summarised from
// data already stored: when it was added, how often it was played, what care
// it has had, and the playlists its tracks are in. Library data, except the
// playlists, which are filtered to what the requesting profile may see (#1284).

export const albumYourCopyQuerySchema = z.object({
  friend_id: z.coerce.number().int().positive(),
});

export const yourCopyCareTypeSchema = z.enum(["cleaned", "sleeved", "inspected", "repaired"]);

/** One dated thing in the record's history, oldest first. */
export const yourCopyEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("acquired"),
    at: z.string(),
    /** As stored, so "19.00"; null when none was recorded. */
    purchase_price: z.string().nullable(),
    condition: z.string().nullable(),
  }),
  z.object({ kind: z.literal("first_spin"), at: z.string() }),
  z.object({
    kind: z.literal("latest_spin"),
    at: z.string(),
    /** Every spin, not a page of them. */
    count: z.number().int().positive(),
  }),
  z.object({
    kind: z.literal("care"),
    /** The most recent action of this type on this copy. */
    at: z.string(),
    copy_id: z.number().int().nullable(),
    /** Set only when the record has more than one copy. */
    copy_label: z.string().nullable(),
    action_type: yourCopyCareTypeSchema,
    count: z.number().int().positive(),
    first_at: z.string(),
    /** The sleeve a "sleeved" action put it in. */
    sleeve_type: z.string().nullable(),
  }),
]);

export const yourCopyCopySchema = z.object({
  id: z.number().int().nullable(),
  label: z.string().nullable(),
  is_default: z.boolean(),
  notes: z.string().nullable(),
});

export const yourCopyPlaylistSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  /** Set only for another profile's household playlist. */
  owner_name: z.string().nullable(),
  visibility: z.enum(["household", "private"]),
  /** How many of this record's tracks it holds. */
  track_count: z.number().int().positive(),
  /** Plays of those tracks, from any source. */
  play_count: z.number().int().nonnegative(),
});

export const albumYourCopySchema = z.object({
  release_id: z.string(),
  friend_id: z.number().int(),
  /** Oldest first. Empty for a record with nothing on file. */
  events: z.array(yourCopyEventSchema),
  /** Only when the record has more than one live copy. */
  copies: z.array(yourCopyCopySchema),
  playlists: z.array(yourCopyPlaylistSchema),
  spin_count: z.number().int().nonnegative(),
});

export type AlbumYourCopy = z.infer<typeof albumYourCopySchema>;
export type YourCopyEvent = z.infer<typeof yourCopyEventSchema>;
export type YourCopyPlaylist = z.infer<typeof yourCopyPlaylistSchema>;
export type YourCopyCopy = z.infer<typeof yourCopyCopySchema>;

export const albumYourCopyJsonSchemas = {
  AlbumYourCopy: z.toJSONSchema(albumYourCopySchema),
};
