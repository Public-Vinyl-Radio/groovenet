import { describe, expect, it, vi } from "vitest";
import chalk from "chalk";
import type { AlbumBandcamp, AlbumMarket, AlbumMarketSummary } from "@groovenet/client";
import {
  formatBandcamp,
  formatMarket,
  formatPrice,
  marketCell,
  runAlbumMarket,
} from "./albumsMarket.js";

chalk.level = 0;

const pressing = (over = {}) => ({
  release_id: "100",
  year: null,
  label: null,
  country: null,
  format: null,
  num_for_sale: 2,
  lowest_price: 80,
  currency: "USD",
  sell_url: "https://www.discogs.com/sell/release/100",
  ...over,
});

const bandcamp = (over: Partial<AlbumBandcamp> = {}): AlbumBandcamp => ({
  enabled: true,
  refreshing: false,
  checked_at: "2026-12-01T10:00:00.000Z",
  state: "matched",
  url: "https://band.bandcamp.com/album/a",
  title: "A",
  artist: "Band",
  label: "Some Label",
  confirmed: false,
  packages_known: true,
  vinyl: [
    {
      title: "Black Vinyl",
      format: "Vinyl LP",
      price: 28,
      currency: "USD",
      sold_out: false,
      quantity: 14,
    },
    {
      title: "Sky Blue",
      format: "Vinyl LP",
      price: null,
      currency: null,
      sold_out: true,
      quantity: 0,
    },
    {
      title: "Test press",
      format: "Vinyl LP",
      price: 40,
      currency: "USD",
      sold_out: false,
      quantity: null,
    },
  ],
  digital: { available: true, price: 9, currency: "USD", free: false },
  vinyl_in_stock: true,
  ...over,
});

const bandcampOff = (): AlbumBandcamp =>
  bandcamp({
    enabled: false,
    state: "not_checked",
    url: null,
    title: null,
    artist: null,
    label: null,
    vinyl: [],
    digital: null,
    vinyl_in_stock: false,
    checked_at: null,
  });

const market = (over: Partial<AlbumMarket> = {}): AlbumMarket => ({
  release_id: "100",
  friend_id: 1,
  enabled: true,
  wanted: true,
  refreshing: false,
  checked_at: "2026-12-01T10:00:00.000Z",
  this_pressing: pressing(),
  suggested_vg_plus: 90,
  suggested_currency: "USD",
  cheapest_other: pressing({
    release_id: "201",
    year: 2023,
    label: "Re",
    country: "UK",
    num_for_sale: 5,
    lowest_price: 25,
    sell_url: "https://www.discogs.com/sell/release/201",
  }),
  cheapest_other_first: false,
  repress_available: true,
  deal: true,
  pressings_checked: 4,
  master_sell_url: "https://www.discogs.com/sell/list?master_id=55&format=Vinyl",
  bandcamp: bandcampOff(),
  ...over,
});

const summary = (over: Partial<AlbumMarketSummary> = {}): AlbumMarketSummary => ({
  num_for_sale: 3,
  lowest_price: 12.5,
  currency: "USD",
  repress_available: false,
  deal: false,
  checked_at: "2026-12-01T10:00:00.000Z",
  ...over,
});

describe("formatPrice() and marketCell() (#1396)", () => {
  it("formats prices, with fallbacks", () => {
    expect(formatPrice(12.5, "USD")).toBe("$12.50");
    expect(formatPrice(12.5, "nope!")).toBe("12.50 nope!");
    expect(formatPrice(12.5, null)).toBe("12.50");
  });

  it("fills the list's Price cell", () => {
    expect(marketCell(summary())).toBe("3 from $12.50");
    expect(marketCell(summary({ repress_available: true, deal: true }))).toBe(
      "3 from $12.50 · repress · deal",
    );
    expect(marketCell(summary({ num_for_sale: 0, lowest_price: null }))).toBe("none");
    expect(marketCell(summary({ lowest_price: null }))).toBe("none");
    expect(marketCell(null)).toBe("-");
    expect(marketCell(undefined)).toBe("-");
  });
});

