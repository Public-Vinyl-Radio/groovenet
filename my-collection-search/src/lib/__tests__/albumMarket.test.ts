import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DiscogsMasterVersion } from "@/server/services/discogsApiClient";
import {
  MAX_OTHER_PRESSINGS,
  discogsMasterSellUrl,
  discogsSellUrl,
  evaluateMarket,
  formatMarketPrice,
  isVinylVersion,
  otherLeads,
  selectPressings,
  versionYear,
  vgPlusSuggestion,
  type PressingMarket,
} from "../albumMarket";

const NOW = new Date("2026-12-05T12:00:00Z");

const version = (id: number, released: string | undefined, extra = {}): DiscogsMasterVersion => ({
  id,
  released,
  major_formats: ["Vinyl"],
  format: "LP",
  label: `Label ${id}`,
  country: "US",
  ...extra,
});

const market = (release_id: string, over: Partial<PressingMarket> = {}): PressingMarket => ({
  release_id,
  year: 2000,
  label: null,
  country: null,
  format: null,
  num_for_sale: 3,
  lowest_price: 20,
  currency: "USD",
  ...over,
});

describe("versionYear()", () => {
  it.each([
    ["1989", 1989],
    ["1989-05-01", 1989],
    [" 2021 ", 2021],
    ["0", null],
    ["", null],
    ["unknown", null],
    [undefined, null],
    [1989, null],
  ])("reads %j as %j", (released, year) => {
    expect(versionYear(released)).toBe(year);
  });
});

describe("isVinylVersion()", () => {
  it("trusts major_formats", () => {
    expect(isVinylVersion({ id: 1, major_formats: ["Vinyl"] })).toBe(true);
    expect(isVinylVersion({ id: 1, major_formats: ["vinyl", "Box Set"] })).toBe(true);
    expect(isVinylVersion({ id: 1, major_formats: ["CD"], format: "Vinyl" })).toBe(false);
    expect(isVinylVersion({ id: 1, major_formats: ["Cassette"] })).toBe(false);
    expect(isVinylVersion({ id: 1, major_formats: ["File"] })).toBe(false);
  });

  it("falls back to the format text when major_formats is missing or empty", () => {
    expect(isVinylVersion({ id: 1, format: 'LP, Album, 12"' })).toBe(true);
    expect(isVinylVersion({ id: 1, major_formats: [], format: 'Vinyl, 7"' })).toBe(true);
    expect(isVinylVersion({ id: 1, format: "CD, Album" })).toBe(false);
    expect(isVinylVersion({ id: 1 })).toBe(false);
  });
});

