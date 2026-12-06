import chalk from "chalk";
import type { GroovenetClient } from "@groovenet/client";
import type {
  AlbumBandcamp,
  AlbumBandcampPackage,
  AlbumMarket,
  AlbumMarketPressing,
  AlbumMarketSummary,
} from "@groovenet/client";
import { printJson } from "../output.js";

// `albums market` and the price column of `albums list` (#1396): Discogs
// marketplace prices for wanted albums. The lowest price ignores condition and
// shipping, so it always reads "from". A library that switched on the unofficial
// Bandcamp lookup (#1397) gets a second section.

export interface MarketIO {
  log(line: string): void;
}

const consoleIO: MarketIO = { log: (line) => console.log(line) };

const POLL_MS = 3_000;
const POLL_LIMIT = 100;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** "$12.50", or "12.50 XYZ" for a code Intl does not know, or a bare number without one. */
export function formatPrice(value: number, currency: string | null): string {
  if (!currency) return value.toFixed(2);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

/** The list's Price cell: "3 from $12.50 · repress · deal"; "-" before the first refresh. */
export function marketCell(market: AlbumMarketSummary | null | undefined): string {
  if (!market) return "-";
  const price =
    market.num_for_sale > 0 && market.lowest_price != null
      ? `${market.num_for_sale} from ${formatPrice(market.lowest_price, market.currency)}`
      : "none";
  return [price, market.repress_available ? "repress" : null, market.deal ? "deal" : null]
    .filter(Boolean)
    .join(" · ");
}

const priceText = (p: AlbumMarketPressing): string =>
  p.num_for_sale > 0 && p.lowest_price != null
    ? `${p.num_for_sale} for sale from ${formatPrice(p.lowest_price, p.currency)}`
    : "none for sale";

/** "2023 · Label · UK" for a pressing, or its release id when Discogs named nothing. */
const pressingName = (p: AlbumMarketPressing): string =>
  [p.year, p.label, p.country].filter(Boolean).join(" · ") || `Release ${p.release_id}`;

/** "Black Vinyl (Vinyl LP): $17.99 · in stock (14 left)". */
function packageLine(p: AlbumBandcampPackage): string {
  const price = p.price != null ? formatPrice(p.price, p.currency) : "no price";
  const stock = p.sold_out
    ? chalk.yellow("sold out")
    : `in stock${p.quantity != null ? ` (${p.quantity} left)` : ""}`;
  return `  ${p.title} (${p.format}): ${price} · ${stock}`;
}

/** The Bandcamp section as plain lines; nothing when the library has the lookup off. */
export function formatBandcamp(b: AlbumBandcamp): string[] {
  if (!b.enabled) return [];
  const head = chalk.bold("Bandcamp (unofficial)");
  if (b.state === "unavailable") {
    return [
      head,
      "  Bandcamp lookup unavailable. It reads Bandcamp's own pages, which can change.",
    ];
  }
  if (b.state === "not_checked") {
    return [
      head,
      b.refreshing
        ? "  Looking on Bandcamp…"
        : "  Not looked up yet. They are checked weekly; run with --refresh to check now.",
    ];
  }
  if (b.state === "none") return [head, "  Not found on Bandcamp."];
  if (b.state === "possible") {
    return [head, `  Possible match on Bandcamp, check: ${b.url}`, `    ${b.title} · ${b.artist}`];
  }
  const lines = [head, ...b.vinyl.map(packageLine)];
  if (b.vinyl.length === 0) {
    lines.push(b.packages_known ? "  No vinyl listed." : "  Package details not available.");
  }
  if (b.digital) {
    const digital = !b.digital.available
      ? "not for sale"
      : b.digital.free
        ? "free"
        : b.digital.price != null
          ? formatPrice(b.digital.price, b.digital.currency)
          : "for sale";
    lines.push(`  Digital: ${digital}`);
  }
  lines.push(
    `  ${b.url}`,
    chalk.gray(
      `  ${[b.label, b.confirmed ? "confirmed by the owner" : null].filter(Boolean).join(" · ")}`.trimEnd(),
    ),
  );
  return lines;
}

/** The whole panel as plain lines: Discogs, then Bandcamp when the library looks there. */
export function formatMarket(m: AlbumMarket): string[] {
  if (!m.wanted) return ["Only wanted albums have prices."];
  return [...formatDiscogs(m), ...formatBandcamp(m.bandcamp)];
}

function formatDiscogs(m: AlbumMarket): string[] {
  if (!m.enabled) {
    return [
      "Price tracking is off for this library. Turn on Track Discogs prices in Settings → Libraries.",
    ];
  }
  if (!m.this_pressing) {
    return [
      m.refreshing
        ? "Looking up prices on Discogs…"
        : "No prices yet. They are checked weekly; run with --refresh to check now.",
    ];
  }
  const mineDetails = [priceText(m.this_pressing)];
  if (m.suggested_vg_plus != null) {
    mineDetails.push(`VG+ usually ${formatPrice(m.suggested_vg_plus, m.suggested_currency)}`);
  }
  if (m.deal) mineDetails.push(chalk.green("Deal"));
  const mine = [
    chalk.bold("This pressing"),
    `  ${mineDetails.join(" · ")}`,
    `    ${m.this_pressing.sell_url}`,
  ];
  const other = m.cheapest_other
    ? [
        chalk.bold("Cheapest other pressing"),
        `  ${pressingName(m.cheapest_other)}: ${priceText(m.cheapest_other)}`,
        `    ${m.cheapest_other.sell_url}`,
        ...(m.repress_available ? [`  ${chalk.cyan("Repress available")}`] : []),
      ]
    : [];
  const lines = m.cheapest_other_first ? [...other, ...mine] : [...mine, ...other];
  if (m.master_sell_url) {
    lines.push(`All vinyl pressings (${m.pressings_checked}): ${m.master_sell_url}`);
  }
  lines.push(
    chalk.gray(
      `${m.checked_at ? `Checked ${m.checked_at}` : "Not checked yet"} · lowest price ignores condition and shipping`,
    ),
  );
  return lines;
}

export interface MarketOptions {
  friendId: number;
  refresh?: boolean;
  json?: boolean;
  /** Test seam: waits between polls. */
  sleep?: (ms: number) => Promise<void>;
}

/** `albums market <id>`: the stored prices, or with `--refresh` ask for new ones and wait. */
export async function runAlbumMarket(
  client: Pick<GroovenetClient, "getAlbumMarket" | "refreshAlbumMarket" | "refreshAlbumBandcamp">,
  releaseId: string,
  opts: MarketOptions,
  io: MarketIO = consoleIO,
): Promise<void> {
  const sleep = opts.sleep ?? wait;
  let market = await client.getAlbumMarket(releaseId, opts.friendId);
  const discogs = market.enabled && market.wanted;
  const bandcamp = market.bandcamp.enabled && market.wanted;
  if (opts.refresh && (discogs || bandcamp)) {
    if (discogs) await client.refreshAlbumMarket(releaseId, opts.friendId);
    if (bandcamp) await client.refreshAlbumBandcamp(releaseId, opts.friendId);
    for (let i = 0; i < POLL_LIMIT; i += 1) {
      await sleep(POLL_MS);
      market = await client.getAlbumMarket(releaseId, opts.friendId);
      if (!market.refreshing && !market.bandcamp.refreshing) break;
    }
    if (market.refreshing || market.bandcamp.refreshing) {
      io.log(chalk.yellow("Still refreshing; showing what is stored."));
    }
  }
  if (opts.json) {
    printJson(market);
    return;
  }
  for (const line of formatMarket(market)) io.log(line);
}