describe("formatMarket()", () => {
  it("shows this pressing, the cheapest other and the links", () => {
    const text = formatMarket(market()).join("\n");
    expect(text).toContain("This pressing");
    expect(text).toContain("2 for sale from $80.00 · VG+ usually $90.00 · Deal");
    expect(text).toContain("https://www.discogs.com/sell/release/100");
    expect(text).toContain("Cheapest other pressing");
    expect(text).toContain("2023 · Re · UK: 5 for sale from $25.00");
    expect(text).toContain("https://www.discogs.com/sell/release/201");
    expect(text).toContain("Repress available");
    expect(text).toContain(
      "All vinyl pressings (4): https://www.discogs.com/sell/list?master_id=55",
    );
    expect(text).toContain("Checked 2026-12-01T10:00:00.000Z");
    expect(text.indexOf("This pressing")).toBeLessThan(text.indexOf("Cheapest other"));
  });

  it("leads with the other pressing when it is much cheaper", () => {
    const text = formatMarket(market({ cheapest_other_first: true })).join("\n");
    expect(text.indexOf("Cheapest other")).toBeLessThan(text.indexOf("This pressing"));
  });

  it("copes with no suggestion, no other pressing, no master and nothing for sale", () => {
    const text = formatMarket(
      market({
        this_pressing: pressing({ num_for_sale: 0, lowest_price: null, currency: null }),
        suggested_vg_plus: null,
        deal: false,
        cheapest_other: null,
        repress_available: false,
        master_sell_url: null,
        checked_at: null,
      }),
    ).join("\n");
    expect(text).toContain("none for sale");
    expect(text).not.toContain("VG+");
    expect(text).not.toContain("Cheapest other");
    expect(text).not.toContain("All vinyl");
    expect(text).toContain("Not checked yet");
  });

  it("says a leading other pressing without one is not possible, and names an unlabelled one", () => {
    const text = formatMarket(
      market({
        cheapest_other_first: true,
        cheapest_other: pressing({ release_id: "333", num_for_sale: 1, lowest_price: 5 }),
        repress_available: false,
      }),
    ).join("\n");
    expect(text).toContain("Release 333: 1 for sale from $5.00");
    const noOther = formatMarket(market({ cheapest_other_first: true, cheapest_other: null }));
    expect(noOther.join("\n")).not.toContain("Cheapest other");
  });

  it("explains an album that is not wanted, a library that does not track prices, and no data yet", () => {
    expect(formatMarket(market({ wanted: false }))[0]).toContain("Only wanted albums");
    expect(formatMarket(market({ enabled: false }))[0]).toContain("Settings → Libraries");
    expect(formatMarket(market({ this_pressing: null }))[0]).toContain("--refresh");
    expect(formatMarket(market({ this_pressing: null, refreshing: true }))[0]).toContain(
      "Looking up",
    );
  });
});

describe("formatBandcamp() (#1397)", () => {
  const text = (over: Partial<AlbumBandcamp>) => formatBandcamp(bandcamp(over)).join("\n");

  it("prints nothing while the lookup is off", () => {
    expect(formatBandcamp(bandcampOff())).toEqual([]);
    expect(formatMarket(market()).join("\n")).not.toContain("Bandcamp");
  });

  it("lists each LP with its price and stock, digital and the link", () => {
    const out = text({});
    expect(out).toContain("Black Vinyl (Vinyl LP): $28.00 · in stock (14 left)");
    expect(out).toContain("Sky Blue (Vinyl LP): no price · sold out");
    expect(out).toContain("Test press (Vinyl LP): $40.00 · in stock");
    expect(out).not.toContain("Test press (Vinyl LP): $40.00 · in stock (");
    expect(out).toContain("Digital: $9.00");
    expect(out).toContain("https://band.bandcamp.com/album/a");
    expect(out).toContain("Some Label");
    expect(text({ confirmed: true })).toContain("confirmed by the owner");
  });

  it("says what digital is when it is free, unpriced or not for sale", () => {
    expect(text({ digital: { available: true, price: 0, currency: "USD", free: true } })).toContain(
      "Digital: free",
    );
    expect(
      text({ digital: { available: true, price: null, currency: null, free: false } }),
    ).toContain("Digital: for sale");
    expect(
      text({ digital: { available: false, price: null, currency: null, free: false } }),
    ).toContain("Digital: not for sale");
    expect(text({ digital: null })).not.toContain("Digital:");
  });

  it("tells no vinyl from no package data", () => {
    expect(text({ vinyl: [], packages_known: true })).toContain("No vinyl listed.");
    expect(text({ vinyl: [], packages_known: false })).toContain("Package details not available.");
  });

  it("covers every other state", () => {
    expect(text({ state: "unavailable" })).toContain("Bandcamp lookup unavailable");
    expect(text({ state: "not_checked" })).toContain("run with --refresh");
    expect(text({ state: "not_checked", refreshing: true })).toContain("Looking on Bandcamp");
    expect(text({ state: "none" })).toContain("Not found on Bandcamp.");
    expect(text({ state: "possible" })).toContain(
      "Possible match on Bandcamp, check: https://band.bandcamp.com/album/a",
    );
  });

  it("follows the Discogs section, and survives Discogs being off", () => {
    const out = formatMarket(market({ bandcamp: bandcamp() }));
    expect(out.findIndex((l) => l.includes("This pressing"))).toBeLessThan(
      out.findIndex((l) => l.includes("Bandcamp (unofficial)")),
    );
    const noDiscogs = formatMarket(market({ enabled: false, bandcamp: bandcamp() }));
    expect(noDiscogs[0]).toContain("Settings → Libraries");
    expect(noDiscogs.join("\n")).toContain("Black Vinyl");
  });
});