describe("selectPressings() (#1396)", () => {
  it("puts the wanted release first and the newest vinyl versions after it", () => {
    const pressings = selectPressings(
      [version(1, "1999"), version(2, "2021"), version(3, "1985"), version(4, "2015")],
      "3",
    );
    expect(pressings.map((p) => p.release_id)).toEqual(["3", "2", "4", "1"]);
    expect(pressings[0]).toMatchObject({ year: 1985, label: "Label 3", country: "US" });
  });

  it("skips CD, cassette and file versions", () => {
    const pressings = selectPressings(
      [
        version(1, "2020"),
        version(2, "2021", { major_formats: ["CD"], format: "CD" }),
        version(3, "2022", { major_formats: ["Cassette"], format: "Cassette" }),
        version(4, "2023", { major_formats: ["File"], format: "MP3" }),
      ],
      "9",
    );
    expect(pressings.map((p) => p.release_id)).toEqual(["9", "1"]);
  });

  it("caps at the wanted release plus the 10 most recent others", () => {
    const versions = Array.from({ length: 15 }, (_, i) => version(100 + i, String(1990 + i)));
    const pressings = selectPressings(versions, "100");
    expect(MAX_OTHER_PRESSINGS).toBe(10);
    expect(pressings).toHaveLength(11);
    expect(pressings[0].release_id).toBe("100");
    // 101..104 are the oldest five of the others; 105..114 are the ten newest.
    expect(pressings.slice(1).map((p) => p.year)).toEqual([
      2004, 2003, 2002, 2001, 2000, 1999, 1998, 1997, 1996, 1995,
    ]);
  });

  it("does not count the wanted release against the cap, even when it is among the newest", () => {
    const versions = Array.from({ length: 12 }, (_, i) => version(i + 1, String(2000 + i)));
    const pressings = selectPressings(versions, "12");
    expect(pressings.map((p) => p.release_id)).toEqual([
      "12",
      "11",
      "10",
      "9",
      "8",
      "7",
      "6",
      "5",
      "4",
      "3",
      "2",
    ]);
  });

  it("honours another cap, and a cap of zero keeps only the wanted release", () => {
    const versions = [version(1, "2000"), version(2, "2001"), version(3, "2002")];
    expect(selectPressings(versions, "1", 1).map((p) => p.release_id)).toEqual(["1", "3"]);
    expect(selectPressings(versions, "1", 0).map((p) => p.release_id)).toEqual(["1"]);
    expect(selectPressings(versions, "1", -3).map((p) => p.release_id)).toEqual(["1"]);
  });

  it("puts versions with no year last, and keeps Discogs' order among equals", () => {
    const pressings = selectPressings(
      [version(1, undefined), version(2, "2010"), version(3, "2010"), version(4, "0")],
      "9",
    );
    expect(pressings.slice(1).map((p) => p.release_id)).toEqual(["2", "3", "1", "4"]);
  });

  it("includes the wanted release even when the master's list lacks it or has no master", () => {
    expect(selectPressings([], "7")).toEqual([
      { release_id: "7", year: null, label: null, country: null, format: null },
    ]);
    const pressings = selectPressings([version(1, "2020")], "7");
    expect(pressings.map((p) => p.release_id)).toEqual(["7", "1"]);
  });

  it("includes the wanted release when it is not vinyl, and never twice", () => {
    const versions = [
      version(7, "1990", { major_formats: ["CD"], format: "CD" }),
      version(7, "1990"),
      version(8, "2000"),
    ];
    const pressings = selectPressings(versions, "7");
    expect(pressings.map((p) => p.release_id)).toEqual(["7", "8"]);
    expect(pressings[0].format).toBe("CD");
  });

  it("blanks empty or non-string labels", () => {
    const [wanted] = selectPressings(
      [version(1, "2000", { label: "  ", country: undefined, format: 5 as unknown as string })],
      "1",
    );
    expect(wanted).toMatchObject({ label: null, country: null, format: null });
  });

  it("reads the recorded master versions", () => {
    const recorded = JSON.parse(
      readFileSync(
        path.join(
          __dirname,
          "../../server/services/__tests__/fixtures/discogs-market/master-versions.json",
        ),
        "utf8",
      ),
    );
    const pressings = selectPressings(recorded.versions, "19966054");
    // The CD version is skipped; the wanted 2021 7" leads, then newest first.
    expect(pressings.map((p) => p.release_id)).toEqual(["19966054", "35207593", "11177727"]);
    expect(pressings[1]).toMatchObject({ year: 2025, label: "BMG", country: "UK" });
  });
});

describe("vgPlusSuggestion()", () => {
  it("finds the VG+ condition by name", () => {
    const suggestions = {
      "Near Mint (NM or M-)": { value: 30, currency: "USD" },
      "Very Good Plus (VG+)": { value: 22, currency: "USD" },
      "Very Good (VG)": { value: 15, currency: "USD" },
    };
    expect(vgPlusSuggestion(suggestions)).toEqual({ value: 22, currency: "USD" });
  });

  it("is null without suggestions or without a VG+ price (a missing suggestion)", () => {
    expect(vgPlusSuggestion(null)).toBeNull();
    expect(vgPlusSuggestion(undefined)).toBeNull();
    expect(vgPlusSuggestion({})).toBeNull();
    expect(vgPlusSuggestion({ "Mint (M)": { value: 9, currency: "USD" } })).toBeNull();
  });
});

