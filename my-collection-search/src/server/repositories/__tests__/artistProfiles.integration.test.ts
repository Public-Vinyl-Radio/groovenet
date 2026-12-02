import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbPool, dbQuery } from "@/lib/serverDb";
import { ArtistProfileRepository } from "../artistProfileRepository";
import { getArtistAbout } from "@/server/services/artistProfileService";
import partial from "@/lib/discogs/__tests__/fixtures/artist_partial.json";
const enabled = process.env.RUN_ARTIST_PROFILE_TESTS === "1";
const repo = new ArtistProfileRepository();
describe.skipIf(!enabled)("Artist profiles (Postgres)", () => {
  let id = 0;
  let placeholder = 0;
  let friend = 0;
  beforeAll(async () => {
    const f = await dbQuery<{ id: number }>(
      "INSERT INTO friends (username) VALUES ('artist-profile-1066') RETURNING id",
    );
    friend = f.rows[0].id;
    for (const name of ["Profile test", "Various"]) {
      const { rows } = await dbQuery<{ id: number }>(
        "INSERT INTO artists (name, sort_name, slug, discogs_artist_id) VALUES ($1, $1, $2, $3) RETURNING id",
        [
          name,
          name === "Various" ? "various-profile-1066" : "profile-1066",
          name === "Various" ? "99001067" : "99001066",
        ],
      );
      if (name === "Various") placeholder = rows[0].id;
      else id = rows[0].id;
    }
    const album = await dbQuery<{ id: number }>(
      "INSERT INTO albums (release_id, friend_id, title, artist) VALUES ('profile-1066', $1, 'Profile', 'Profile test') RETURNING id",
      [friend],
    );
    await dbQuery(
      "INSERT INTO album_artists (album_id, artist_id, role, position, credited_as, source) VALUES ($1, $2, 'primary', 0, 'Profile test', 'discogs')",
      [album.rows[0].id, id],
    );
  });
  afterAll(async () => {
    await dbQuery("DELETE FROM albums WHERE release_id = 'profile-1066'");
    await dbQuery("DELETE FROM artists WHERE id = ANY($1)", [[id, placeholder]]);
    await dbQuery("DELETE FROM friends WHERE id = $1", [friend]);
    await dbPool.end();
  });
  it("scopes candidates, excludes placeholders, stores raw payload, reads and skips fetched", async () => {
    expect((await repo.candidates(friend, 10)).map((a) => a.id)).toContain(id);
    expect((await repo.candidates()).map((a) => a.id)).not.toContain(placeholder);
    expect(await getArtistAbout(id, "99001066", friend)).toBeNull();
    await repo.saveFetched(id, partial, "Group", "/uploads/album-covers/artist.jpg");
    expect((await repo.get(id))?.discogs_payload).toEqual(partial);
    expect(await getArtistAbout(id, "99001066", friend)).toMatchObject({
      bio_source: "discogs",
      image_source: "discogs",
      image_url: "/uploads/album-covers/artist.jpg",
    });
    expect((await repo.candidates(friend)).map((a) => a.id)).not.toContain(id);
  });
  it("preserves a manual bio (including intentional clearing) and image through later fetches", async () => {
    await repo.saveBio(id, "Edited by owner");
    await repo.saveFetched(id, partial, "Fetched again", "/discogs");
    expect(await repo.get(id)).toMatchObject({ bio: "Edited by owner", bio_source: "manual" });
    expect((await getArtistAbout(id, "99001066", friend))?.image_url).toBe("/discogs");
    await repo.saveImage(id, "/manual");
    await repo.saveBio(id, "");
    await repo.saveFetched(id, partial, "Fetched again", "/discogs");
    expect(await getArtistAbout(id, "99001066", friend)).toMatchObject({
      bio: null,
      bio_source: "manual",
      image_url: "/manual",
      image_source: "manual",
      image_choice: "manual",
    });
    // The Discogs image keeps its own slot beside the upload (#1333).
    expect(
      (await getArtistAbout(id, "99001066", friend))?.images?.map((i) => [i.source, i.url]),
    ).toEqual([
      ["manual", "/manual"],
      ["discogs", "/discogs"],
    ]);
  });
});
