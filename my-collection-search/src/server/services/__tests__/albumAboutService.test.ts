import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  getFacts: vi.fn(),
  listCredits: vi.fn(),
  listCompanies: vi.fn(),
  linkedArtists: vi.fn(),
  libraryReleases: vi.fn(),
  writeFacts: vi.fn(),
  saveMaster: vi.fn(),
  refreshOriginalYears: vi.fn(),
}));
vi.mock("@/server/repositories/albumFactsRepository", () => ({ albumFactsRepository: repo }));
const discogs = vi.hoisted(() => ({ getMasterYear: vi.fn() }));
vi.mock("@/server/services/discogsApiClient", () => discogs);

import { getAlbumAbout } from "../albumAboutService";
import { fillMasterYears, writeReleaseFacts } from "../albumFactsService";

beforeEach(() => {
  vi.resetAllMocks();
  repo.listCredits.mockResolvedValue([]);
  repo.listCompanies.mockResolvedValue([]);
  repo.linkedArtists.mockResolvedValue([]);
  repo.libraryReleases.mockResolvedValue([]);
});

const facts = {
  album_id: 1,
  master_id: "31598",
  release_year: 1998,
  reissue_format: [],
  notes_text: "x",
  notes_segments: [
    { kind: "text", text: "Played by " },
    { kind: "artist", discogs_id: 9, text: null },
    { kind: "text", text: ", see " },
    { kind: "release", discogs_id: 100, text: null },
  ],
  master_year: 1974,
};

describe("getAlbumAbout", () => {
  it("is null for an album the library doesn't have", async () => {
    repo.getFacts.mockResolvedValue(null);
    expect(await getAlbumAbout("1", 6)).toBeNull();
  });

  it("says not parsed, with nothing else, before the release was read", async () => {
    repo.getFacts.mockResolvedValue({ albumId: 1, facts: null });
    expect(await getAlbumAbout("1", 6)).toEqual({
      release_id: "1",
      friend_id: 6,
      parsed: false,
      pressing: null,
      credits: [],
      companies: [],
      notes: null,
    });
    expect(repo.listCredits).not.toHaveBeenCalled();
  });

  it("assembles pressing, linked credits, companies and resolved notes", async () => {
    repo.getFacts.mockResolvedValue({ albumId: 1, facts });
    repo.listCredits.mockResolvedValue([
      {
        ordinal: 0,
        discogs_artist_id: "9",
        name: "Airto Moreira",
        credited_as: "Airto",
        role: "Congas",
        role_raw: "Congas",
        role_detail: null,
        role_class: "instrument",
        tracks: null,
        track_position: "A1",
      },
    ]);
    repo.listCompanies.mockResolvedValue([
      { ordinal: 0, entity_type: "Copyright (c)", name: "Label", discogs_id: null, catno: null },
      { ordinal: 1, entity_type: "Pressed By", name: "Plant", discogs_id: "5", catno: null },
    ]);
    repo.linkedArtists.mockResolvedValue([
      { discogs_artist_id: "9", slug: "airto", name: "Airto Moreira" },
    ]);
    repo.libraryReleases.mockResolvedValue([{ release_id: "100", title: "Abraxas" }]);

    const about = await getAlbumAbout("1", 6);
    expect(repo.linkedArtists).toHaveBeenCalledWith([9], 6);
    expect(repo.libraryReleases).toHaveBeenCalledWith([100], 6);
    expect(about?.pressing).toEqual({
      release_year: 1998,
      original_year: 1974,
      is_reissue: true,
      signal: "master_year",
      master_id: 31598,
      master_year: 1974,
      reissue_format: [],
    });
    expect(about?.credits[0].people[0]).toMatchObject({
      credited_as: "Airto",
      artist: { slug: "airto", name: "Airto Moreira" },
      roles: [{ role: "Congas", tracks: ["A1"] }],
    });
    expect(about?.companies).toEqual([
      {
        type: "Pressed By",
        group: "studio",
        companies: [{ name: "Plant", discogs_id: 5, catno: null }],
      },
    ]);
    expect(about?.notes?.text).toBe("Played by Airto Moreira, see Abraxas");
  });

  it("has no notes when they read as nothing, and tolerates null columns", async () => {
    repo.getFacts.mockResolvedValue({
      albumId: 1,
      facts: {
        ...facts,
        master_id: null,
        master_year: null,
        reissue_format: null,
        notes_segments: null,
      },
    });
    const about = await getAlbumAbout("1", 6);
    expect(about?.notes).toBeNull();
    expect(about?.pressing).toMatchObject({
      master_id: null,
      is_reissue: false,
      reissue_format: [],
    });
  });
});

describe("writeReleaseFacts", () => {
  it("parses the release and writes it with its hash", async () => {
    repo.writeFacts.mockResolvedValue("written");
    const db = { query: vi.fn() };
    const result = await writeReleaseFacts(
      db,
      "1",
      6,
      { id: 1, title: "T", year: 1970 },
      { force: true },
    );
    expect(result.outcome).toBe("written");
    expect(result.facts.release_year).toBe(1970);
    expect(repo.writeFacts).toHaveBeenCalledWith(
      db,
      "1",
      6,
      result.facts,
      expect.stringMatching(/^[0-9a-f]{64}$/),
      {
        force: true,
      },
    );
  });
});

describe("fillMasterYears", () => {
  it("uses the real client and a real wait by default, and stops when told to", async () => {
    discogs.getMasterYear.mockResolvedValue({ found: true, year: 1970 });
    const counts = await fillMasterYears([1], { delayMs: 0 });
    expect(counts).toEqual({ fetched: 1, not_found: 0, failed: 0 });
    expect(repo.saveMaster).toHaveBeenCalledWith(1, 1970, "found");
    // Every album on the master takes its year (#1338).
    expect(repo.refreshOriginalYears).toHaveBeenCalledWith(expect.anything(), { masterIds: [1] });

    const sleep = vi.fn(async () => {});
    await expect(
      fillMasterYears([1, 2], {
        sleep,
        ensureActive: () => {
          throw new Error("lease lost");
        },
      }),
    ).rejects.toThrow("lease lost");
  });

  it("counts a failure that is not an Error", async () => {
    discogs.getMasterYear.mockRejectedValue("nope");
    const onOutcome = vi.fn();
    expect(await fillMasterYears([7], { onOutcome })).toEqual({
      fetched: 0,
      not_found: 0,
      failed: 1,
    });
    expect(onOutcome).toHaveBeenCalledWith(7, "failed", "master 7: nope");
  });
});
