import type {
  ImportCandidate,
  ImportMatchMethod,
  ImportOfferStatus,
  ImportPolicy,
  ImportTags,
} from "@groovenet/contracts";
import { ownedTrackSql } from "@/lib/albumOwnershipSql";
import { dbQuery } from "@/lib/serverDb";

/** An `import_offers` row (#1679). */
export type ImportOfferRow = {
  id: number;
  provider: string;
  friend_id: number;
  sha256: string;
  file_path: string;
  size_bytes: string | number;
  duration_seconds: number | null;
  format: string;
  tags: ImportTags;
  status: ImportOfferStatus;
  match_method: ImportMatchMethod | null;
  reason: string | null;
  track_id: string | null;
  policy: ImportPolicy;
  candidates: ImportCandidate[];
  error: string | null;
  created_at: Date | string;
};

/** A library track an offer may belong to. */
export type MatchTrack = {
  track_id: string;
  title: string;
  artist: string;
  album: string | null;
  position: string | null;
  duration_seconds: number | null;
  release_id: string | null;
  has_audio: boolean;
};

export type NewImportOffer = {
  provider: string;
  friend_id: number;
  sha256: string;
  file_path: string;
  size_bytes: number;
  duration_seconds: number | null;
  format: string;
  tags: ImportTags;
  status: Extract<ImportOfferStatus, "accepted" | "review">;
  match_method: ImportMatchMethod | null;
  reason: string | null;
  track_id: string | null;
  candidates: ImportCandidate[];
};

const COLUMNS = `id::int AS id, provider, friend_id, sha256, file_path, size_bytes, duration_seconds, format,
  tags, status, match_method, reason, track_id, policy, candidates, error, created_at`;

const TRACK_COLUMNS = `t.track_id, t.title, t.artist, t.album, t.position, t.duration_seconds,
  t.release_id, (t.local_audio_url IS NOT NULL AND btrim(t.local_audio_url) <> '') AS has_audio`;

/** Library tracks that are owned and not deleted, in release order. */
const LIVE = (alias: string) => `${alias}.deleted_at IS NULL AND ${ownedTrackSql(alias)}`;

async function tracks(sql: string, params: unknown[]): Promise<MatchTrack[]> {
  const { rows } = await dbQuery<MatchTrack>(sql, params);
  return rows;
}

