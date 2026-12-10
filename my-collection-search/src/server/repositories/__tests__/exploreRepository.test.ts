import { beforeEach, describe, expect, it, vi } from "vitest";

const dbQuery = vi.hoisted(() => vi.fn());
vi.mock("@/lib/serverDb", () => ({ dbQuery, dbPool: {} }));

import { exploreRepository, splitLabels, toTasteAlbum } from "../exploreRepository";

beforeEach(() => dbQuery.mockReset().mockResolvedValue({ rows: [] }));

const raw = {
  release_id: "1",
  ownership: "owned" as const,
  in_genre: true,
  album_rating: "5" as unknown as number,
  track_rating: 4.5,
  plays: "3" as unknown as number,
  promoted: false,
  master_id: "101",
  artists: [{ id: "10", name: "Ebo Taylor" }],
  label: "Essiebons, Agoro",
  year: 1976,
  country: " Ghana ",
  styles: ["Afrobeat"],
  credits: [
    { id: "50", name: "Tony Allen", role: "Drums", role_class: "instrument" },
    { id: "51", name: "M", role: "Mastered By", role_class: "production" },
  ],
};

describe("explore repository (#1438)", () => {
  it("splits labels on ', ' and drops Not On Label", () => {
    expect(splitLabels("Nigerphone, EMI")).toEqual(["Nigerphone", "EMI"]);
    expect(splitLabels("Not On Label (Ebo Taylor Self-released)")).toEqual([]);
    expect(splitLabels(null)).toEqual([]);
  });

  it("turns a row into numbers, keeps linking credits only", () => {
    expect(toTasteAlbum(raw)).toEqual({
      release_id: "1",
      ownership: "owned",
      in_genre: true,
      album_rating: 5,
      track_rating: 4.5,
      plays: 3,
      promoted: false,
      master_id: 101,
      artists: [{ id: 10, name: "Ebo Taylor" }],
      labels: ["Essiebons", "Agoro"],
      year: 1976,
      country: "Ghana",
      styles: ["Afrobeat"],
      credits: [{ id: 50, name: "Tony Allen", role: "Drums" }],
    });
    expect(
      toTasteAlbum({
        ...raw,
        album_rating: null,
        track_rating: null,
        master_id: null,
        country: null,
        styles: null,
      }),
    ).toMatchObject({
      album_rating: null,
      track_rating: null,
      master_id: null,
      country: null,
      styles: [],
    });
    expect(toTasteAlbum({ ...raw, country: "  " }).country).toBeNull();
  });

  it("reads taste for one library and profile, binding the genre filter", async () => {
    dbQuery.mockResolvedValueOnce({ rows: [raw] });
    const albums = await exploreRepository.tasteAlbums(6, { ids: ["g"], keys: ["afrobeat"] }, "p");
    expect(albums).toHaveLength(1);
    const [sql, params] = dbQuery.mock.calls[0];
    expect(sql).toContain("FROM albums a");
    expect(params.slice(0, 2)).toEqual([6, "p"]);
    expect(params.length).toBeGreaterThan(2);
  });

  it("gets, saves and counts passes", async () => {
    expect(await exploreRepository.getResult("p", "Afrobeat")).toBeNull();
    dbQuery.mockResolvedValueOnce({ rows: [{ topic: "Afrobeat" }] });
    expect(await exploreRepository.getResult("p", "Afrobeat")).toEqual({ topic: "Afrobeat" });
    await exploreRepository.saveResult({
      profile_id: "p",
      topic: "Afrobeat",
      genre_id: null,
      styles: [],
      candidates: [],
      taste: {},
      build: {},
    });
    expect(dbQuery.mock.calls.at(-1)?.[1]).toEqual([
      "p",
      "Afrobeat",
      null,
      [],
      "[]",
      "{}",
      "{}",
      null,
    ]);
    dbQuery.mockResolvedValueOnce({ rows: [{ key: "artist:10", n: "2" }] });
    expect(Object.fromEntries(await exploreRepository.linkPasses("p", "Afrobeat"))).toEqual({
      "artist:10": 2,
    });
  });
});
