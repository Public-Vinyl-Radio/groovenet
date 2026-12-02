import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import santana from "@/lib/discogs/__tests__/fixtures/artist_30724.json";
import { ArtistProfileRepository } from "../artistProfileRepository";
import { ArtistOpenDataRepository } from "../artistOpenDataRepository";
import { getArtistAbout } from "@/server/services/artistProfileService";
import { ArtistContextBackfillService } from "@/server/services/artistContextBackfillService";

/** Open-data storage against real Postgres (#1333): `just artist-open-data-test`. */
const enabled = process.env.RUN_ARTIST_OPEN_DATA_TESTS === "1";
const profiles = new ArtistProfileRepository();
const repo = new ArtistOpenDataRepository();
const summary = {
  lang: "en",
  title: "Santana (band)",
  description: "American rock band",
  extract: "Santana is an American rock band formed in San Francisco in 1966.",
  article_url: "https://en.wikipedia.org/wiki/Santana_(band)",
  revision_id: 1380533477,
  license: "CC BY-SA 4.0",
  license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
};
const ids = [
  {
    source: "wikidata" as const,
    external_id: "Q873384",
    url: "https://www.wikidata.org/wiki/Q873384",
    match_method: "discogs_link" as const,
    confidence: 1,
    confident: true,
  },
  {
    source: "musicbrainz" as const,
    external_id: "9a3bf45c-347d-4630-894d-7cf3e8e0b632",
    url: "https://musicbrainz.org/artist/9a3bf45c-347d-4630-894d-7cf3e8e0b632",
    match_method: "wikidata" as const,
    confidence: 1,
    confident: true,
  },
];
const commons = {
  url: "/uploads/album-covers/artist_commons.jpg",
  source_url: "https://upload.wikimedia.org/wikipedia/commons/4/49/Santana_%281971%29.png",
  file_page_url: "https://commons.wikimedia.org/wiki/File:Santana_(1971).png",
  author: "Columbia Records",
  license: "Public domain",
  license_url: null,
};

