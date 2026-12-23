import { afterEach, describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import type { AlbumOfTheDayResponse } from "@groovenet/client";
import {
  addAlbumsOfTheDayCommand,
  formatAlbumsOfTheDay,
  runAlbumsOfTheDay,
} from "./albumsOfTheDay.js";

const pick = {
  slot: 1,
  engine: "rediscovery",
  engine_label: "Rediscovery",
  album_id: 1,
  release_id: "123",
  friend_id: 6,
  title: "Hex",
  artist: "Bark Psychosis",
  sides: ["C", "D"],
  side_level: true,
  reason: "You played A–B on Tuesday; C–D are waiting",
  hit_at: "2026-12-21T20:00:00.000Z",
};
const response: AlbumOfTheDayResponse = {
  time_zone: "UTC",
  days: [
    {
      date: "2026-12-22",
      window_start: "2026-12-22T03:00:00.000Z",
      window_end: "2026-12-23T03:00:00.000Z",
      notified_at: null,
      evaluated_at: null,
      vinyl_spins: null,
      fingerprinted_spins: null,
      vinyl_day: null,
      hits: 0,
      picks: [
        {
          ...pick,
          slot: 1,
          engine_label: "Random",
          sides: [],
          hit_at: null,
          reason: "A random pull",
        },
      ],
    },
    {
      date: "2026-12-21",
      window_start: "2026-12-21T03:00:00.000Z",
      window_end: "2026-12-22T03:00:00.000Z",
      notified_at: "2026-12-21T07:00:00.000Z",
      evaluated_at: "2026-12-22T03:05:00.000Z",
      vinyl_spins: 1,
      fingerprinted_spins: 1,
      vinyl_day: true,
      hits: 1,
      picks: [pick, { ...pick, slot: 2, sides: ["B"], hit_at: null }],
    },
  ],
};

const setup = (result: AlbumOfTheDayResponse = response) => ({
  client: { getAlbumsOfTheDay: vi.fn().mockResolvedValue(result) },
  io: { log: vi.fn(), write: vi.fn() },
});

afterEach(() => {
  process.exitCode = undefined;
});

describe("formatAlbumsOfTheDay (#1627)", () => {
  it("lists each day's outcome and picks, headline first", () => {
    expect(formatAlbumsOfTheDay(response)).toEqual([
      "2026-12-22  not evaluated yet · not pushed",
      "    1. [Random] Bark Psychosis – Hex",
      "       A random pull",
      "2026-12-21  1/2 played · 1 vinyl spin",
      "  ✓ 1. [Rediscovery] Bark Psychosis – Hex (sides C, D)",
      "       You played A–B on Tuesday; C–D are waiting",
      "    2. [Rediscovery] Bark Psychosis – Hex (side B)",
      "       You played A–B on Tuesday; C–D are waiting",
    ]);
  });

  it("pluralises spins and says how to start", () => {
    const day = { ...response.days[1], vinyl_spins: 3 };
    expect(formatAlbumsOfTheDay({ time_zone: "UTC", days: [day] })[0]).toBe(
      "2026-12-21  1/2 played · 3 vinyl spins",
    );
    expect(formatAlbumsOfTheDay({ time_zone: "UTC", days: [] })[0]).toContain(
      "groovenet notify prefs album_of_the_day on",
    );
  });
});

describe("runAlbumsOfTheDay", () => {
  it("passes the date and day count, or nothing", async () => {
    const { client, io } = setup();
    expect(await runAlbumsOfTheDay(client, { date: "2026-12-21", days: "3" }, io)).toBe(0);
    expect(await runAlbumsOfTheDay(client, {}, io)).toBe(0);
    expect(client.getAlbumsOfTheDay.mock.calls).toEqual([[{ date: "2026-12-21", days: 3 }], [{}]]);
    expect(io.log).toHaveBeenCalled();
  });

  it("prints JSON", async () => {
    const { client, io } = setup();
    await runAlbumsOfTheDay(client, { json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual(response);
  });

  it("refuses a bad date or day count before asking", async () => {
    const { client, io } = setup();
    await expect(runAlbumsOfTheDay(client, { date: "yesterday" }, io)).rejects.toThrow(
      "YYYY-MM-DD",
    );
    await expect(runAlbumsOfTheDay(client, { days: "0" }, io)).rejects.toThrow("--days");
    expect(client.getAlbumsOfTheDay).not.toHaveBeenCalled();
  });
});

describe("addAlbumsOfTheDayCommand", () => {
  const run = async (args: string[], client: object) => {
    const program = new Command().exitOverride();
    const albums = program.command("albums");
    addAlbumsOfTheDayCommand(albums, () => client as never);
    await program.parseAsync(["node", "groovenet", "albums", "of-the-day", ...args]);
  };

  it("wires the options through", async () => {
    const { client } = setup();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await run(["--date", "2026-12-21", "--days", "2"], client);
    expect(client.getAlbumsOfTheDay).toHaveBeenCalledWith({ date: "2026-12-21", days: 2 });
    expect(process.exitCode).toBe(0);
    log.mockRestore();
  });

  it("prints an error and fails", async () => {
    const client = { getAlbumsOfTheDay: vi.fn().mockRejectedValue(new Error("Profile required")) };
    const error = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await run([], client);
    expect(process.exitCode).toBe(1);
    client.getAlbumsOfTheDay.mockRejectedValue("offline");
    process.exitCode = undefined;
    await run([], client);
    expect(process.exitCode).toBe(1);
    expect(String(error.mock.calls.at(-1)?.[0])).toContain("offline");
    error.mockRestore();
  });
});
