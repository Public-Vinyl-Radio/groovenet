import { dbQuery, withDbTransaction } from "@/lib/serverDb";
import type {
  ExtractedFact,
  ExtractedFactField,
  ExtractedFactSource,
  ExtractedFactStatus,
  FactExtractionStatus,
} from "@groovenet/contracts";
import type { AlbumFactInputs, FactSourceText } from "@/lib/localModel/albumFactPrompt";
import type { CheckedFact } from "@/lib/localModel/albumFactChecks";

/**
 * Album facts extracted by a local model (#1334), one result per Discogs
 * release (see the migration for why release, not master), with the owner's
 * edits and hides kept across re-extractions.
 */
const NUMERIC_RELEASE = "^[1-9][0-9]{0,17}$";

export type StoredExtraction = {
  status: FactExtractionStatus;
  model: string | null;
  model_digest: string | null;
  prompt_hash: string | null;
  options: Record<string, unknown> | null;
  input_hash: string;
  dropped: number;
  duration_ms: number | null;
  error: string | null;
  extracted_at: Date;
};
export type ExtractionSave = Omit<StoredExtraction, "extracted_at">;

export type AlbumFactCandidate = {
  release_id: number;
  inputs: AlbumFactInputs;
  /** The last result, for the no-op check. */
  previous: Pick<StoredExtraction, "status" | "input_hash" | "model_digest" | "prompt_hash"> | null;
};
export type AlbumFactScope = { friendId?: number; releaseId?: string };

type CandidateRow = {
  rid: string;
  title: string;
  artist: string;
  year: string | null;
  original_year: number | null;
  genres: string[] | null;
  styles: string[] | null;
  label: string | null;
  country: string | null;
  format: string | null;
  notes_text: string | null;
  wiki_extract: string | null;
  wiki_url: string | null;
  artist_summaries: { name: string; extract: string; url: string }[];
  credits: { name: string; role: string }[];
  companies: string[] | null;
  e_status: FactExtractionStatus | null;
  input_hash: string | null;
  model_digest: string | null;
  prompt_hash: string | null;
};

/**
 * One album row per release (a parsed copy first, then the oldest), with every
 * text the model reads and everything already known. The album's Wikipedia
 * summary is the work's (#1371, by master, else release); a hidden summary is
 * not used, since the owner judged it wrong.
 */
const CANDIDATES_SQL = `
  WITH picked AS (
    SELECT DISTINCT ON (a.release_id::bigint) a.id, a.release_id::bigint AS rid, a.title, a.artist,
      a.year, a.original_year, a.genres, a.styles, a.label, a.country, a.format,
      f.notes_text, f.master_id
    FROM albums a LEFT JOIN album_release_facts f ON f.album_id = a.id
    WHERE a.release_id ~ '${NUMERIC_RELEASE}'
      AND ($1::integer IS NULL OR a.friend_id = $1)
      AND ($2::text IS NULL OR a.release_id = $2)
    ORDER BY a.release_id::bigint, (f.album_id IS NULL), a.id
  )
  SELECT p.rid, p.title, p.artist, p.year, p.original_year, p.genres, p.styles, p.label,
    p.country, p.format, p.notes_text,
    w.extract AS wiki_extract, w.article_url AS wiki_url,
    COALESCE((
      SELECT json_agg(json_build_object('name', ar.name, 'extract', s.extract, 'url', s.article_url)
        ORDER BY aa.position, ar.id)
      FROM album_artists aa
      JOIN artists ar ON ar.id = aa.artist_id AND NOT ar.is_placeholder AND ar.merged_into IS NULL
      JOIN artist_wiki_summaries s ON s.artist_id = ar.id AND NOT s.hidden
      WHERE aa.album_id = p.id
    ), '[]'::json) AS artist_summaries,
    COALESCE((
      SELECT json_agg(json_build_object('name', COALESCE(NULLIF(c.credited_as, ''), c.name),
        'role', c.role) ORDER BY c.ordinal)
      FROM album_credits c WHERE c.album_id = p.id
    ), '[]'::json) AS credits,
    ARRAY(
      SELECT name FROM album_companies c WHERE c.album_id = p.id GROUP BY name ORDER BY min(ordinal)
    ) AS companies,
    e.status AS e_status, e.input_hash, e.model_digest, e.prompt_hash
  FROM picked p
  LEFT JOIN album_open_data o
    ON (p.master_id IS NOT NULL AND o.discogs_master_id = p.master_id)
    OR (p.master_id IS NULL AND o.discogs_release_id = p.rid)
  LEFT JOIN album_wiki_summaries w ON w.album_open_data_id = o.id AND NOT w.hidden
  LEFT JOIN album_fact_extractions e ON e.discogs_release_id = p.rid`;

