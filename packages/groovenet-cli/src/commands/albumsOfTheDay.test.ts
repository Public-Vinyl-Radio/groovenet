import { afterEach, describe, expect, it, vi } from "vitest";
import { Command } from "commander";
import type { AlbumOfTheDayResponse, AlbumOfTheDayStatsResponse } from "@groovenet/client";
import {
  addAlbumsOfTheDayCommand,
  formatAlbumOfTheDayStats,
  formatAlbumsOfTheDay,
  runAlbumOfTheDayStats,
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
  fallback: null,
  hit_at: "2026-12-21T20:00:00.000Z",
  library_identifier: "LP-0142",
  cover_url: "/api/covers/1.jpg",
  opened_at: null,
};
const response: AlbumOfTheDayResponse = {
  time_zone: "UTC",
  push_time: "07:00",
  today: "2026-12-22",
  enabled: true,
  show_engine: false,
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
          library_identifier: null,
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
      "    1. [Random] Bark Psychosis – Hex · No ID",
      "       A random pull",
      "2026-12-21  1/2 played · 1 vinyl spin",
      "  ✓ 1. [Rediscovery] Bark Psychosis – Hex (sides C, D) · LP-0142",
      "       You played A–B on Tuesday; C–D are waiting",
      "    2. [Rediscovery] Bark Psychosis – Hex (side B) · LP-0142",
      "       You played A–B on Tuesday; C–D are waiting",
    ]);
  });

  it("pluralises spins and says how to start", () => {
    const day = { ...response.days[1], vinyl_spins: 3 };
    expect(formatAlbumsOfTheDay({ ...response, days: [day] })[0]).toBe(
      "2026-12-21  1/2 played · 3 vinyl spins",
    );
    expect(formatAlbumsOfTheDay({ ...response, days: [] })[0]).toContain(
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

const stats: AlbumOfTheDayStatsResponse = {
  time_zone: "UTC",
  from: "2026-09-24",
  to: "2026-12-22",
  min_picks: 30,
  engines: [
    {
      engine: "rediscovery",
      engine_label: "Rediscovery",
      picks: 60,
      fallbacks: 0,
      scored: 58,
      hits: 29,
      rate: 0.5,
      enough_data: true,
      baseline_rate: 0.25,
      by_slot: [
        { slot: 1, scored: 20, hits: 12, rate: 0.6 },
        { slot: 2, scored: 38, hits: 17, rate: 17 / 38 },
      ],
    },
    {
      engine: "ollama",
      engine_label: "Ollama",
      picks: 12,
      fallbacks: 3,
      scored: 9,
      hits: 4,
      rate: 4 / 9,
      enough_data: false,
      baseline_rate: 0.25,
      by_slot: [{ slot: 1, scored: 9, hits: 4, rate: 4 / 9 }],
    },
    {
      engine: "random",
      engine_label: "Random",
      picks: 60,
      fallbacks: 0,
      scored: 60,
      hits: 15,
      rate: 0.25,
      enough_data: true,
      baseline_rate: 0.25,
      by_slot: [],
    },
  ],
  verdict: { status: "not_enough_data", leader: null, message: "Not enough data yet." },
  vinyl_days: {
    first_pick_date: "2026-11-01",
    before: null,
    after: null,
    enough_data: false,
    message: "Vinyl days: 10 of 20 before, 12 of 20 since 2026-11-01 (50% → 60%).",
  },
};

describe("formatAlbumOfTheDayStats (#1628)", () => {
  const lines = formatAlbumOfTheDayStats(stats);
  const row = (label: string) => lines.find((l) => l.startsWith(label))!;

  it("prints a table with sample sizes, the baseline, slots and fallbacks", () => {
    expect(lines[0]).toBe("Album of the day, 2026-09-24 to 2026-12-22 (UTC)");
    expect(lines[2]).toMatch(
      /^Engine +Shown +Hit rate \(hits\/scored\) +Random +Slot 1 +Slot 2 +Fallbacks$/,
    );
    expect(row("Rediscovery")).toMatch(
      /^Rediscovery +60 +50% \(29\/58\) +25% +60% \(12\/20\) +45% \(17\/38\) +–$/,
    );
    // Too few scored picks: starred, and the model's fallbacks are counted.
    expect(row("Ollama")).toMatch(/^Ollama +12 +44% \(4\/9\) \* +25% +44% \(4\/9\) +– +3$/);
    expect(row("Random")).toMatch(/^Random +60 +25% \(15\/60\) +baseline +– +– +–$/);
    expect(lines).toContain("* under 30 scored picks. Scored = picks from days that have closed;");
  });

  it("ends with the verdict and the vinyl-day line", () => {
    expect(lines.slice(-3)).toEqual([
      "Not enough data yet.",
      "",
      "Vinyl days: 10 of 20 before, 12 of 20 since 2026-11-01 (50% → 60%).",
    ]);
  });

  it("says so when there are no picks, and shows an empty rate as a dash", () => {
    const empty = formatAlbumOfTheDayStats({ ...stats, engines: [] });
    expect(empty).toContain("No picks in this window.");
    const none = {
      ...stats.engines[1],
      scored: 0,
      hits: 0,
      rate: null,
      baseline_rate: null,
      by_slot: [{ slot: 1, scored: 0, hits: 0, rate: null }],
    };
    expect(formatAlbumOfTheDayStats({ ...stats, engines: [none] }).join("\n")).toContain("– (0)");
  });

  it("marks a fallback pick in the day list", () => {
    const day = { ...response.days[0], picks: [{ ...pick, fallback: "invalid", hit_at: null }] };
    expect(formatAlbumsOfTheDay({ ...response, days: [day] })[1]).toContain("(fell back: invalid)");
  });
});

describe("runAlbumOfTheDayStats", () => {
  const statsSetup = () => ({
    client: { getAlbumOfTheDayStats: vi.fn().mockResolvedValue(stats) },
    io: { log: vi.fn(), write: vi.fn() },
  });

  it("passes the window, or nothing", async () => {
    const { client, io } = statsSetup();
    expect(await runAlbumOfTheDayStats(client, { days: "30" }, io)).toBe(0);
    await runAlbumOfTheDayStats(client, { since: "2026-12-01" }, io);
    await runAlbumOfTheDayStats(client, {}, io);
    expect(client.getAlbumOfTheDayStats.mock.calls).toEqual([
      [{ days: 30 }],
      [{ since: "2026-12-01" }],
      [{}],
    ]);
    expect(io.log).toHaveBeenCalled();
  });

  it("prints JSON", async () => {
    const { client, io } = statsSetup();
    await runAlbumOfTheDayStats(client, { json: true }, io);
    expect(JSON.parse(io.write.mock.calls[0][0])).toEqual(stats);
  });

  it("refuses bad options before asking", async () => {
    const { client, io } = statsSetup();
    await expect(
      runAlbumOfTheDayStats(client, { days: "3", since: "2026-12-01" }, io),
    ).rejects.toThrow("not both");
    await expect(runAlbumOfTheDayStats(client, { since: "soon" }, io)).rejects.toThrow(
      "YYYY-MM-DD",
    );
    await expect(runAlbumOfTheDayStats(client, { days: "0" }, io)).rejects.toThrow("--days");
    expect(client.getAlbumOfTheDayStats).not.toHaveBeenCalled();
  });

  it("is wired as `albums of-the-day stats`, and failures print and set the exit code", async () => {
    const run = async (client: object) => {
      const program = new Command().exitOverride();
      addAlbumsOfTheDayCommand(program.command("albums"), () => client as never);
      await program.parseAsync([
        "node",
        "groovenet",
        "albums",
        "of-the-day",
        "stats",
        "--days",
        "5",
      ]);
    };
    const { client } = statsSetup();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await run(client);
    expect(client.getAlbumOfTheDayStats).toHaveBeenCalledWith({ days: 5 });
    expect(process.exitCode).toBe(0);
    log.mockRestore();
    const error = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    await run({ getAlbumOfTheDayStats: vi.fn().mockRejectedValue(new Error("Profile required")) });
    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
    await run({ getAlbumOfTheDayStats: vi.fn().mockRejectedValue("offline") });
    expect(String(error.mock.calls.at(-1)?.[0])).toContain("offline");
    error.mockRestore();
  });
});
