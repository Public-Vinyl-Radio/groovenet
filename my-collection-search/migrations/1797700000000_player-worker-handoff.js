/**
 * One row that carries a deploy's request to hand the server players over
 * without stopping AirPlay (#1513). The deploy writes phase `requested`, the old
 * worker moves it to `handed_off` once its engines are saved and left playing,
 * and the next worker deletes it as it adopts them. Additive: the previous
 * release neither reads nor writes it.
 */
export const up = (pgm) =>
  pgm.sql(`
  CREATE TABLE player_worker_handoff (
    id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    phase text NOT NULL CHECK (phase IN ('requested', 'handed_off')),
    updated_at timestamptz NOT NULL DEFAULT now()
  );
`);

export const down = (pgm) => pgm.dropTable("player_worker_handoff");