describe("evaluateMarket() (#1396)", () => {
  const vgPlus = { value: 25, currency: "USD" };

  describe("Deal", () => {
    it("is when the lowest price is under the suggested VG+ price", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { lowest_price: 18 }),
        others: [],
        suggestedVgPlus: vgPlus,
        now: NOW,
      });
      expect(verdict.deal).toBe(true);
    });

    it.each([
      ["equal to it", 25],
      ["above it", 30],
    ])("is not when the lowest price is %s", (_label, lowest) => {
      expect(
        evaluateMarket({
          thisPressing: market("1", { lowest_price: lowest }),
          others: [],
          suggestedVgPlus: vgPlus,
          now: NOW,
        }).deal,
      ).toBe(false);
    });

    it("is not without a suggestion", () => {
      expect(
        evaluateMarket({ thisPressing: market("1"), others: [], suggestedVgPlus: null, now: NOW })
          .deal,
      ).toBe(false);
    });

    it("is not with nothing for sale, or in another currency", () => {
      expect(
        evaluateMarket({
          thisPressing: market("1", { num_for_sale: 0, lowest_price: null, currency: null }),
          others: [],
          suggestedVgPlus: vgPlus,
          now: NOW,
        }).deal,
      ).toBe(false);
      expect(
        evaluateMarket({
          thisPressing: market("1", { lowest_price: 5, currency: "EUR" }),
          others: [],
          suggestedVgPlus: vgPlus,
          now: NOW,
        }).deal,
      ).toBe(false);
    });
  });

  describe("Repress available", () => {
    const verdict = (others: PressingMarket[]) =>
      evaluateMarket({ thisPressing: market("1"), others, suggestedVgPlus: null, now: NOW });

    it("is another pressing from the last five years with copies for sale", () => {
      expect(verdict([market("2", { year: 2022 })]).repress_available).toBe(true);
      expect(verdict([market("2", { year: 2021 })]).repress_available).toBe(true);
    });

    it("is not when it is older, has none for sale, has no year, or there are no others", () => {
      expect(verdict([market("2", { year: 2020 })]).repress_available).toBe(false);
      expect(
        verdict([market("2", { year: 2024, num_for_sale: 0, lowest_price: null })])
          .repress_available,
      ).toBe(false);
      expect(verdict([market("2", { year: null })]).repress_available).toBe(false);
      expect(verdict([]).repress_available).toBe(false);
    });

    it("does not count a recent pressing that is this one", () => {
      const verdictForThis = evaluateMarket({
        thisPressing: market("1", { year: 2025 }),
        others: [],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdictForThis.repress_available).toBe(false);
    });

    it("defaults to today's year", () => {
      const year = new Date().getFullYear();
      expect(
        evaluateMarket({
          thisPressing: market("1"),
          others: [market("2", { year })],
          suggestedVgPlus: null,
        }).repress_available,
      ).toBe(true);
    });
  });

  describe("cheapest other pressing", () => {
    it("is the lowest asking price among the others, and leads when much cheaper", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { lowest_price: 100 }),
        others: [
          market("2", { lowest_price: 40 }),
          market("3", { lowest_price: 70 }),
          market("4", { lowest_price: 90 }),
        ],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdict.cheapest_other?.release_id).toBe("2");
      expect(verdict.cheapest_other_first).toBe(true);
    });

    it("does not lead when only a little cheaper (above 75%)", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { lowest_price: 100 }),
        others: [market("2", { lowest_price: 80 })],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdict.cheapest_other?.release_id).toBe("2");
      expect(verdict.cheapest_other_first).toBe(false);
    });

    it("leads at exactly 75%", () => {
      expect(
        evaluateMarket({
          thisPressing: market("1", { lowest_price: 100 }),
          others: [market("2", { lowest_price: 75 })],
          suggestedVgPlus: null,
          now: NOW,
        }).cheapest_other_first,
      ).toBe(true);
    });

    it("leads when this pressing has nothing for sale", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { num_for_sale: 0, lowest_price: null, currency: null }),
        others: [market("2", { lowest_price: 60 })],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdict.cheapest_other?.release_id).toBe("2");
      expect(verdict.cheapest_other_first).toBe(true);
    });

    it("ignores others with nothing for sale, or in another currency", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { lowest_price: 100 }),
        others: [
          market("2", { num_for_sale: 0, lowest_price: null }),
          market("3", { lowest_price: 5, currency: "EUR" }),
        ],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdict.cheapest_other).toBeNull();
      expect(verdict.cheapest_other_first).toBe(false);
    });

    it("breaks a tie by the newer pressing, and by a known year over none", () => {
      const pick = (others: PressingMarket[]) =>
        evaluateMarket({
          thisPressing: market("1"),
          others,
          suggestedVgPlus: null,
          now: NOW,
        }).cheapest_other?.release_id;
      expect(pick([market("2", { year: 2001 }), market("3", { year: 2010 })])).toBe("3");
      expect(pick([market("2", { year: 2010 }), market("3", { year: 2001 })])).toBe("2");
      expect(pick([market("2", { year: null }), market("3", { year: 1999 })])).toBe("3");
      expect(pick([market("2", { year: 1999 }), market("3", { year: null })])).toBe("2");
    });

    it("takes the currency from the others when this pressing has none", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { num_for_sale: 0, lowest_price: null, currency: null }),
        others: [market("2", { lowest_price: 30, currency: "GBP" })],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdict.cheapest_other?.release_id).toBe("2");
    });

    it("is none when nothing at all is for sale", () => {
      const verdict = evaluateMarket({
        thisPressing: market("1", { num_for_sale: 0, lowest_price: null, currency: null }),
        others: [market("2", { num_for_sale: 0, lowest_price: null, currency: null })],
        suggestedVgPlus: null,
        now: NOW,
      });
      expect(verdict).toMatchObject({ cheapest_other: null, cheapest_other_first: false });
    });
  });
});

