/**
 * Where to buy a wanted album (#1396, epic #1383): the pure rules. Which
 * pressings of a master are worth a request, and what the numbers mean — the
 * cheapest other pressing, "Repress available" and "Deal". No I/O, so the
 * refresh job, the API and the UI share one definition.
 */
import type { DiscogsMasterVersion } from "@/server/services/discogsApiClient";

/** Other pressings looked at besides the wanted release. */
export const MAX_OTHER_PRESSINGS = 10;
/** A pressing released within this many years counts as a likely in-print signal. */
export const REPRESS_WINDOW_YEARS = 5;
/** Another pressing at or under this share of this pressing's price is "much cheaper". */
export const MUCH_CHEAPER_RATIO = 0.75;

/** A pressing of a master, as the panel names it. */
export type Pressing = {
  release_id: string;
  year: number | null;
  label: string | null;
  country: string | null;
  format: string | null;
};

/** A pressing with its marketplace numbers. */
export type PressingMarket = Pressing & {
  num_for_sale: number;
  /** Null when nothing is for sale. */
  lowest_price: number | null;
  currency: string | null;
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;

/** The year in a Discogs `released` ("1989", "1989-05-01"); null when absent or 0. */
export function versionYear(released: unknown): number | null {
  const match = typeof released === "string" ? /^(\d{4})/.exec(released.trim()) : null;
  const year = match ? Number(match[1]) : 0;
  return year > 0 ? year : null;
}

/** Whether a master version is a vinyl record (not CD, cassette or file). */
export function isVinylVersion(version: DiscogsMasterVersion): boolean {
  if (Array.isArray(version.major_formats) && version.major_formats.length > 0) {
    return version.major_formats.some((format) => format.toLowerCase() === "vinyl");
  }
  return /\bvinyl\b|\blp\b|\b12"|\b7"|\b10"/i.test(version.format ?? "");
}

/**
 * The pressings to look at: the wanted release first, wherever it sits in the
 * list or even when the list lacks it, then the `cap` most recent other vinyl
 * versions. Newest first; versions with no year go last; the order of
 * equal years is Discogs' own.
 */
export function selectPressings(
  versions: readonly DiscogsMasterVersion[],
  wantedReleaseId: string,
  cap: number = MAX_OTHER_PRESSINGS,
): Pressing[] {
  const toPressing = (version: DiscogsMasterVersion): Pressing => ({
    release_id: String(version.id),
    year: versionYear(version.released),
    label: text(version.label),
    country: text(version.country),
    format: text(version.format),
  });
  const wantedVersion = versions.find((version) => String(version.id) === wantedReleaseId);
  const wanted: Pressing = wantedVersion
    ? toPressing(wantedVersion)
    : { release_id: wantedReleaseId, year: null, label: null, country: null, format: null };

  const seen = new Set<string>([wantedReleaseId]);
  const others: Pressing[] = [];
  for (const version of versions) {
    const id = String(version.id);
    if (seen.has(id) || !isVinylVersion(version)) continue;
    seen.add(id);
    others.push(toPressing(version));
  }
  others.sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity));
  return [wanted, ...others.slice(0, Math.max(0, cap))];
}

/** The suggested price for a Very Good Plus copy, from Discogs' condition names. */
export function vgPlusSuggestion(
  suggestions: Record<string, { value: number; currency: string }> | null | undefined,
): { value: number; currency: string } | null {
  if (!suggestions) return null;
  const key = Object.keys(suggestions).find((name) => /\(VG\+\)/.test(name));
  return key ? suggestions[key] : null;
}

export type MarketEvaluation = {
  cheapest_other: PressingMarket | null;
  /** The panel leads with the other pressing. */
  cheapest_other_first: boolean;
  repress_available: boolean;
  deal: boolean;
};

const forSale = (p: PressingMarket) => p.num_for_sale > 0 && p.lowest_price != null;

/**
 * The verdicts for one wanted album. A price is only compared with another in
 * the same currency (a token has one, so in practice they all are).
 * - Cheapest other: the lowest asking price among other pressings with copies.
 * - Repress available: another pressing from the last `REPRESS_WINDOW_YEARS`
 *   years has copies for sale.
 * - Deal: this pressing's lowest price is under its suggested VG+ price.
 */
export function evaluateMarket(input: {
  thisPressing: PressingMarket;
  others: readonly PressingMarket[];
  suggestedVgPlus: { value: number; currency: string } | null;
  now?: Date;
}): MarketEvaluation {
  const { thisPressing, others, suggestedVgPlus } = input;
  const thisYear = (input.now ?? new Date()).getFullYear();

  const repress_available = others.some(
    (other) =>
      other.num_for_sale > 0 && other.year != null && thisYear - other.year <= REPRESS_WINDOW_YEARS,
  );

  const thisHasCopies = forSale(thisPressing);
  const deal =
    thisHasCopies &&
    suggestedVgPlus != null &&
    suggestedVgPlus.currency === thisPressing.currency &&
    thisPressing.lowest_price! < suggestedVgPlus.value;

  const currency = thisPressing.currency ?? others.find(forSale)?.currency ?? null;
  const candidates = others.filter((other) => forSale(other) && other.currency === currency);
  let cheapest: PressingMarket | null = null;
  for (const candidate of candidates) {
    if (
      !cheapest ||
      candidate.lowest_price! < cheapest.lowest_price! ||
      (candidate.lowest_price === cheapest.lowest_price &&
        (candidate.year ?? -Infinity) > (cheapest.year ?? -Infinity))
    ) {
      cheapest = candidate;
    }
  }

  return {
    cheapest_other: cheapest,
    cheapest_other_first: cheapest != null && otherLeads(thisPressing, cheapest),
    repress_available,
    deal,
  };
}

type PriceLine = Pick<PressingMarket, "num_for_sale" | "lowest_price" | "currency">;

/**
 * Whether the panel leads with another pressing: this one has nothing for sale
 * (or nothing comparable), or the other is at most `MUCH_CHEAPER_RATIO` of its
 * price. `other` has copies for sale.
 */
export function otherLeads(thisPressing: PriceLine, other: PriceLine): boolean {
  const comparable =
    thisPressing.num_for_sale > 0 &&
    thisPressing.lowest_price != null &&
    thisPressing.currency === other.currency;
  return !comparable || other.lowest_price! <= thisPressing.lowest_price! * MUCH_CHEAPER_RATIO;
}

/** "$12.50", or "12.50 XYZ" for a code Intl does not know; no currency is a bare number. */
export function formatMarketPrice(value: number, currency: string | null): string {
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

export const discogsSellUrl = (releaseId: string) =>
  `https://www.discogs.com/sell/release/${encodeURIComponent(releaseId)}`;

export const discogsMasterSellUrl = (masterId: string | number) =>
  `https://www.discogs.com/sell/list?master_id=${encodeURIComponent(String(masterId))}&format=Vinyl`;
