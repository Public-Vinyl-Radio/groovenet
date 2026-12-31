import { z } from "zod";

/** A file under the audio volume that no track's `local_audio_url` resolves to. */
export const orphanFileSchema = z.object({
  /** Path relative to the audio directory. */
  path: z.string(),
  size_bytes: z.number().int().nonnegative(),
  modified_at: z.string(),
});

/** A track whose `local_audio_url` does not resolve to a file on disk. */
export const missingFileTrackSchema = z.object({
  track_id: z.string(),
  username: z.string().nullable(),
  title: z.string(),
  artist: z.string(),
  local_audio_url: z.string(),
});

/** An album taken off the wantlist (`passed`) that still holds audio (#1719). */
export const passedAlbumSchema = z.object({
  release_id: z.string(),
  friend_id: z.number().int(),
  title: z.string(),
  artist: z.string(),
  cover_url: z.string().nullable(),
  passed_at: z.string().nullable(),
  /** Tracks of the album that have a file on disk. */
  track_count: z.number().int().nonnegative(),
  /** Primary files plus the alternates linked beside them (#1310). */
  file_count: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
  /** Tracks of this album that sit in a playlist: left out of "all". */
  playlist_track_count: z.number().int().nonnegative(),
  /** Names of those playlists, at most five. */
  playlists: z.array(z.string()),
});

function pageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  });
}

/** What the last finished scan found, without the lists. */
export const orphanScanSummarySchema = z.object({
  scanned_at: z.string(),
  duration_ms: z.number().int().nonnegative(),
  orphan_file_count: z.number().int().nonnegative(),
  orphan_file_bytes: z.number().int().nonnegative(),
  missing_track_count: z.number().int().nonnegative(),
  passed_album_count: z.number().int().nonnegative(),
  passed_file_count: z.number().int().nonnegative(),
  passed_bytes: z.number().int().nonnegative(),
});

export const orphansQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(10),
  files_offset: z.coerce.number().int().min(0).default(0),
  tracks_offset: z.coerce.number().int().min(0).default(0),
  passed_offset: z.coerce.number().int().min(0).default(0),
});

/** `GET /api/system/storage/orphans`: the latest scan, paged. */
export const orphansResponseSchema = z.object({
  /** True while a scan is running in the app right now. */
  running: z.boolean(),
  /** Null until a scan has finished. */
  last_scan: orphanScanSummarySchema.nullable(),
  /** The last scan's error, when it failed; its results are then the previous ones. */
  last_error: z.string().nullable(),
  files: pageSchema(orphanFileSchema),
  tracks: pageSchema(missingFileTrackSchema),
  /** Audio held by passed albums (#1719). */
  passed_albums: pageSchema(passedAlbumSchema),
});

/** `POST /api/system/storage/orphans/scan`. */
export const orphanScanStartResponseSchema = z.object({
  /** False when a scan was already running; that one carries on. */
  started: z.boolean(),
  running: z.literal(true),
});

const albumRefSchema = z.object({
  release_id: z.string().min(1),
  friend_id: z.number().int().positive(),
});

/**
 * `POST /api/system/storage/orphans/trash` (#1719): exactly one of `paths`,
 * `release_ids`, `all_unmatched` or `all_passed`. The server re-checks every
 * item; this only names what to look at.
 */
export const trashOrphansBodySchema = z
  .object({
    /** Orphan files, relative to the audio directory. */
    paths: z.array(z.string().min(1)).min(1).max(5000).optional(),
    /** Passed albums to move, by identity. */
    release_ids: z.array(albumRefSchema).min(1).max(500).optional(),
    all_unmatched: z.literal(true).optional(),
    all_passed: z.literal(true).optional(),
    /** Count and size what would move; change nothing. */
    dry_run: z.boolean().optional(),
    /** Also move tracks that sit in a playlist. Only with `release_ids`, never with "all". */
    include_playlist_tracks: z.boolean().optional(),
  })
  .refine(
    (body) =>
      [body.paths, body.release_ids, body.all_unmatched, body.all_passed].filter(
        (value) => value !== undefined,
      ).length === 1,
    { message: "Give exactly one of paths, release_ids, all_unmatched or all_passed" },
  )
  .refine((body) => !body.include_playlist_tracks || body.release_ids !== undefined, {
    message: "include_playlist_tracks needs release_ids",
  });

export const trashSkipReasonSchema = z.enum([
  "not_found",
  "outside_audio_dir",
  "recently_modified",
  "not_an_audio_file",
  "now_referenced",
  "not_passed",
  "in_playlist",
  "shared_with_other_track",
  "move_failed",
]);

export const trashResponseSchema = z.object({
  dry_run: z.boolean(),
  /** Batch folder the files went to; null for a dry run or when nothing moved. */
  batch_id: z.string().nullable(),
  files: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
  /** Passed albums with at least one track moved. */
  albums: z.number().int().nonnegative(),
  /** Passed-album tracks unlinked from their file. */
  tracks_unlinked: z.number().int().nonnegative(),
  skipped: z.array(
    z.object({
      /** An orphan path, or `release_id:friend_id` / `track_id` for an album item. */
      target: z.string(),
      reason: trashSkipReasonSchema,
    }),
  ),
});