describe("otherLeads()", () => {
  const line = (num_for_sale: number, lowest_price: number | null, currency: string | null) => ({
    num_for_sale,
    lowest_price,
    currency,
  });

  it("leads when this has none for sale, no price, or another currency", () => {
    expect(otherLeads(line(0, null, null), line(2, 10, "USD"))).toBe(true);
    expect(otherLeads(line(2, null, "USD"), line(2, 10, "USD"))).toBe(true);
    expect(otherLeads(line(2, 10, "EUR"), line(2, 10, "USD"))).toBe(true);
  });

  it("leads only when the other is at most 75% of this price", () => {
    expect(otherLeads(line(2, 100, "USD"), line(2, 75, "USD"))).toBe(true);
    expect(otherLeads(line(2, 100, "USD"), line(2, 76, "USD"))).toBe(false);
  });
});

describe("formatMarketPrice() and the Discogs links", () => {
  it("formats a price in its currency", () => {
    expect(formatMarketPrice(12.5, "USD")).toBe("$12.50");
    expect(formatMarketPrice(1234, "USD")).toBe("$1,234.00");
  });

  it("falls back for a code Intl rejects, and for no currency", () => {
    expect(formatMarketPrice(12.5, "not a code")).toBe("12.50 not a code");
    expect(formatMarketPrice(12.5, null)).toBe("12.50");
  });

  it("links to the release's and the master's sell pages", () => {
    expect(discogsSellUrl("249504")).toBe("https://www.discogs.com/sell/release/249504");
    expect(discogsMasterSellUrl(96559)).toBe(
      "https://www.discogs.com/sell/list?master_id=96559&format=Vinyl",
    );
  });
});
