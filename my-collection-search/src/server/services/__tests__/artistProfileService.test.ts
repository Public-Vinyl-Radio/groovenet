import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  findBySlug: vi.fn(),
  get: vi.fn(),
  linkedArtists: vi.fn(),
  saveImage: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
  sharp: vi.fn(),
  buffer: vi.fn(),
}));
vi.mock("@/server/repositories/artistRepository", () => ({ artistRepository: mocks }));
vi.mock("@/server/repositories/artistProfileRepository", () => ({
  artistProfileRepository: mocks,
}));
const open = vi.hoisted(() => ({
  get: vi.fn(),
  setImageChoice: vi.fn(),
  setWikipediaHidden: vi.fn(),
}));
vi.mock("@/server/repositories/artistOpenDataRepository", () => ({
  artistOpenDataRepository: open,
}));
vi.mock("@/server/repositories/albumFactsRepository", () => ({ albumFactsRepository: mocks }));
vi.mock("fs/promises", () => ({ default: mocks }));
vi.mock("sharp", () => ({ default: mocks.sharp }));
import {
  requireProfileArtist,
  getArtistAbout,
  storeArtistImage,
  uploadArtistImage,
  resolveArtistImage,
  chooseArtistImage,
  setArtistWikipediaHidden,
} from "../artistProfileService";
const img = (source: "discogs" | "commons" | "manual") => ({
  source,
  url: `/${source}.jpg`,
  author: source === "commons" ? "A. Photographer" : null,
  license: source === "commons" ? "CC BY-SA 4.0" : null,
  license_url: null,
  file_page_url: null,
});
const emptyOpen = {
  images: [img("manual")],
  image_choice: null,
  wikipedia: null,
  external_ids: [],
};
const row = {
  bio: "owner",
  bio_source: "manual",
  discogs_payload: null,
  fetched_at: new Date("2026-11-28"),
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue(row);
  open.get.mockResolvedValue(emptyOpen);
  mocks.findBySlug.mockResolvedValue({ id: 4, name: "Artist", discogs_artist_id: "7" });
  mocks.linkedArtists.mockResolvedValue([]);
  const chain = {
    rotate: vi.fn().mockReturnThis(),
    resize: vi.fn().mockReturnThis(),
    flatten: vi.fn().mockReturnThis(),
    jpeg: vi.fn().mockReturnThis(),
    toBuffer: mocks.buffer,
  };
  mocks.sharp.mockReturnValue(chain);
  mocks.buffer.mockResolvedValue(Buffer.from("jpeg"));
});
describe("artist profiles", () => {
  it("rejects unknown and placeholder artists by flag or name", async () => {
    expect(await requireProfileArtist(" Artist ")).toMatchObject({ id: 4 });
    expect(mocks.findBySlug).toHaveBeenCalledWith("artist");
    mocks.findBySlug.mockResolvedValueOnce(null);
    await expect(requireProfileArtist("missing")).rejects.toMatchObject({ status: 404 });
    mocks.findBySlug.mockResolvedValueOnce({ name: "Various" });
    await expect(requireProfileArtist("various")).rejects.toMatchObject({ status: 400 });
  });
  it("reads manual content as literal text including clearing, with missing id/date", async () => {
    expect(await getArtistAbout(4, "7", 6)).toMatchObject({
      bio: "owner",
      bio_segments: [{ text: "owner", href: null }],
      fetched_at: "2026-11-28T00:00:00.000Z",
    });
    mocks.get.mockResolvedValueOnce({ ...row, bio: "", fetched_at: null });
    expect(await getArtistAbout(4, null)).toMatchObject({
      bio: null,
      bio_segments: [],
      discogs_url: null,
      fetched_at: null,
    });
    mocks.get.mockResolvedValueOnce(null);
    expect(await getArtistAbout(4, null)).toBeNull();
  });
  it("renders shared markup with library artist links and Discogs label links", async () => {
    mocks.get.mockResolvedValue({
      ...row,
      bio_source: "discogs",
      discogs_payload: { profile: "[a7] on [l8]" },
    });
    mocks.linkedArtists.mockResolvedValue([
      { discogs_artist_id: "7", slug: "linked", name: "Linked" },
    ]);
    expect(await getArtistAbout(4, "7", 6)).toMatchObject({
      bio: "Linked on label 8",
      bio_segments: expect.arrayContaining([
        { kind: "artist", text: "Linked", href: "/artists/linked", internal: true },
      ]),
    });
    expect((await getArtistAbout(4, "7"))?.bio).toBe("artist 7 on label 8");
    mocks.get.mockResolvedValue({ ...row, bio_source: "discogs", discogs_payload: null });
    expect((await getArtistAbout(4, "7"))?.bio).toBeNull();
  });
  it("re-encodes with a 1200px bound and stores on the backed-up covers volume", async () => {
    const url = await storeArtistImage(Buffer.from("png"));
    expect(url).toMatch(/^\/uploads\/album-covers\/artist_[a-f0-9]{64}\.jpg$/);
    expect(mocks.writeFile).toHaveBeenCalledWith(
      expect.stringContaining("album-covers/artist_"),
      Buffer.from("jpeg"),
    );
    await expect(storeArtistImage(Buffer.alloc(5 * 1024 * 1024 + 1))).rejects.toMatchObject({
      status: 400,
    });
    mocks.buffer.mockRejectedValueOnce(new Error("bad image"));
    await expect(storeArtistImage(Buffer.from("bad"))).rejects.toMatchObject({ status: 400 });
  });
  it("validates upload type and size, writes and marks manual", async () => {
    await expect(
      uploadArtistImage("a", new File(["bad"], "bad.svg", { type: "image/svg+xml" })),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      uploadArtistImage(
        "a",
        new File([Buffer.alloc(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(
      await uploadArtistImage("a", new File(["png"], "a.png", { type: "image/png" })),
    ).toMatchObject({ image_source: "manual" });
    expect(mocks.saveImage).toHaveBeenCalledWith(4, expect.stringContaining("artist_"));
  });
  it("resolves the picked image, falling back manual, Discogs, Commons; none hides it", () => {
    const all = [img("commons"), img("discogs"), img("manual")];
    expect(resolveArtistImage(all, null)?.source).toBe("manual");
    expect(resolveArtistImage(all, "commons")?.source).toBe("commons");
    expect(resolveArtistImage([img("commons"), img("discogs")], "manual")?.source).toBe("discogs");
    expect(resolveArtistImage([img("commons")], null)?.source).toBe("commons");
    expect(resolveArtistImage(all, "none")).toBeNull();
    expect(resolveArtistImage([], null)).toBeNull();
  });
  it("returns open-data context with attribution and the Bandcamp link only", async () => {
    mocks.get.mockResolvedValueOnce({
      ...row,
      discogs_payload: {
        urls: ["https://artist.bandcamp.com/", "https://en.wikipedia.org/wiki/X"],
      },
    });
    const wikipedia = {
      lang: "en",
      title: "X",
      description: null,
      extract: "X is a band.",
      article_url: "https://en.wikipedia.org/wiki/X",
      revision_id: 12,
      license: "CC BY-SA 4.0",
      license_url: "https://creativecommons.org/licenses/by-sa/4.0/",
      hidden: false,
      fetched_at: new Date("2026-12-01"),
    };
    open.get.mockResolvedValueOnce({
      images: [img("discogs"), img("commons")],
      image_choice: "commons",
      wikipedia,
      external_ids: [],
    });
    expect(await getArtistAbout(4, "7")).toMatchObject({
      image_url: "/commons.jpg",
      image_source: "commons",
      image: { author: "A. Photographer", license: "CC BY-SA 4.0" },
      image_choice: "commons",
      wikipedia: { revision_id: 12, fetched_at: "2026-12-01T00:00:00.000Z" },
      bandcamp_url: "https://artist.bandcamp.com/",
    });
    expect((await getArtistAbout(4, "7"))?.bandcamp_url).toBeNull();
    open.get.mockResolvedValueOnce({
      images: [],
      image_choice: null,
      wikipedia: { ...wikipedia, fetched_at: null },
      external_ids: [],
    });
    expect(await getArtistAbout(4, "7")).toMatchObject({
      image: null,
      image_url: null,
      image_source: null,
      wikipedia: { fetched_at: null },
    });
  });
  it("stores an image choice only for an image that exists", async () => {
    open.get.mockResolvedValue({ ...emptyOpen, images: [img("commons")] });
    await expect(chooseArtistImage("a", "discogs")).rejects.toMatchObject({ status: 400 });
    expect(open.setImageChoice).not.toHaveBeenCalled();
    await chooseArtistImage("a", "commons");
    expect(open.setImageChoice).toHaveBeenLastCalledWith(4, "commons");
    await chooseArtistImage("a", "none");
    await chooseArtistImage("a", null);
    expect(open.setImageChoice).toHaveBeenLastCalledWith(4, null);
  });
  it("hides the Wikipedia summary, 404 when there is none", async () => {
    open.setWikipediaHidden.mockResolvedValueOnce(true);
    expect(await setArtistWikipediaHidden("a", true)).toMatchObject({ bio: "owner" });
    expect(open.setWikipediaHidden).toHaveBeenCalledWith(4, true);
    open.setWikipediaHidden.mockResolvedValueOnce(false);
    await expect(setArtistWikipediaHidden("a", false)).rejects.toMatchObject({ status: 404 });
  });
});
