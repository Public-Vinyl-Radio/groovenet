import { describe, expect, it, vi } from "vitest";
import chalk from "chalk";
import type { AlbumAbout, AlbumAboutBackfillRun } from "@groovenet/client";
import {
  formatAbout,
  formatAboutProgress,
  formatAboutReport,
  pressingLine,
  runAlbumAbout,
  runAlbumAboutBackfill,
} from "./albumsAbout.js";

chalk.level = 0;

const pressing = {
  release_year: 1998,
  original_year: 1974,
  is_reissue: true,
  signal: "master_year" as const,
  master_id: 5,
  master_year: 1974,
  reissue_format: [],
};

const about: AlbumAbout = {
  release_id: "1",
  friend_id: 6,
  parsed: true,
  pressing,
  credits: [
    {
      class: "instrument",
      people: [
        {
          name: "Airto Moreira",
          credited_as: "Airto",
          discogs_artist_id: 9,
          artist: { slug: "airto", name: "Airto Moreira" },
          roles: [{ role: "Percussion", detail: "Congas", tracks: ["A1", "B2"] }],
        },
      ],
    },
    {
      class: "production",
      people: [
        {
          name: "Rudy Van Gelder",
          credited_as: "Rudy Van Gelder",
          discogs_artist_id: null,
          artist: null,
          roles: [{ role: "Engineer", detail: null, tracks: null }],
        },
      ],
    },
  ],
  companies: [
    {
      type: "Recorded At",
      group: "studio",
      companies: [{ name: "Van Gelder Studio", discogs_id: 1, catno: null }],
    },
  ],
  notes: { text: "Gatefold sleeve.", segments: [] },
};

const run = (patch: Partial<AlbumAboutBackfillRun> = {}): AlbumAboutBackfillRun => ({
  run_id: "r1",
  phase: "done",
  total: 3,
  parsed: 2,
  unchanged: 1,
  missing_files: 0,
  failed: 0,
  with_credits: 2,
  with_companies: 1,
  with_notes: 1,
  reissue_format: 1,
  masters: { total: 2, fetched: 2, not_found: 0, failed: 0, skipped: null },
  errors: [],
  started_at: 1,
  updated_at: 2,
  complete: true,
  ...patch,
});

const io = () => {
  const lines: string[] = [];
  let out = "";
  return {
    lines,
    get out() {
      return out;
    },
    log: (l: string) => lines.push(l),
    write: (t: string) => {
      out += t;
    },
  };
};

describe("pressingLine", () => {
  it("says reissue of the original year when the years decide", () => {
    expect(pressingLine(pressing)).toBe("1998 reissue of the 1974 original");
  });
  it("names the format words when only the format says reissue", () => {
    expect(
      pressingLine({
        ...pressing,
        original_year: null,
        signal: "format",
        reissue_format: ["Repress"],
      }),
    ).toBe("Repress · 1998");
    expect(
      pressingLine({ ...pressing, release_year: null, original_year: null, reissue_format: [] }),
    ).toBe("Reissue");
  });
  it("falls back to the original or release year, else nothing", () => {
    expect(
      pressingLine({ ...pressing, is_reissue: false, original_year: 1974, release_year: null }),
    ).toBe("Original release 1974");
    expect(pressingLine({ ...pressing, is_reissue: false, original_year: null })).toBe(
      "Released 1998",
    );
    expect(
      pressingLine({ ...pressing, is_reissue: null, original_year: null, release_year: null }),
    ).toBeNull();
    expect(pressingLine(null)).toBeNull();
  });
});

describe("formatAbout", () => {
  it("lists who played what, companies and notes", () => {
    const text = formatAbout(about).join("\n");
    expect(text).toContain("1998 reissue of the 1974 original");
    expect(text).toContain("Musicians");
    expect(text).toContain("Airto (Airto Moreira) — Percussion [Congas] (A1, B2) → /artists/airto");
    expect(text).toContain("Rudy Van Gelder — Engineer");
    expect(text).toContain("Recorded At: Van Gelder Studio");
    expect(text).toContain("Gatefold sleeve.");
  });
  it("says when a release was never read, or has nothing", () => {
    expect(formatAbout({ ...about, parsed: false })[0]).toContain("about-backfill");
    const empty = formatAbout({
      ...about,
      pressing: null,
      credits: [],
      companies: [],
      notes: null,
    });
    expect(empty[0]).toContain("no credits, notes or companies");
  });
});

