import { describe, expect, it, vi } from "vitest";
import {
  FILL_ORIGINAL_YEAR_SQL,
  down,
  up,
} from "../../../../migrations/1796300000000_album-original-year.js";

// The migration's statements, in order. The SQL itself runs against Postgres in
// albumOriginalYear.integration.test.ts (`just db-test albumOriginalYear`) and `just migrate-test`.
const migration = () => ({
  sql: vi.fn(),
  addColumns: vi.fn(),
  addConstraint: vi.fn(),
  dropConstraint: vi.fn(),
  dropColumns: vi.fn(),
});

type Builder = Parameters<typeof up>[0];

describe("album original year migration (#1338)", () => {
  it("adds the year parser, the columns, the source check and the index, then fills them", () => {
    const pgm = migration();
    up(pgm as unknown as Builder);
    const sql = pgm.sql.mock.calls.map(([text]) => String(text));
    expect(sql[0]).toContain("CREATE FUNCTION album_pressing_year(value text)");
    expect(sql[0]).toContain("IMMUTABLE");
    expect(pgm.addColumns).toHaveBeenCalledWith("albums", {
      original_year: { type: "integer" },
      original_year_source: { type: "text" },
    });
    const [, name, { check }] = pgm.addConstraint.mock.calls[0];
    expect(name).toBe("albums_original_year_source_check");
    // Both IS NOT NULLs: a CHECK that comes out NULL would pass a year without a source.
    expect(check).toContain("original_year IS NOT NULL");
    expect(check).toContain("original_year_source IS NOT NULL");
    expect(sql[1]).toContain("albums_friend_effective_year_idx");
    expect(sql[1]).toContain("COALESCE(original_year, album_pressing_year(year))");
    expect(sql[2]).toBe(FILL_ORIGINAL_YEAR_SQL);
    expect(FILL_ORIGINAL_YEAR_SQL).toContain("IS DISTINCT FROM 'manual'");
  });

  it("drops all of it on the way down", () => {
    const pgm = migration();
    down(pgm as unknown as Builder);
    expect(pgm.sql.mock.calls[0][0]).toContain(
      "DROP INDEX IF EXISTS albums_friend_effective_year_idx",
    );
    expect(pgm.dropConstraint).toHaveBeenCalledWith("albums", "albums_original_year_source_check");
    expect(pgm.dropColumns).toHaveBeenCalledWith("albums", [
      "original_year",
      "original_year_source",
    ]);
    expect(pgm.sql.mock.calls[1][0]).toContain("DROP FUNCTION album_pressing_year(text)");
  });
});
