import { describe, expect, it, vi } from "vitest";
import {
  down as downProvider,
  up as upProvider,
} from "../../../../migrations/1798060000000_audio-provider-columns.js";
import {
  BACKFILL_SQL,
  LEGACY_LINK_COLUMNS,
  MIRROR_FUNCTION_SQL,
  down,
  up,
} from "../../../../migrations/1798070000000_source-link-tables.js";

// The SQL itself runs against Postgres in sourceLinks.integration.test.ts
// (`just db-test sourceLinks`) and `just migrate-test`; these pin its shape.
const pgm = () => ({ sql: vi.fn(), addColumns: vi.fn(), dropColumns: vi.fn() });
type Builder = Parameters<typeof up>[0];

describe("audio provider columns migration (#1675)", () => {
  it("widens the audio_source CHECK and adds the nullable columns", () => {
    const p = pgm();
    upProvider(p as unknown as Builder);
    const sql = String(p.sql.mock.calls[0][0]);
    for (const value of ["apple_music", "youtube", "soundcloud", "upload", "unknown"]) {
      expect(sql).toContain(`'${value}'`);
    }
    for (const value of ["vinyl_master", "import", "provider"]) expect(sql).toContain(`'${value}'`);
    expect(p.addColumns).toHaveBeenCalledWith("tracks", {
      audio_provider: { type: "text" },
      audio_provenance: { type: "jsonb" },
    });
  });

  it("rolls back to the narrow CHECK, relabelling rows the old one would refuse", () => {
    const p = pgm();
    downProvider(p as unknown as Builder);
    expect(p.dropColumns).toHaveBeenCalledWith("tracks", ["audio_provider", "audio_provenance"]);
    const sql = String(p.sql.mock.calls[0][0]);
    expect(sql).toContain("SET audio_source = 'unknown'");
    expect(sql).not.toMatch(/ADD CONSTRAINT[^;]*vinyl_master/);
  });
});

describe("source link tables migration (#1675)", () => {
  it("covers exactly the three legacy columns", () => {
    expect(LEGACY_LINK_COLUMNS).toEqual({
      apple_music: "apple_music_url",
      youtube: "youtube_url",
      soundcloud: "soundcloud_url",
    });
    for (const column of Object.values(LEGACY_LINK_COLUMNS)) {
      expect(BACKFILL_SQL).toContain(`t.${column}`);
      expect(MIRROR_FUNCTION_SQL).toContain(`NEW.${column}`);
    }
    expect(BACKFILL_SQL).toContain("'column'");
  });

  it("creates both tables, then backfills, then the function, then the trigger", () => {
    const p = pgm();
    up(p as unknown as Builder);
    const sql = p.sql.mock.calls.map(([text]) => String(text));
    expect(sql[0]).toContain("CREATE TABLE track_links");
    expect(sql[0]).toContain("CREATE TABLE album_links");
    expect(sql[0]).toContain("WHERE is_primary");
    expect(sql[0]).toContain("ON DELETE CASCADE");
    expect(sql[1]).toBe(BACKFILL_SQL);
    expect(sql[2]).toBe(MIRROR_FUNCTION_SQL);
    expect(sql[3]).toContain(
      "AFTER INSERT OR UPDATE OF apple_music_url, youtube_url, soundcloud_url ON tracks",
    );
  });

  it("drops the trigger before the function and the tables", () => {
    const p = pgm();
    down(p as unknown as Builder);
    const sql = String(p.sql.mock.calls[0][0]);
    expect(sql.indexOf("DROP TRIGGER")).toBeLessThan(sql.indexOf("DROP FUNCTION"));
    expect(sql.indexOf("DROP FUNCTION")).toBeLessThan(
      sql.indexOf("DROP TABLE IF EXISTS album_links"),
    );
    expect(sql).toContain("DROP TABLE IF EXISTS track_links");
  });
});