describe("runAlbumMarket()", () => {
  const client = (reads: AlbumMarket[]) => ({
    getAlbumMarket: vi.fn(async () => reads.shift() as AlbumMarket),
    refreshAlbumMarket: vi.fn(async () => ({ status: "queued" as const })),
    refreshAlbumBandcamp: vi.fn(async () => ({ status: "queued" as const })),
  });
  const io = () => {
    const lines: string[] = [];
    return { lines, io: { log: (l: string) => lines.push(l) } };
  };

  it("prints the stored prices without asking Discogs for new ones", async () => {
    const c = client([market()]);
    const out = io();
    await runAlbumMarket(c, "100", { friendId: 1 }, out.io);
    expect(c.getAlbumMarket).toHaveBeenCalledWith("100", 1);
    expect(c.refreshAlbumMarket).not.toHaveBeenCalled();
    expect(out.lines.join("\n")).toContain("This pressing");
  });

  it("refreshes, polls until the run ends, then prints", async () => {
    const c = client([market({ refreshing: false }), market({ refreshing: true }), market()]);
    const sleep = vi.fn(async () => {});
    const out = io();
    await runAlbumMarket(c, "100", { friendId: 1, refresh: true, sleep }, out.io);
    expect(c.refreshAlbumMarket).toHaveBeenCalledWith("100", 1);
    expect(c.getAlbumMarket).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(out.lines.join("\n")).toContain("This pressing");
  });

  it("refreshes Bandcamp too, and waits for either to finish", async () => {
    const c = client([
      market({ bandcamp: bandcamp() }),
      market({ bandcamp: bandcamp({ refreshing: true }) }),
      market({ bandcamp: bandcamp() }),
    ]);
    await runAlbumMarket(c, "100", { friendId: 1, refresh: true, sleep: async () => {} }, io().io);
    expect(c.refreshAlbumMarket).toHaveBeenCalledWith("100", 1);
    expect(c.refreshAlbumBandcamp).toHaveBeenCalledWith("100", 1);
    expect(c.getAlbumMarket).toHaveBeenCalledTimes(3);
  });

  it("refreshes only the provider that is on", async () => {
    const onlyBandcamp = client([
      market({ enabled: false, bandcamp: bandcamp() }),
      market({ enabled: false, bandcamp: bandcamp() }),
    ]);
    await runAlbumMarket(
      onlyBandcamp,
      "100",
      { friendId: 1, refresh: true, sleep: async () => {} },
      io().io,
    );
    expect(onlyBandcamp.refreshAlbumMarket).not.toHaveBeenCalled();
    expect(onlyBandcamp.refreshAlbumBandcamp).toHaveBeenCalledTimes(1);
    const onlyDiscogs = client([market(), market()]);
    await runAlbumMarket(
      onlyDiscogs,
      "100",
      { friendId: 1, refresh: true, sleep: async () => {} },
      io().io,
    );
    expect(onlyDiscogs.refreshAlbumBandcamp).not.toHaveBeenCalled();
  });

  it("does not ask to refresh an album that cannot be, and says when it is still running", async () => {
    const off = client([market({ enabled: false })]);
    await runAlbumMarket(off, "100", { friendId: 1, refresh: true }, io().io);
    expect(off.refreshAlbumMarket).not.toHaveBeenCalled();

    const slow = client([
      market(),
      ...Array.from({ length: 100 }, () => market({ refreshing: true })),
    ]);
    const out = io();
    await runAlbumMarket(
      slow,
      "100",
      { friendId: 1, refresh: true, sleep: async () => {} },
      out.io,
    );
    expect(out.lines[0]).toContain("Still refreshing");
  });

  it("prints JSON when asked", async () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    await runAlbumMarket(client([market()]), "100", { friendId: 1, json: true });
    expect(JSON.parse(String(write.mock.calls[0][0])).release_id).toBe("100");
    write.mockRestore();
  });

  it("logs to the console by default", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await runAlbumMarket(client([market({ wanted: false })]), "100", { friendId: 1 });
    expect(log).toHaveBeenCalledWith("Only wanted albums have prices.");
    log.mockRestore();
  });
});
