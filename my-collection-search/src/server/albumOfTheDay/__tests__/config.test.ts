import { afterEach, describe, expect, it, vi } from "vitest";
import { parseClock, parseEngines, readAlbumOfTheDayConfig } from "../config";
import { addDays, agoLabel, dayNumber, localNow, whenLabel } from "../dates";

const KNOWN = ["rediscovery", "never_spun", "random"];

afterEach(() => vi.restoreAllMocks());

describe("album of the day config (#1627)", () => {
  it("defaults to the owner's values", () => {
    expect(readAlbumOfTheDayConfig({}, KNOWN)).toEqual({
      pushMinutes: 420,
      listenUntilMinutes: 180,
      timeZone: expect.any(String),
      cooldownDays: 30,
      artistDays: 10,
      picks: 3,
      engines: [
        { id: "rediscovery", weight: 1 },
        { id: "never_spun", weight: 1 },
        { id: "random", weight: 1 },
      ],
      formats: ["vinyl"],
      minTracks: 5,
      showEngine: false,
    });
  });

  it("reads every variable", () => {
    const config = readAlbumOfTheDayConfig(
      {
        ALBUM_OF_THE_DAY_TIME: "6:30",
        ALBUM_OF_THE_DAY_LISTEN_UNTIL: "04:15",
        ALBUM_OF_THE_DAY_COOLDOWN_DAYS: "14",
        ALBUM_OF_THE_DAY_ARTIST_DAYS: "7",
        ALBUM_OF_THE_DAY_PICKS: "2",
        ALBUM_OF_THE_DAY_ENGINES: "never_spun:2,random",
        ALBUM_OF_THE_DAY_FORMATS: "Vinyl, Shellac",
        ALBUM_OF_THE_DAY_MIN_TRACKS: "0",
        ALBUM_OF_THE_DAY_SHOW_ENGINE: "TRUE",
      },
      KNOWN,
    );
    expect(config).toMatchObject({
      pushMinutes: 390,
      listenUntilMinutes: 255,
      cooldownDays: 14,
      artistDays: 7,
      picks: 2,
      engines: [
        { id: "never_spun", weight: 2 },
        { id: "random", weight: 1 },
      ],
      formats: ["vinyl", "shellac"],
      minTracks: 0,
      showEngine: true,
    });
  });

  it("falls back on a bad value, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const config = readAlbumOfTheDayConfig(
      {
        ALBUM_OF_THE_DAY_TIME: "7am",
        ALBUM_OF_THE_DAY_PICKS: "11",
        ALBUM_OF_THE_DAY_COOLDOWN_DAYS: "x",
        ALBUM_OF_THE_DAY_FORMATS: " , ",
      },
      KNOWN,
    );
    expect(config).toMatchObject({
      pushMinutes: 420,
      picks: 3,
      cooldownDays: 30,
      formats: ["vinyl"],
    });
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it("parses clock times", () => {
    expect(parseClock("00:00")).toBe(0);
    expect(parseClock("23:59")).toBe(1439);
    expect(parseClock("24:00")).toBeNull();
    expect(parseClock("7:5")).toBeNull();
  });

  it("keeps the random baseline whatever the config says", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      parseEngines("rediscovery:3,nope,never_spun:-1,never_spun:x,rediscovery:1,,random:0", KNOWN),
    ).toEqual([
      { id: "rediscovery", weight: 3 },
      { id: "random", weight: 1 },
    ]);
    expect(parseEngines("never_spun:0", KNOWN)).toEqual([{ id: "random", weight: 1 }]);
    expect(warn).toHaveBeenCalledTimes(3);
  });
});

describe("dates", () => {
  const now = new Date("2026-12-22T15:00:00Z");

  it("reads the local date, time and weekday in the install's zone", () => {
    expect(localNow(now, "UTC")).toEqual({ date: "2026-12-22", minutes: 900, weekday: 2 });
    expect(localNow(new Date("2026-12-22T05:30:00Z"), "America/Los_Angeles")).toEqual({
      date: "2026-12-21",
      minutes: 21 * 60 + 30,
      weekday: 1,
    });
  });

  it("counts days", () => {
    expect(dayNumber("1970-01-02")).toBe(1);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("says when", () => {
    expect(whenLabel(new Date("2026-12-22T01:00:00Z"), now, "UTC")).toBe("today");
    expect(whenLabel(new Date("2026-12-21T01:00:00Z"), now, "UTC")).toBe("yesterday");
    expect(whenLabel(new Date("2026-12-16T01:00:00Z"), now, "UTC")).toBe("on Wednesday");
    expect(whenLabel(new Date("2026-12-03T01:00:00Z"), now, "UTC")).toBe("on 3 Dec");
  });

  it("says how long ago", () => {
    const ago = (days: number) => agoLabel(new Date(now.getTime() - days * 86_400_000), now);
    expect([ago(1), ago(5), ago(20), ago(100), ago(400), ago(800)]).toEqual([
      "1 day ago",
      "5 days ago",
      "2 weeks ago",
      "3 months ago",
      "a year ago",
      "2 years ago",
    ]);
  });
});