const has = (text: string | null | undefined) => !!text && text.trim() !== "";

/** The sources the model is given, in a fixed order, each with the id it cites. */
export function sourcesOf(
  row: Pick<CandidateRow, "notes_text" | "wiki_extract" | "wiki_url" | "artist_summaries">,
) {
  const sources: FactSourceText[] = [];
  if (has(row.notes_text))
    sources.push({
      id: "notes",
      source: "discogs_notes",
      name: null,
      url: null,
      text: row.notes_text!,
    });
  if (has(row.wiki_extract))
    sources.push({
      id: "album_wikipedia",
      source: "wikipedia_album",
      name: null,
      url: row.wiki_url,
      text: row.wiki_extract!,
    });
  row.artist_summaries
    .filter((a) => has(a.extract))
    .forEach((a, i) =>
      sources.push({
        id: `artist_wikipedia_${i + 1}`,
        source: "wikipedia_artist",
        name: a.name,
        url: a.url,
        text: a.extract,
      }),
    );
  return sources;
}

function toCandidate(row: CandidateRow): AlbumFactCandidate {
  return {
    release_id: Number(row.rid),
    inputs: {
      title: row.title,
      artist: row.artist,
      sources: sourcesOf(row),
      known: {
        genres: row.genres ?? [],
        styles: row.styles ?? [],
        year: row.year,
        original_year: row.original_year,
        label: row.label,
        country: row.country,
        format: row.format,
        credits: row.credits,
        companies: row.companies ?? [],
      },
    },
    previous:
      row.e_status === null
        ? null
        : {
            status: row.e_status,
            input_hash: row.input_hash!,
            model_digest: row.model_digest,
            prompt_hash: row.prompt_hash,
          },
  };
}

type FactRow = {
  id: number;
  field: ExtractedFactField;
  extracted_value: string;
  edited_value: string | null;
  status: ExtractedFactStatus;
  source: ExtractedFactSource;
  source_name: string | null;
  source_url: string | null;
  passage: string;
};
export const toFact = (r: FactRow): ExtractedFact => ({
  id: r.id,
  field: r.field,
  value: r.edited_value ?? r.extracted_value,
  extracted_value: r.extracted_value,
  source: r.source,
  source_name: r.source_name,
  source_url: r.source_url,
  passage: r.passage,
  status: r.status,
});

export class AlbumExtractedFactsRepository {
  async isEnabled(): Promise<boolean> {
    const { rows } = await dbQuery<{ enabled: boolean }>(
      "SELECT enabled FROM local_model_settings WHERE id = 1",
    );
    return rows[0]?.enabled === true;
  }
  async setEnabled(enabled: boolean): Promise<boolean> {
    const { rows } = await dbQuery<{ enabled: boolean }>(
      `INSERT INTO local_model_settings (id, enabled, updated_at) VALUES (1, $1, current_timestamp)
      ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = current_timestamp
      RETURNING enabled`,
      [enabled],
    );
    return rows[0].enabled;
  }

  /**
   * Releases in scope that have some text to read, or a stored result (whose
   * text may since have gone), with their inputs and last result.
   */
  async candidates(scope: AlbumFactScope = {}): Promise<AlbumFactCandidate[]> {
    const { rows } = await dbQuery<CandidateRow>(
      `${CANDIDATES_SQL}
      ORDER BY e.extracted_at NULLS FIRST, p.rid`,
      [scope.friendId ?? null, scope.releaseId ?? null],
    );
    return rows.map(toCandidate).filter((c) => c.inputs.sources.length > 0 || c.previous !== null);
  }

  /** The release a library's album is keyed by, null when it has no Discogs ID, undefined when no such album. */
  async keyFor(releaseId: string, friendId: number): Promise<number | null | undefined> {
    const { rows } = await dbQuery<{ release_id: string }>(
      "SELECT release_id FROM albums WHERE release_id = $1 AND friend_id = $2",
      [releaseId, friendId],
    );
    if (!rows[0]) return undefined;
    return new RegExp(NUMERIC_RELEASE).test(rows[0].release_id) ? Number(rows[0].release_id) : null;
  }

