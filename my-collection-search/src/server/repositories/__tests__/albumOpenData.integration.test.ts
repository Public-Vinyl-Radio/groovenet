import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { AlbumOpenDataRepository } from "../albumOpenDataRepository";
import { getAlbumContext, setAlbumWikipediaHidden } from "@/server/services/albumOpenDataService";
import { AlbumContextBackfillService } from "@/server/services/albumContextBackfillService";
import type { OpenDataHttp } from "@/server/services/openDataHttp";

/**
 * Album open-data storage against real Postgres (#1371), in
 * `just artist-open-data-test` and CI's `test:album-facts` step.
 */
const enabled = process.env.RUN_ARTIST_OPEN_DATA_TESTS === "1";
const repo = new AlbumOpenDataRepository();
const MASTER = 99013710;
const RELEASE = 99013711;
const ARTIST_QID = "Q99013710";
const summary = {
  lang: "en",
  title: "Abraxas (album)",
  description: "1970 studio album by Santana",
  extract: "Abraxas is the second studio album by Santana.",
  article_url: "https://en.wikipedia.org/wiki/Abraxas_(album)",
  revision_id: 1382784499,
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
};
const confident = {
  source: "wikidata" as const,
  external_id: "Q284798",
  url: "https://www.wikidata.org/wiki/Q284798",
  match_method: "discogs_master" as const,
  confidence: 1,
  confident: true,
};
const hint = { ...confident, match_method: "title" as const, confidence: 0.4, confident: false };