export const trashBatchSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  file_count: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
  orphan_files: z.number().int().nonnegative(),
  passed_files: z.number().int().nonnegative(),
});

/** `GET /api/system/storage/trash`. */
export const trashListResponseSchema = z.object({
  retention_days: z.number().int().positive(),
  file_count: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
  batches: z.array(trashBatchSchema),
});

/** `POST /api/system/storage/trash`: restore one batch (or all), or empty the trash. */
export const trashActionBodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("restore"), batch_id: z.string().min(1).optional() }),
  z.object({ action: z.literal("empty") }),
]);

export const trashActionResponseSchema = z.object({
  action: z.enum(["restore", "empty"]),
  /** Files put back, or removed for good. */
  files: z.number().int().nonnegative(),
  size_bytes: z.number().int().nonnegative(),
  /** Passed-album tracks linked to their file again (restore only). */
  tracks_relinked: z.number().int().nonnegative(),
  /** Restore only: files left in the trash because their path is taken. */
  skipped: z.array(z.object({ path: z.string(), reason: z.enum(["path_taken", "missing"]) })),
});

/** `POST /api/tracks/apple-upgrade` (#1053). */
export const appleUpgradeTrackBodySchema = z.object({
  track_id: z.string().min(1),
  friend_id: z.number().int().positive(),
});

export const appleUpgradeTrackResponseSchema = z.object({ job_id: z.string() });

/** `GET /api/system/storage/apple-upgrade`: tracks whose YouTube or SoundCloud file has an Apple Music link. */
export const appleUpgradeCandidatesResponseSchema = z.object({
  candidates: z.number().int().nonnegative(),
  /** Of those, how many already have an upgrade queued or running. */
  in_progress: z.number().int().nonnegative(),
});

/** `POST /api/system/storage/apple-upgrade`: `limit` is the most jobs this request may queue (the count the owner confirmed). */
export const appleUpgradeBulkBodySchema = z.object({
  limit: z.number().int().min(1).max(10000),
});

export const appleUpgradeBulkResponseSchema = z.object({
  queued: z.number().int().nonnegative(),
  skipped_in_progress: z.number().int().nonnegative(),
  job_ids: z.array(z.string()),
});

export type AppleUpgradeTrackBody = z.infer<typeof appleUpgradeTrackBodySchema>;
export type AppleUpgradeTrackResponse = z.infer<typeof appleUpgradeTrackResponseSchema>;
export type AppleUpgradeCandidatesResponse = z.infer<typeof appleUpgradeCandidatesResponseSchema>;
export type AppleUpgradeBulkBody = z.infer<typeof appleUpgradeBulkBodySchema>;
export type AppleUpgradeBulkResponse = z.infer<typeof appleUpgradeBulkResponseSchema>;

export type OrphanFile = z.infer<typeof orphanFileSchema>;
export type MissingFileTrack = z.infer<typeof missingFileTrackSchema>;
export type OrphanScanSummary = z.infer<typeof orphanScanSummarySchema>;
export type OrphansQuery = {
  limit?: number;
  files_offset?: number;
  tracks_offset?: number;
  passed_offset?: number;
};
export type PassedAlbum = z.infer<typeof passedAlbumSchema>;
export type TrashOrphansBody = z.input<typeof trashOrphansBodySchema>;
export type TrashSkipReason = z.infer<typeof trashSkipReasonSchema>;
export type TrashResponse = z.infer<typeof trashResponseSchema>;
export type TrashBatch = z.infer<typeof trashBatchSchema>;
export type TrashListResponse = z.infer<typeof trashListResponseSchema>;
export type TrashActionBody = z.infer<typeof trashActionBodySchema>;
export type TrashActionResponse = z.infer<typeof trashActionResponseSchema>;
export type OrphansResponse = z.infer<typeof orphansResponseSchema>;
export type OrphanScanStartResponse = z.infer<typeof orphanScanStartResponseSchema>;

export const storageJsonSchemas = {
  OrphansResponse: z.toJSONSchema(orphansResponseSchema),
  OrphanScanStartResponse: z.toJSONSchema(orphanScanStartResponseSchema),
  TrashOrphansBody: z.toJSONSchema(trashOrphansBodySchema),
  TrashResponse: z.toJSONSchema(trashResponseSchema),
  TrashListResponse: z.toJSONSchema(trashListResponseSchema),
  TrashActionBody: z.toJSONSchema(trashActionBodySchema),
  TrashActionResponse: z.toJSONSchema(trashActionResponseSchema),
  AppleUpgradeTrackBody: z.toJSONSchema(appleUpgradeTrackBodySchema),
  AppleUpgradeTrackResponse: z.toJSONSchema(appleUpgradeTrackResponseSchema),
  AppleUpgradeCandidatesResponse: z.toJSONSchema(appleUpgradeCandidatesResponseSchema),
  AppleUpgradeBulkBody: z.toJSONSchema(appleUpgradeBulkBodySchema),
  AppleUpgradeBulkResponse: z.toJSONSchema(appleUpgradeBulkResponseSchema),
} as const;