describe("default output", () => {
  it("writes to the console when no io is given", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await runAlbumAbout({ getAlbumAbout: vi.fn().mockResolvedValue(about) }, "1", { friendId: 6 });
    await runAlbumAbout({ getAlbumAbout: vi.fn().mockResolvedValue(about) }, "1", {
      friendId: 6,
      json: true,
    });
    expect(log).toHaveBeenCalled();
    expect(write).toHaveBeenCalled();
    log.mockRestore();
    write.mockRestore();
  });
});

describe("runAlbumAbout", () => {
  it("prints lines, or JSON", async () => {
    const client = { getAlbumAbout: vi.fn().mockResolvedValue(about) };
    const out = io();
    await runAlbumAbout(client, "1", { friendId: 6 }, out);
    expect(client.getAlbumAbout).toHaveBeenCalledWith("1", 6);
    expect(out.lines.join("\n")).toContain("Musicians");
    const json = io();
    await runAlbumAbout(client, "1", { friendId: 6, json: true }, json);
    expect(JSON.parse(json.out).release_id).toBe("1");
  });
});

describe("backfill formatting", () => {
  it("shows the phase it is in", () => {
    expect(formatAboutProgress(run({ phase: "facts", parsed: 1, unchanged: 0 }))).toBe(
      "  parsing  1/3",
    );
    expect(
      formatAboutProgress(
        run({
          phase: "masters",
          masters: { total: 4, fetched: 1, not_found: 1, failed: 0, skipped: null },
        }),
      ),
    ).toBe("  master years  2/4");
  });
  it("reports outcomes and why masters were skipped", () => {
    expect(formatAboutReport(run()).join("\n")).toContain("2 fetched, 0 not found, 0 failed of 2");
    expect(
      formatAboutReport(
        run({ missing_files: 1, failed: 1, masters: { ...run().masters, skipped: "no_token" } }),
      ).join("\n"),
    ).toMatch(/1 without a release file[\s\S]*1 failed[\s\S]*no Discogs token/);
    expect(
      formatAboutReport(run({ masters: { ...run().masters, skipped: "disabled" } })).join("\n"),
    ).toContain("--no-masters");
  });

  it("reports the recomputed original years, and says nothing for an older server (#1338)", () => {
    expect(formatAboutReport(run({ original_years_updated: 121 })).join("\n")).toContain(
      "original years: 121 updated",
    );
    expect(formatAboutReport(run()).join("\n")).not.toContain("original years");
  });
});

describe("runAlbumAboutBackfill", () => {
  it("forwards options, polls to completion and reports", async () => {
    const client = {
      startAlbumAboutBackfill: vi.fn().mockResolvedValue(run({ phase: "facts", complete: false })),
      getAlbumAboutBackfillRun: vi
        .fn()
        .mockResolvedValueOnce(run({ phase: "masters", complete: false, errors: ["x: boom"] }))
        .mockResolvedValueOnce(run({ errors: ["x: boom"] })),
    };
    const out = io();
    const code = await runAlbumAboutBackfill(
      client,
      { friendId: 6, force: true, masters: false, masterLimit: 5, pollInterval: 0 },
      out,
    );
    expect(client.startAlbumAboutBackfill).toHaveBeenCalledWith({
      friend_id: 6,
      force: true,
      masters: false,
      master_limit: 5,
    });
    expect(code).toBe(0);
    expect(out.lines.filter((l) => l.includes("x: boom"))).toHaveLength(1);
    expect(out.lines.join("\n")).toContain("2 parsed");
  });

  it("returns at once with --no-wait, as text or JSON", async () => {
    const client = {
      startAlbumAboutBackfill: vi.fn().mockResolvedValue(run({ complete: false })),
      getAlbumAboutBackfillRun: vi.fn(),
    };
    const out = io();
    expect(await runAlbumAboutBackfill(client, { wait: false }, out)).toBe(0);
    expect(client.startAlbumAboutBackfill).toHaveBeenCalledWith({});
    expect(out.lines.join("\n")).toContain("run r1");
    const json = io();
    await runAlbumAboutBackfill(client, { wait: false, json: true }, json);
    expect(JSON.parse(json.out).run_id).toBe("r1");
    expect(client.getAlbumAboutBackfillRun).not.toHaveBeenCalled();
  });

  it("prints the finished run as JSON and exits 1 on failures", async () => {
    const client = {
      startAlbumAboutBackfill: vi.fn().mockResolvedValue(run({ complete: false })),
      getAlbumAboutBackfillRun: vi
        .fn()
        .mockResolvedValue(run({ masters: { ...run().masters, failed: 1 } })),
    };
    const out = io();
    expect(await runAlbumAboutBackfill(client, { json: true }, out)).toBe(1);
    expect(JSON.parse(out.out).masters.failed).toBe(1);
  });
});
