import { describe, expect, it } from "vitest";
import {
  albumAboutBackfillRequestSchema,
  albumAboutBackfillRunSchema,
  albumAboutJsonSchemas,
  albumAboutQuerySchema,
  albumAboutSchema,
} from "./albumAbout.js";

const about = {
  release_id: "1065960",
  friend_id: 6,
  parsed: true,
  pressing: {
    release_year: 1998,
    original_year: 1970,
    is_reissue: true,
    signal: "master_year",
    master_id: 31598,
    master_year: 1970,
    reissue_format: [],
  },
  credits: [
    {
      class: "instrument",
      people: [
        {
          name: "Michael Carabello",
          credited_as: "Mike Carabello",
          discogs_artist_id: 359099,
          artist: null,
          roles: [{ role: "Congas", detail: null, tracks: ["A1"] }],
        },
      ],
    },
  ],
  companies: [
    {
      type: "Recorded At",
      group: "studio",
      companies: [{ name: "Wally Heider Studios", discogs_id: 1, catno: null }],
    },
  ],
  notes: {
    text: "Matte gatefold sleeve.",
    segments: [{ kind: "text", text: "Matte gatefold sleeve.", href: null, internal: false }],
  },
};

describe("album about contracts (#1331)", () => {
  it("accepts a full and an unparsed album", () => {
    expect(albumAboutSchema.parse(about)).toEqual(about);
    expect(
      albumAboutSchema.parse({
        ...about,
        parsed: false,
        pressing: null,
        credits: [],
        companies: [],
        notes: null,
      }),
    ).toMatchObject({ parsed: false });
  });

  it("rejects an unknown role class or signal", () => {
    expect(
      albumAboutSchema.safeParse({ ...about, credits: [{ class: "dance", people: [] }] }).success,
    ).toBe(false);
    expect(
      albumAboutSchema.safeParse({ ...about, pressing: { ...about.pressing, signal: "guess" } })
        .success,
    ).toBe(false);
  });

  it("coerces friend_id in the query and bounds the backfill request", () => {
    expect(albumAboutQuerySchema.parse({ friend_id: "6" })).toEqual({ friend_id: 6 });
    expect(albumAboutQuerySchema.safeParse({ friend_id: "0" }).success).toBe(false);
    expect(albumAboutBackfillRequestSchema.parse({})).toEqual({});
    expect(albumAboutBackfillRequestSchema.safeParse({ master_limit: 0 }).success).toBe(false);
  });

  it("describes a run", () => {
    const run = {
      run_id: "r",
      phase: "masters",
      total: 1,
      parsed: 1,
      unchanged: 0,
      missing_files: 0,
      failed: 0,
      with_credits: 1,
      with_companies: 1,
      with_notes: 1,
      reissue_format: 0,
      masters: { total: 1, fetched: 0, not_found: 0, failed: 0, skipped: "no_token" },
      errors: [],
      started_at: 1,
      updated_at: 2,
      complete: false,
    };
    expect(albumAboutBackfillRunSchema.parse(run)).toEqual(run);
    expect(Object.keys(albumAboutJsonSchemas)).toEqual([
      "AlbumAbout",
      "AlbumAboutBackfillRequest",
      "AlbumAboutBackfillRun",
    ]);
  });
});