export const importOfferRepository = {
  /** Tracks of one owned release, in the order Discogs lists them. */
  tracksOfRelease(friendId: number, releaseId: string): Promise<MatchTrack[]> {
    return tracks(
      `SELECT ${TRACK_COLUMNS} FROM tracks t
       WHERE t.friend_id = $1 AND t.release_id = $2 AND ${LIVE("t")} ORDER BY t.id`,
      [friendId, releaseId],
    );
  },

  tracksByIsrc(friendId: number, isrc: string): Promise<MatchTrack[]> {
    return tracks(
      `SELECT ${TRACK_COLUMNS} FROM tracks t
       WHERE t.friend_id = $1 AND upper(t.isrc) = upper($2) AND ${LIVE("t")} ORDER BY t.id`,
      [friendId, isrc],
    );
  },

  /** Owned releases whose title matches (case and punctuation aside), with their tracks. */
  tracksOfAlbum(friendId: number, normalisedAlbum: string): Promise<MatchTrack[]> {
    return tracks(
      `SELECT ${TRACK_COLUMNS} FROM tracks t
       JOIN albums a ON a.friend_id = t.friend_id AND a.release_id = t.release_id
       WHERE t.friend_id = $1 AND a.ownership = 'owned' AND ${LIVE("t")}
         AND regexp_replace(lower(a.title), '[^a-z0-9]+', '', 'g') = $2
       ORDER BY t.release_id, t.id`,
      [friendId, normalisedAlbum],
    );
  },

  tracksByTitle(friendId: number, normalisedTitle: string): Promise<MatchTrack[]> {
    return tracks(
      `SELECT ${TRACK_COLUMNS} FROM tracks t
       WHERE t.friend_id = $1 AND ${LIVE("t")}
         AND regexp_replace(lower(t.title), '[^a-z0-9]+', '', 'g') = $2
       ORDER BY t.id LIMIT 50`,
      [friendId, normalisedTitle],
    );
  },

  /** The track an owner picked, for the same owned-and-live rule as a match. */
  async findTrack(friendId: number, trackId: string): Promise<MatchTrack | null> {
    const rows = await tracks(
      `SELECT ${TRACK_COLUMNS} FROM tracks t
       WHERE t.friend_id = $1 AND t.track_id = $2 AND t.deleted_at IS NULL LIMIT 1`,
      [friendId, trackId],
    );
    return rows[0] ?? null;
  },

  /** Insert an offer unless this file was offered before. Returns the row, or null when known. */
  async insertIfNew(offer: NewImportOffer): Promise<ImportOfferRow | null> {
    const { rows } = await dbQuery<ImportOfferRow>(
      `INSERT INTO import_offers (provider, friend_id, sha256, file_path, size_bytes,
         duration_seconds, format, tags, status, match_method, reason, track_id, candidates)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::jsonb)
       ON CONFLICT (provider, friend_id, sha256) DO NOTHING
       RETURNING ${COLUMNS}`,
      [
        offer.provider,
        offer.friend_id,
        offer.sha256,
        offer.file_path,
        offer.size_bytes,
        offer.duration_seconds,
        offer.format,
        JSON.stringify(offer.tags),
        offer.status,
        offer.match_method,
        offer.reason,
        offer.track_id,
        JSON.stringify(offer.candidates),
      ],
    );
    return rows[0] ?? null;
  },

  async get(id: number): Promise<ImportOfferRow | null> {
    const { rows } = await dbQuery<ImportOfferRow>(
      `SELECT ${COLUMNS} FROM import_offers WHERE id = $1`,
      [id],
    );
    return rows[0] ?? null;
  },

  async listAccepted(provider: string): Promise<ImportOfferRow[]> {
    const { rows } = await dbQuery<ImportOfferRow>(
      `SELECT ${COLUMNS} FROM import_offers
       WHERE provider = $1 AND status = 'accepted' ORDER BY id LIMIT 50`,
      [provider],
    );
    return rows;
  },

  async list(statuses: ImportOfferStatus[], limit: number): Promise<ImportOfferRow[]> {
    const { rows } = await dbQuery<ImportOfferRow>(
      `SELECT ${COLUMNS} FROM import_offers WHERE status = ANY($1::text[])
       ORDER BY id DESC LIMIT $2`,
      [statuses, limit],
    );
    return rows;
  },

  async counts(): Promise<Record<string, number>> {
    const { rows } = await dbQuery<{ status: string; count: string }>(
      "SELECT status, count(*) AS count FROM import_offers GROUP BY status",
    );
    return Object.fromEntries(rows.map((r) => [r.status, Number(r.count)]));
  },

  /** Move an offer out of `from`; false when it was not in that state (a second click). */
  async transition(
    id: number,
    from: ImportOfferStatus[],
    to: ImportOfferStatus,
    patch: {
      track_id?: string;
      policy?: ImportPolicy;
      match_method?: ImportMatchMethod;
      error?: string | null;
    } = {},
  ): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE import_offers SET status = $3,
         track_id = COALESCE($4, track_id), policy = COALESCE($5, policy),
         match_method = COALESCE($6, match_method), error = $7, updated_at = now()
       WHERE id = $1 AND status = ANY($2::text[])`,
      [
        id,
        from,
        to,
        patch.track_id ?? null,
        patch.policy ?? null,
        patch.match_method ?? null,
        patch.error ?? null,
      ],
    );
    return (rowCount ?? 0) > 0;
  },
};