describe.skipIf(!enabled)("Album open data (Postgres)", () => {
  const friends: number[] = [];
  const artists: number[] = [];
  beforeAll(async () => {
    for (const name of ["album-open-data-1371-a", "album-open-data-1371-b"]) {
      friends.push(
        (
          await dbQuery<{ id: number }>("INSERT INTO friends (username) VALUES ($1) RETURNING id", [
            name,
          ])
        ).rows[0].id,
      );
    }
    for (const [name, slug] of [
      ["Santana 1371", "santana-1371"],
      ["Nobody 1371", "nobody-1371"],
    ]) {
      artists.push(
        (
          await dbQuery<{ id: number }>(
            "INSERT INTO artists (name, sort_name, slug) VALUES ($1, $1, $2) RETURNING id",
            [name, slug],
          )
        ).rows[0].id,
      );
    }
    const [santana, nobody] = artists;
    await dbQuery(
      `INSERT INTO artist_external_ids (artist_id, source, external_id, url, match_method, confidence, confident)
      VALUES ($1, 'wikidata', $2, null, 'discogs_link', 1, true)`,
      [santana, ARTIST_QID],
    );
    await dbQuery(`INSERT INTO artist_profiles (artist_id, discogs_payload) VALUES ($1, $2)`, [
      santana,
      JSON.stringify({ urls: ["https://santana-1371.bandcamp.com"] }),
    ]);
    // Abraxas in both libraries (one master); a master-less release; an album never
    // parsed; an album whose artist has no confident Wikidata item.
    const albums: [string, number, string, number, number | null, boolean][] = [
      ["1371001", friends[0], "Abraxas", santana, MASTER, true],
      ["1371002", friends[1], "Abraxas (Remastered)", santana, MASTER, true],
      [String(RELEASE), friends[0], "Santana", santana, null, true],
      ["1371004", friends[0], "Unparsed", santana, null, false],
      ["1371005", friends[0], "Someone Else", nobody, 99013799, true],
    ];
    for (const [release, friend, title, artist, master, parsed] of albums) {
      const id = (
        await dbQuery<{ id: number }>(
          "INSERT INTO albums (release_id, friend_id, title, artist) VALUES ($1, $2, $3, 'x') RETURNING id",
          [release, friend, title],
        )
      ).rows[0].id;
      await dbQuery(
        "INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source) VALUES ($1, $2, 'primary', 0, 'x', 'discogs')",
        [id, artist],
      );
      if (parsed)
        await dbQuery(
          "INSERT INTO album_release_facts (album_id, master_id, source_hash) VALUES ($1, $2, 'h')",
          [id, master],
        );
    }
  });
  afterAll(async () => {
    await dbQuery(
      "DELETE FROM album_open_data WHERE discogs_master_id IN ($1, 99013799) OR discogs_release_id = $2",
      [MASTER, RELEASE],
    );
    await dbQuery("DELETE FROM albums WHERE friend_id = ANY($1)", [friends]);
    await dbQuery("DELETE FROM artists WHERE id = ANY($1)", [artists]);
    await dbQuery("DELETE FROM friends WHERE id = ANY($1)", [friends]);
    await dbPool.end();
  });

  it("selects each album work once across libraries, and only with a confident artist", async () => {
    const all = await repo.candidates({ friendId: friends[0] });
    expect(all).toEqual([
      {
        key: { kind: "master", id: MASTER },
        title: "Abraxas",
        master_id: MASTER,
        artist_wikidata: [ARTIST_QID],
      },
      {
        key: { kind: "release", id: RELEASE },
        title: "Santana",
        master_id: null,
        artist_wikidata: [ARTIST_QID],
      },
    ]);
    expect(await repo.candidates({ friendId: friends[1] })).toEqual([
      expect.objectContaining({
        key: { kind: "master", id: MASTER },
        title: "Abraxas (Remastered)",
      }),
    ]);
    expect(await repo.countWithoutArtist({ friendId: friends[0] })).toBe(1);
    expect(await repo.candidates({ friendId: friends[0], limit: 1 })).toHaveLength(1);
  });

  it("stores a match by master that every library's copy reads", async () => {
    await repo.save(
      { kind: "master", id: MASTER },
      { status: "matched", ids: [confident], summary },
    );
    const a = await getAlbumContext("1371001", friends[0]);
    const b = await getAlbumContext("1371002", friends[1]);
    expect(a.wikipedia).toMatchObject({
      title: "Abraxas (album)",
      revision_id: 1382784499,
      hidden: false,
    });
    expect(b.wikipedia).toEqual(a.wikipedia);
    expect(a.external_ids).toEqual([confident]);
    expect(a.bandcamp).toEqual([
      { name: "Santana 1371", slug: "santana-1371", url: "https://santana-1371.bandcamp.com/" },
    ]);
    expect(await repo.isFresh({ kind: "master", id: MASTER })).toBe(true);
    expect(await repo.candidates({ friendId: friends[1] })).toEqual([]);
    // Forced for one album, and stale past the interval.
    expect(await repo.candidates({ friendId: friends[1], releaseId: "1371002" })).toHaveLength(1);
    expect(await repo.candidates({ friendId: friends[1], refetchDays: 0 })).toHaveLength(1);
  });

  it("keeps a hint without a summary, and hidden wins over every re-fetch", async () => {
    const key = { kind: "master" as const, id: MASTER };
    await setAlbumWikipediaHidden("1371002", friends[1], true);
    expect((await getAlbumContext("1371001", friends[0])).wikipedia?.hidden).toBe(true);
    await repo.save(key, {
      status: "matched",
      ids: [confident],
      summary: { ...summary, revision_id: 2 },
    });
    expect((await getAlbumContext("1371001", friends[0])).wikipedia).toMatchObject({
      hidden: true,
      revision_id: 2,
    });
    await repo.save(key, { status: "unconfirmed", ids: [hint], summary: null });
    const after = await getAlbumContext("1371001", friends[0]);
    expect(after.status).toBe("unconfirmed");
    expect(after.external_ids).toEqual([hint]);
    expect(after.wikipedia).toMatchObject({ hidden: true });
    await setAlbumWikipediaHidden("1371001", friends[0], false);
    await repo.save(key, { status: "no_match", ids: [], summary: null });
    const gone = await getAlbumContext("1371001", friends[0]);
    expect(gone.wikipedia).toBeNull();
    await expect(setAlbumWikipediaHidden("1371001", friends[0], true)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("keys a master-less album by its release and leaves unparsed albums alone", async () => {
    await repo.save(
      { kind: "release", id: RELEASE },
      { status: "no_match", ids: [], summary: null },
    );
    expect(await getAlbumContext(String(RELEASE), friends[0])).toMatchObject({
      key: { kind: "release", id: RELEASE },
      status: "no_match",
    });
    expect(await getAlbumContext("1371004", friends[0])).toMatchObject({ key: null, status: null });
    await expect(getAlbumContext("nope", friends[0])).rejects.toMatchObject({ status: 404 });
  });

  it("refuses a row with both keys or neither", async () => {
    await expect(
      dbQuery(
        "INSERT INTO album_open_data (discogs_master_id, discogs_release_id, status) VALUES (1, 1, 'matched')",
      ),
    ).rejects.toThrow(/album_open_data_one_key/);
    await expect(
      dbQuery("INSERT INTO album_open_data (status) VALUES ('matched')"),
    ).rejects.toThrow(/album_open_data_one_key/);
  });

  it("backfill skips a work matched since selection and stores the rest", async () => {
    const match = vi.fn(async () => ({
      status: "matched" as const,
      ids: [confident],
      summary,
      reason: "",
    }));
    const redis = {
      set: vi.fn(async () => "OK"),
      get: vi.fn(async () => "run"),
      eval: vi.fn(async () => 1),
    };
    const service = new AlbumContextBackfillService({
      repo,
      isEnabled: async () => true,
      match,
      http: () => ({ requests: 0 }) as unknown as OpenDataHttp,
    });
    Object.assign(service, { redis });
    const [abraxas] = await repo.candidates({ friendId: friends[0], refetchDays: 0 });
    // Fresh again from the earlier tests' saves: skipped unless forced.
    await service.execute(
      {
        run_id: "run",
        total: 1,
        processed: 0,
        matched: 0,
        unconfirmed: 0,
        no_match: 0,
        with_summary: 0,
        skipped_no_artist: 0,
        failed: 0,
        requests: 0,
        errors: [],
        complete: false,
      },
      [abraxas],
    );
    expect(match).not.toHaveBeenCalled();
    await service.execute(
      {
        run_id: "run",
        total: 1,
        processed: 0,
        matched: 0,
        unconfirmed: 0,
        no_match: 0,
        with_summary: 0,
        skipped_no_artist: 0,
        failed: 0,
        requests: 0,
        errors: [],
        complete: false,
      },
      [abraxas],
      true,
    );
    expect(match).toHaveBeenCalledTimes(1);
    expect((await getAlbumContext("1371002", friends[1])).wikipedia?.title).toBe("Abraxas (album)");
  });
});
