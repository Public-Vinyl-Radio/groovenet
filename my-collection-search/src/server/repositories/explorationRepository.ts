import type {
  ExplorationEvent,
  ExplorationKind,
  ExplorationSource,
  ExplorationSubjectType,
} from "@groovenet/contracts";
import { dbQuery } from "@/lib/serverDb";

/**
 * The exploration log (#1437): `exploration_events`, append-only, per
 * household profile. Nothing here updates or deletes a row. Discogs ids are
 * `bigint` in Postgres (strings from `pg`) and numbers here: Discogs' ids are
 * far below 2^53.
 */

/** One row to insert; the service has resolved the profile, library and source. */
export type ExplorationEventRow = {
  profile_id: string;
  friend_id: number | null;
  topic: string | null;
  source: ExplorationSource;
  kind: ExplorationKind;
  discogs_master_id: number | null;
  discogs_release_id: number | null;
  discogs_artist_id: number | null;
  discogs_label_id: number | null;
  release_id: string | null;
  evidence: Record<string, unknown> | null;
};

export type ExplorationListFilter = {
  topic?: string;
  kinds?: ExplorationKind[];
  since?: string;
  limit: number;
};

/** Events per kind for one topic. */
export type TopicKindRow = {
  topic: string;
  kind: ExplorationKind;
  n: number;
  first_at: Date;
  last_at: Date;
};

/** Events per kind and topic for one subject (`topic` null: logged without one). */
export type SubjectKindRow = {
  type: ExplorationSubjectType;
  id: number;
  kind: ExplorationKind;
  topic: string | null;
  n: number;
  last_at: Date;
};

const SUBJECT_COLUMN: Record<ExplorationSubjectType, string> = {
  master: "discogs_master_id",
  release: "discogs_release_id",
  artist: "discogs_artist_id",
  label: "discogs_label_id",
};

type RawEvent = Omit<
  ExplorationEvent,
  | "id"
  | "created_at"
  | "discogs_master_id"
  | "discogs_release_id"
  | "discogs_artist_id"
  | "discogs_label_id"
> & {
  id: string;
  created_at: Date;
  discogs_master_id: string | null;
  discogs_release_id: string | null;
  discogs_artist_id: string | null;
  discogs_label_id: string | null;
};

const num = (value: string | null) => (value === null ? null : Number(value));

export function toEvent(row: RawEvent): ExplorationEvent {
  return {
    ...row,
    id: Number(row.id),
    created_at: row.created_at.toISOString(),
    discogs_master_id: num(row.discogs_master_id),
    discogs_release_id: num(row.discogs_release_id),
    discogs_artist_id: num(row.discogs_artist_id),
    discogs_label_id: num(row.discogs_label_id),
  };
}

const EVENT_COLUMNS = `id, profile_id, friend_id, created_at, topic, source, kind,
  discogs_master_id, discogs_release_id, discogs_artist_id, discogs_label_id,
  release_id, evidence`;

export class ExplorationRepository {
  /** Append a batch in one statement. Returns how many rows went in. */
  async insert(rows: ExplorationEventRow[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { rowCount } = await dbQuery(
      `INSERT INTO exploration_events (
         profile_id, friend_id, topic, source, kind,
         discogs_master_id, discogs_release_id, discogs_artist_id, discogs_label_id,
         release_id, evidence)
       SELECT profile_id, friend_id, topic, source, kind,
         discogs_master_id, discogs_release_id, discogs_artist_id, discogs_label_id,
         release_id, evidence
       FROM jsonb_to_recordset($1::jsonb) AS r(
         profile_id uuid, friend_id integer, topic text, source text, kind text,
         discogs_master_id bigint, discogs_release_id bigint, discogs_artist_id bigint,
         discogs_label_id bigint, release_id varchar(255), evidence jsonb)`,
      [JSON.stringify(rows)],
    );
    return rowCount ?? 0;
  }

  /** Newest first. `topic` matches case-insensitively, as topics are grouped. */
  async list(profileId: string, filter: ExplorationListFilter): Promise<ExplorationEvent[]> {
    const params: unknown[] = [profileId];
    const where = ["profile_id = $1"];
    if (filter.topic) {
      params.push(filter.topic);
      where.push(`topic_key = lower(btrim($${params.length}))`);
    }
    if (filter.kinds?.length) {
      params.push(filter.kinds);
      where.push(`kind = ANY($${params.length}::text[])`);
    }
    if (filter.since) {
      params.push(filter.since);
      where.push(`created_at >= $${params.length}::timestamptz`);
    }
    params.push(filter.limit);
    const { rows } = await dbQuery<RawEvent>(
      `SELECT ${EVENT_COLUMNS} FROM exploration_events
       WHERE ${where.join(" AND ")}
       ORDER BY created_at DESC, id DESC
       LIMIT $${params.length}`,
      params,
    );
    return rows.map(toEvent);
  }

  /** Counts per topic and kind, each topic under its latest spelling. */
  async topicKinds(profileId: string): Promise<TopicKindRow[]> {
    const { rows } = await dbQuery<TopicKindRow>(
      `WITH spelled AS (
         SELECT DISTINCT ON (topic_key) topic_key, topic
         FROM exploration_events
         WHERE profile_id = $1 AND topic_key IS NOT NULL
         ORDER BY topic_key, created_at DESC, id DESC
       )
       SELECT s.topic, e.kind, count(*)::int AS n,
         min(e.created_at) AS first_at, max(e.created_at) AS last_at
       FROM exploration_events e
       JOIN spelled s ON s.topic_key = e.topic_key
       WHERE e.profile_id = $1
       GROUP BY s.topic, e.kind`,
      [profileId],
    );
    return rows;
  }

  /** Counts per kind and topic for the subjects asked, one query per subject type asked. */
  async subjectKinds(
    profileId: string,
    subjects: { type: ExplorationSubjectType; id: number }[],
  ): Promise<SubjectKindRow[]> {
    const byType = new Map<ExplorationSubjectType, number[]>();
    for (const s of subjects) byType.set(s.type, [...(byType.get(s.type) ?? []), s.id]);
    const out: SubjectKindRow[] = [];
    for (const [type, ids] of byType) {
      const column = SUBJECT_COLUMN[type];
      const { rows } = await dbQuery<Omit<SubjectKindRow, "id" | "type"> & { id: string }>(
        `SELECT ${column} AS id, kind, topic, count(*)::int AS n, max(created_at) AS last_at
         FROM exploration_events
         WHERE profile_id = $1 AND ${column} = ANY($2::bigint[])
         GROUP BY ${column}, kind, topic`,
        [profileId, ids],
      );
      for (const row of rows) out.push({ ...row, type, id: Number(row.id) });
    }
    return out;
  }
}

export const explorationRepository = new ExplorationRepository();