describe.skipIf(!enabled)("Artist open data (Postgres)", () => {
  let id = 0;
  let friend = 0;
  beforeAll(async () => {
    friend = (
      await dbQuery<{ id: number }>(
        "INSERT INTO friends (username) VALUES ('artist-open-data-1333') RETURNING id",
      )
    ).rows[0].id;
    id = (
      await dbQuery<{ id: number }>(
        "INSERT INTO artists (name, sort_name, slug, discogs_artist_id) VALUES ('Santana 1333', 'Santana 1333', 'santana-1333', '99013330') RETURNING id",
      )
    ).rows[0].id;
    const album = await dbQuery<{ id: number }>(
      "INSERT INTO albums (release_id, friend_id, title, artist) VALUES ('open-data-1333', $1, 'Abraxas', 'Santana 1333') RETURNING id",
      [friend],
    );
    await dbQuery(
      "INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source) VALUES ($1, $2, 'primary', 0, 'Santana 1333', 'discogs')",
      [album.rows[0].id, id],
    );
    await profiles.saveFetched(id, santana, "Discogs bio", "/uploads/album-covers/artist_d.jpg");
  });
  afterAll(async () => {
    await dbQuery("DELETE FROM albums WHERE release_id = 'open-data-1333'");
    await dbQuery("DELETE FROM artists WHERE id = $1", [id]);
    await dbQuery("DELETE FROM friends WHERE id = $1", [friend]);
    await dbQuery("UPDATE open_data_settings SET enabled = false");
    await dbPool.end();
  });

  it("is off by default and refuses a backfill while off", async () => {
    expect(await repo.isEnabled()).toBe(false);
    await expect(
      new ArtistContextBackfillService().start({ friend_id: friend }),
    ).rejects.toMatchObject({ status: 409 });
    expect(await repo.setEnabled(true)).toBe(true);
    expect(await repo.setEnabled(false)).toBe(false);
  });

  it("selects unmatched artists with their Discogs links, scoped by library", async () => {
    const [candidate] = (await repo.candidates(friend, 10)).filter((a) => a.id === id);
    expect(candidate.urls).toEqual(santana.urls);
    expect(await repo.isFresh(id)).toBe(false);
  });

  it("stores IDs, the summary and the Commons image, then skips the fresh artist", async () => {
    await repo.save(id, { status: "matched", ids, summary, image: commons });
    const about = await getArtistAbout(id, "99013330", friend);
    expect(about).toMatchObject({
      wikipedia: { revision_id: 1380533477, license: "CC BY-SA 4.0", hidden: false },
      external_ids: [
        { source: "wikidata", confident: true, confidence: 1 },
        { source: "musicbrainz", match_method: "wikidata" },
      ],
      bandcamp_url: "https://santanapurplep.bandcamp.com/",
      // Automatic order keeps the Discogs image first.
      image_source: "discogs",
    });
    expect(about?.images?.find((i) => i.source === "commons")).toMatchObject({
      author: "Columbia Records",
      file_page_url: commons.file_page_url,
    });
    expect(await repo.isFresh(id)).toBe(true);
    expect((await repo.candidates(friend, 10)).map((a) => a.id)).not.toContain(id);
    // Past the re-fetch interval it is a candidate again.
    expect((await repo.candidates(friend, 10, 0)).map((a) => a.id)).toContain(id);
    // A one-artist refresh selects it even while fresh.
    expect((await repo.candidates(undefined, undefined, undefined, id)).map((a) => a.id)).toEqual([
      id,
    ]);
  });

  it("refuses a confident name search", async () => {
    await expect(
      repo.save(id, {
        status: "unconfirmed",
        ids: [{ ...ids[1], match_method: "name_search", confident: true, confidence: 0.5 }],
        summary: null,
        image: null,
      }),
    ).rejects.toThrow(/name_search_unconfident/);
    // The failed transaction left the earlier match intact.
    expect((await repo.get(id)).external_ids).toHaveLength(2);
  });

  it("keeps manual choices, uploads and removals through a re-fetch", async () => {
    await repo.setImageChoice(id, "commons");
    expect(await repo.setWikipediaHidden(id, true)).toBe(true);
    await profiles.saveBio(id, "Owner's own words");
    await repo.save(id, {
      status: "matched",
      ids,
      summary: { ...summary, revision_id: 2 },
      image: commons,
    });
    let about = await getArtistAbout(id, "99013330", friend);
    expect(about).toMatchObject({
      image_choice: "commons",
      image_source: "commons",
      wikipedia: { hidden: true, revision_id: 2 },
      bio: "Owner's own words",
      bio_source: "manual",
    });
    // A hidden summary survives an article that disappears; the Commons image does not.
    await repo.save(id, { status: "no_match", ids: [], summary: null, image: null });
    about = await getArtistAbout(id, "99013330", friend);
    expect(about?.wikipedia?.hidden).toBe(true);
    expect(about?.images?.map((i) => i.source)).toEqual(["discogs"]);
    // The stored choice falls back while its image is gone, and stays stored.
    expect(about).toMatchObject({ image_choice: "commons", image_source: "discogs" });
    await profiles.saveImage(id, "/uploads/album-covers/artist_m.jpg");
    await profiles.saveFetched(id, santana, "Discogs bio", "/uploads/album-covers/artist_d2.jpg");
    about = await getArtistAbout(id, "99013330", friend);
    expect(about).toMatchObject({
      image_choice: "manual",
      image_url: "/uploads/album-covers/artist_m.jpg",
    });
    await repo.setImageChoice(id, "none");
    expect((await getArtistAbout(id, "99013330", friend))?.image_url).toBeNull();
    // An unhidden summary goes when its article does.
    await repo.setWikipediaHidden(id, false);
    await repo.save(id, { status: "no_match", ids: [], summary: null, image: null });
    expect((await getArtistAbout(id, "99013330", friend))?.wikipedia).toBeNull();
  });

  it("goes with the artist", async () => {
    const other = (
      await dbQuery<{ id: number }>(
        "INSERT INTO artists (name, sort_name, slug) VALUES ('Gone 1333', 'Gone 1333', 'gone-1333') RETURNING id",
      )
    ).rows[0].id;
    await repo.save(other, { status: "matched", ids, summary, image: commons });
    await dbQuery("DELETE FROM artists WHERE id = $1", [other]);
    const left = await dbQuery(
      `SELECT (SELECT count(*) FROM artist_external_ids WHERE artist_id = $1)
        + (SELECT count(*) FROM artist_wiki_summaries WHERE artist_id = $1)
        + (SELECT count(*) FROM artist_images WHERE artist_id = $1) AS n`,
      [other],
    );
    expect(Number(left.rows[0].n)).toBe(0);
  });
});
