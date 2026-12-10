import { Command } from "commander";
import chalk from "chalk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BandcampDiscographyRelease,
  BandcampDiscographyResponse,
  GroovenetClient,
} from "@groovenet/client";
import {
  addBandcampCommands,
  discogsMarker,
  formatBandcampDiscography,
  libraryMarker,
  runBandcampDiscography,
} from "./bandcamp.js";

chalk.level = 0;

const release = (over: Partial<BandcampDiscographyRelease> = {}): BandcampDiscographyRelease => ({
  title: "Soleil Levant",
  url: "https://o.bandcamp.com/album/soleil-levant",
  kind: "album",
  cover_url: null,
  year: 2021,
  artist: null,
  library: { status: null, release_id: null },
  discogs: null,
  bandcamp_only: null,
  ...over,
});

const response = (
  over: Partial<BandcampDiscographyResponse> = {},
): BandcampDiscographyResponse => ({
  state: "ok",
  message: null,
  artist: { slug: "orchestre", discogs_id: 42, name: "Orchestre Example" },
  bandcamp_url: "https://o.bandcamp.com/",
  releases: [
    release({
      library: { status: "owned", release_id: "1" },
      discogs: { kind: "master", id: 7, master_id: 7, title: "Soleil Levant", year: 2021 },
      bandcamp_only: false,
    }),
    release({
      title: "Wanted",
      library: { status: "wanted", release_id: "2" },
      bandcamp_only: true,
    }),
    release({ title: "Skipped", year: null, library: { status: "passed", release_id: "3" } }),
    release({ title: "Single", kind: "track", artist: "Guest" }),
  ],
  discogs_checked: true,
  checked_at: "2026-12-10T10:00:00.000Z",
  cached: true,
  stale: false,
  ...over,
});

const io = () => {
  const out = { lines: [] as string[], text: "" };
  return {
    out,
    io: { log: (l: string) => out.lines.push(l), write: (t: string) => (out.text += t) },
  };
};

describe("formatting (#1430)", () => {
  it("marks the library and Discogs status", () => {
    const r = response().releases;
    expect(r.map(libraryMarker)).toEqual(["[owned]", "[wanted]", "[passed]", null]);
    expect(r.map(discogsMarker)).toEqual(["master 7", "Bandcamp only", null, null]);
  });

  it("lists releases with their addresses and the cache line", () => {
    const lines = formatBandcampDiscography(response());
    expect(lines[0]).toBe("Orchestre Example on Bandcamp");
    expect(lines[1]).toBe("https://o.bandcamp.com/");
    expect(lines[2]).toBe("  2021  Soleil Levant  [owned]  master 7");
    expect(lines[3]).toBe("      https://o.bandcamp.com/album/soleil-levant");
    expect(lines).toContain("  ----  Skipped  [passed]");
    expect(lines).toContain("  2021  Guest – Single  track");
    expect(lines.at(-1)).toBe("from cache, read 2026-12-10");
  });

  it("says when there is no Discogs discography to match, and when nothing was read yet", () => {
    const lines = formatBandcampDiscography(
      response({
        discogs_checked: false,
        cached: false,
        checked_at: null,
        message: "stale",
        releases: [],
      }),
    );
    expect(lines).toContain("stale");
    expect(lines).toContain("  No releases listed.");
    expect(lines.at(-1)).toMatch(/^read never · no cached Discogs discography/);
  });

  it("shows the message, and only that, when the state is not ok", () => {
    expect(
      formatBandcampDiscography(
        response({ state: "no_link", message: "No Bandcamp link", bandcamp_url: null }),
      ),
    ).toEqual(["Orchestre Example on Bandcamp", "No Bandcamp link"]);
    const bare = formatBandcampDiscography(
      response({
        state: "disabled",
        message: null,
        artist: { slug: null, discogs_id: 9, name: null },
      }),
    );
    expect(bare[0]).toBe("Discogs artist 9 on Bandcamp");
    expect(bare.at(-1)).toBe("Not available (disabled)");
    expect(
      formatBandcampDiscography(
        response({ artist: { slug: "slug", discogs_id: null, name: null } }),
      )[0],
    ).toBe("slug on Bandcamp");
  });
});

describe("running (#1430)", () => {
  it("prints the list, or JSON, passing only the flags given", async () => {
    const client = { getArtistBandcamp: vi.fn().mockResolvedValue(response()) };
    const a = io();
    await runBandcampDiscography(client, " orchestre ", {}, a.io);
    expect(client.getArtistBandcamp).toHaveBeenCalledWith("orchestre", {});
    expect(a.out.lines[0]).toBe("Orchestre Example on Bandcamp");
    const b = io();
    await runBandcampDiscography(
      client,
      "42",
      { json: true, refresh: true, topic: "Afrobeat" },
      b.io,
    );
    expect(client.getArtistBandcamp).toHaveBeenLastCalledWith("42", {
      refresh: true,
      topic: "Afrobeat",
    });
    expect(JSON.parse(b.out.text)).toEqual(response());
  });
});

describe("the bandcamp command", () => {
  let client: { getArtistBandcamp: ReturnType<typeof vi.fn> };
  const run = async (...args: string[]) => {
    const program = new Command().exitOverride();
    addBandcampCommands(program, () => client as unknown as GroovenetClient);
    await program.parseAsync(["node", "groovenet", "bandcamp", ...args]);
  };

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    process.exitCode = undefined;
    client = { getArtistBandcamp: vi.fn().mockResolvedValue(response()) };
  });

  it("reads a discography with its flags", async () => {
    await run("discography", "orchestre", "--refresh", "--topic", "Afrobeat");
    expect(client.getArtistBandcamp).toHaveBeenCalledWith("orchestre", {
      refresh: true,
      topic: "Afrobeat",
    });
    expect(process.exitCode).toBeUndefined();
  });

  it("reports a failure and sets the exit code", async () => {
    client.getArtistBandcamp.mockRejectedValue(new Error("Owner profile required"));
    await run("discography", "orchestre");
    expect(process.exitCode).toBe(1);
    client.getArtistBandcamp.mockRejectedValue("odd");
    await run("discography", "orchestre");
    expect(process.exitCode).toBe(1);
  });
});
