import { describe, expect, it } from "vitest";
import { day, pick, response } from "@/stories/fixtures/albumOfTheDay";
import {
  buildPicksScreen,
  clock,
  dayTitle,
  formatSides,
  noticeText,
  sideChip,
} from "./picksScreen";

describe("side chip (#1644)", () => {
  it("names the sides like the banner does", () => {
    expect(sideChip([])).toBe("Whole record");
    expect(sideChip(["B"])).toBe("Side B");
    expect(sideChip(["C", "D"])).toBe("Sides C–D");
    expect(sideChip(["A", "C"])).toBe("Sides A, C");
    expect(formatSides(["A", "B", "D"])).toBe("A–B, D");
    expect(formatSides(["A1", "A2"])).toBe("A1, A2");
  });
});

describe("buildPicksScreen", () => {
  it("lists the cards in slot order, headline first", () => {
    const screen = buildPicksScreen(response([day("2026-12-23", [pick(3), pick(1), pick(2)])]));
    expect(screen.focus!.cards.map((c) => c.slot)).toEqual([1, 2, 3]);
    expect(screen.showsToday).toBe(true);
    expect(screen.notice).toBeNull();
  });

  it("shows the identifier, or null for blank and missing ones", () => {
    const screen = buildPicksScreen(
      response([
        day("2026-12-23", [
          pick(1, { library_identifier: " LP-0142 " }),
          pick(2, { library_identifier: null }),
          pick(3, { library_identifier: "  " }),
        ]),
      ]),
    );
    expect(screen.focus!.cards.map((c) => c.identifier)).toEqual(["LP-0142", null, null]);
  });

  it("marks a pick played from its hit alone, and counts them", () => {
    const screen = buildPicksScreen(
      response([
        day("2026-12-23", [pick(1, { hit_at: "2026-12-23T20:00:00.000Z" }), pick(2)]),
        day("2026-12-22", [pick(1), pick(2)]),
      ]),
    );
    expect(screen.focus!.cards.map((c) => c.played)).toEqual([true, false]);
    expect(screen.focus!.playedSummary).toBe("1 of 2 played");
    expect(screen.history[0].playedSummary).toBe("None played");
  });

  it("carries the side chip, reason and cover, and shows the engine only when asked", () => {
    const days = [day("2026-12-23", [pick(1, { sides: ["C", "D"], engine_label: "Rediscovery" })])];
    const off = buildPicksScreen(response(days));
    expect(off.focus!.cards[0]).toMatchObject({
      sideChip: "Sides C–D",
      reason: "Reason 1",
      coverUrl: "/api/covers/1.jpg",
      engineLabel: null,
      releaseId: "r1",
      friendId: 6,
    });
    expect(
      buildPicksScreen(response(days, { show_engine: true })).focus!.cards[0].engineLabel,
    ).toBe("Rediscovery");
  });

  it("keeps the last 7 days with picks, without the shown day", () => {
    const days = Array.from({ length: 10 }, (_, i) =>
      day(`2026-12-${String(23 - i).padStart(2, "0")}`, i === 3 ? [] : [pick(1)]),
    );
    const screen = buildPicksScreen(response(days));
    expect(screen.focus!.date).toBe("2026-12-23");
    expect(screen.history.map((d) => d.date)).toEqual([
      "2026-12-22",
      "2026-12-21",
      "2026-12-19",
      "2026-12-18",
      "2026-12-17",
      "2026-12-16",
      "2026-12-15",
    ]);
  });

  it("before the push time shows yesterday and says when today arrives", () => {
    const screen = buildPicksScreen(
      response([day("2026-12-22", [pick(1)]), day("2026-12-21", [pick(1)])]),
    );
    expect(screen.notice).toEqual({ kind: "arrives", pushTime: "07:00" });
    expect(noticeText(screen.notice!)).toBe("Today’s picks arrive at 7:00.");
    expect(screen.focus!.date).toBe("2026-12-22");
    expect(screen.showsToday).toBe(false);
    expect(screen.history.map((d) => d.date)).toEqual(["2026-12-21"]);
  });

  it("has only the notice before the push time with no history", () => {
    const screen = buildPicksScreen(response([]));
    expect(screen).toMatchObject({ focus: null, history: [], notice: { kind: "arrives" } });
  });

  it("explains a profile that resolves to no library (#1695)", () => {
    const screen = buildPicksScreen(response([], { has_library: false }));
    expect(screen.notice).toEqual({ kind: "no_library" });
    expect(noticeText(screen.notice!)).toMatch(/needs a library: connect Discogs/);
    expect(buildPicksScreen(response([], { has_library: true })).notice).toEqual({
      kind: "arrives",
      pushTime: "07:00",
    });
  });

  it("points a profile with the category off to the notification settings", () => {
    const screen = buildPicksScreen(response([day("2026-12-20", [pick(1)])], { enabled: false }));
    expect(screen.notice).toEqual({ kind: "category_off" });
    expect(screen.focus).toBeNull();
    expect(screen.history).toHaveLength(1);
    expect(noticeText(screen.notice!)).toMatch(/off for this profile/);
  });

  it("says plainly when nothing was left to pick", () => {
    const screen = buildPicksScreen(response([day("2026-12-23", [])]));
    expect(screen.notice).toEqual({ kind: "no_candidates" });
    expect(screen.focus).toBeNull();
    expect(noticeText(screen.notice!)).toMatch(/^No records to pick from/);
  });

  it("opens the day an old banner names", () => {
    const days = [
      day("2026-12-23", [pick(1, { title: "Today" })]),
      day("2026-12-21", [pick(1, { title: "Then" })]),
    ];
    const screen = buildPicksScreen(response(days), "2026-12-21");
    expect(screen.focus!.cards[0].title).toBe("Then");
    expect(screen.showsToday).toBe(false);
    expect(screen.notice).toBeNull();
    expect(screen.history.map((d) => d.date)).toEqual(["2026-12-23"]);
  });

  it("says so for a date with no picks", () => {
    const screen = buildPicksScreen(response([day("2026-12-23", [pick(1)])]), "2026-12-10");
    expect(screen.notice).toEqual({ kind: "nothing_for_date", date: "2026-12-10" });
    expect(noticeText(screen.notice!)).toBe("No picks for 2026-12-10.");
    expect(screen.focus).toBeNull();
  });
});

describe("wording", () => {
  it("drops the leading zero from the push time", () => {
    expect(clock("07:00")).toBe("7:00");
    expect(clock("19:30")).toBe("19:30");
  });

  it("titles a day with its weekday", () => {
    expect(dayTitle("2026-12-22")).toBe("Tue, Dec 22");
    expect(dayTitle("nope")).toBe("nope");
  });
});
