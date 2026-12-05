-- Owner spot-check sheet for local-model album facts (#1334).
-- 30 albums with visible extracted facts, picked at random from one library,
-- every visible fact of each, as CSV. Mark one of right / wrong / unsupported
-- per row with an x, then score it with score.mjs.
--
--   psql "$DATABASE_URL" -v friend_id=6 -v seed=0.1334 -f evaluations/1334/sample.sql > sheet.csv
--
-- right: the passage says it and it is true of this album.
-- wrong: the passage says something else, or it is about another record.
-- unsupported: true or not, the passage does not say it.
\pset format csv
\o /dev/null
SELECT setseed(:seed);
\o
WITH albums_with_facts AS (
  SELECT DISTINCT ON (a.release_id) a.release_id, a.title, a.artist
  FROM albums a
  JOIN album_extracted_facts x ON x.discogs_release_id::text = a.release_id AND x.status <> 'hidden'
  WHERE a.friend_id = :friend_id
  ORDER BY a.release_id, a.id
),
picked AS (
  SELECT * FROM albums_with_facts ORDER BY random() LIMIT 30
)
SELECT p.release_id, p.title AS album, p.artist, x.id AS fact_id, x.field,
  COALESCE(x.edited_value, x.extracted_value) AS value,
  x.source || COALESCE(': ' || x.source_name, '') AS source,
  x.passage, '' AS "right", '' AS wrong, '' AS unsupported, '' AS note
FROM picked p
JOIN album_extracted_facts x ON x.discogs_release_id::text = p.release_id AND x.status <> 'hidden'
ORDER BY p.artist, p.title,
  array_position(ARRAY['scene', 'region', 'vocals', 'instrumentation', 'notable'], x.field), x.id;