  /**
   * One transaction. A failure records itself only where nothing succeeded
   * before, and never touches facts. Otherwise the model's rows are replaced;
   * rows the owner edited or hid stay, and a new fact with the same value is
   * not added beside them.
   */
  async save(releaseId: number, e: ExtractionSave, facts: CheckedFact[]): Promise<void> {
    await withDbTransaction(async (client) => {
      const params = [
        releaseId,
        e.status,
        e.input_hash,
        e.model,
        e.model_digest,
        e.prompt_hash,
        e.options === null ? null : JSON.stringify(e.options),
        e.dropped,
        e.duration_ms,
        e.error,
      ];
      const upsert = `INSERT INTO album_fact_extractions (discogs_release_id, status, input_hash, model,
          model_digest, prompt_hash, options, dropped, duration_ms, error, extracted_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
        ON CONFLICT (discogs_release_id) DO UPDATE SET status = EXCLUDED.status,
          input_hash = EXCLUDED.input_hash, model = EXCLUDED.model,
          model_digest = EXCLUDED.model_digest, prompt_hash = EXCLUDED.prompt_hash,
          options = EXCLUDED.options, dropped = EXCLUDED.dropped,
          duration_ms = EXCLUDED.duration_ms, error = EXCLUDED.error, extracted_at = now()`;
      if (e.status === "failed") {
        await client.query(`${upsert} WHERE album_fact_extractions.status = 'failed'`, params);
        return;
      }
      await client.query(upsert, params);
      await client.query(
        "DELETE FROM album_extracted_facts WHERE discogs_release_id = $1 AND status = 'extracted'",
        [releaseId],
      );
      const kept = await client.query<{ field: string; value_key: string }>(
        "SELECT field, value_key FROM album_extracted_facts WHERE discogs_release_id = $1",
        [releaseId],
      );
      const keep = new Set(kept.rows.map((r) => `${r.field}:${r.value_key}`));
      let position = 0;
      for (const f of facts) {
        position++;
        if (keep.has(`${f.field}:${f.value_key}`)) continue;
        await client.query(
          `INSERT INTO album_extracted_facts (discogs_release_id, field, extracted_value, value_key,
            source, source_name, source_url, passage, position)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            releaseId,
            f.field,
            f.value,
            f.value_key,
            f.source,
            f.source_name,
            f.source_url,
            f.passage,
            position,
          ],
        );
      }
    });
  }

  async extraction(releaseId: number): Promise<StoredExtraction | null> {
    const { rows } = await dbQuery<StoredExtraction>(
      `SELECT status, model, model_digest, prompt_hash, options, input_hash, dropped, duration_ms,
        error, extracted_at FROM album_fact_extractions WHERE discogs_release_id = $1`,
      [releaseId],
    );
    return rows[0] ?? null;
  }

  async facts(releaseId: number): Promise<ExtractedFact[]> {
    const { rows } = await dbQuery<FactRow>(
      `SELECT id, field, extracted_value, edited_value, status, source, source_name, source_url, passage
      FROM album_extracted_facts WHERE discogs_release_id = $1
      ORDER BY array_position(ARRAY['scene', 'region', 'vocals', 'instrumentation', 'notable'], field),
        position, id`,
      [releaseId],
    );
    return rows.map(toFact);
  }

  /**
   * The owner's change to one fact. `value` sets an edit (null resets it to the
   * extracted value); `hidden` hides or shows it, back to `edited` or
   * `extracted`. False when the fact is not this release's.
   */
  async update(
    releaseId: number,
    factId: number,
    change: { value?: string | null; hidden?: boolean },
  ): Promise<boolean> {
    const { rowCount } = await dbQuery(
      `UPDATE album_extracted_facts SET
        edited_value = CASE
          WHEN NOT $3::boolean THEN edited_value
          WHEN $4::text IS NULL OR $4::text = extracted_value THEN NULL
          ELSE $4::text END,
        status = CASE
          WHEN COALESCE($5::boolean, status = 'hidden') THEN 'hidden'
          WHEN (CASE WHEN $3::boolean THEN NULLIF($4::text, extracted_value) ELSE edited_value END)
            IS NOT NULL THEN 'edited'
          ELSE 'extracted' END,
        updated_at = now()
      WHERE discogs_release_id = $1 AND id = $2`,
      [releaseId, factId, change.value !== undefined, change.value ?? null, change.hidden ?? null],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Median model time per album over the latest extractions with this model. */
  async timing(model: string, sample = 50): Promise<{ ms: number | null; n: number }> {
    const { rows } = await dbQuery<{ ms: number | null; n: string | number }>(
      `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS ms, count(*) AS n
      FROM (
        SELECT duration_ms FROM album_fact_extractions
        WHERE status = 'extracted' AND model = $1 AND duration_ms IS NOT NULL
        ORDER BY extracted_at DESC LIMIT $2
      ) t`,
      [model, sample],
    );
    const ms = rows[0]?.ms;
    return {
      ms: ms === null || ms === undefined ? null : Math.round(Number(ms)),
      n: Number(rows[0]?.n ?? 0),
    };
  }
}
export const albumExtractedFactsRepository = new AlbumExtractedFactsRepository();
