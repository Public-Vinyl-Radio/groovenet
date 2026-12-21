/**
 * Discogs marketplace prices for wanted albums (#1396, epic #1383).
 *
 * Opt-in per library (`library_settings.track_market`, off by default), wanted
 * albums only. A refresh looks at the wanted release and, through its master,
 * the 10 most recent other vinyl pressings: one stats request each, and one
 * price-suggestions request for the wanted release. Requests go one at a time
 * at about one a second (Discogs allows 60 a minute), through the shared
 * Discogs client, which retries a 429 after Retry-After.
 *
 * Two triggers, never a page view (and only the hourly job queues a price
 * banner, #1578; the album page's Refresh, which the CLI shares, does not): an hourly job refreshes albums whose summary
 * is older than `DISCOGS_MARKET_REFRESH_DAYS` (7), and the album page asks for
 * one on demand. Both end in `refreshAlbumMarket`, which checks the setting
 * again before the first request. The same hourly tick then runs the Bandcamp
 * pass (`albumBandcampService`, #1397), which has its own setting and needs no
 * Discogs token; a failure in one pass never stops the other.
 */
import type {
  AlbumBandcamp,
  AlbumMarket,
  AlbumMarketRefreshResponse,
  AlbumMarketSummary,
} from "@groovenet/contracts";
import {
  discogsMasterSellUrl,
  discogsSellUrl,
  evaluateMarket,
  otherLeads,
  selectPressings,
  vgPlusSuggestion,
  type PressingMarket,
} from "@/lib/albumMarket";
import {
  albumMarketRepository,
  type MarketSummaryInput,
  type MarketSummaryRow,
  type MarketTarget,
  type SnapshotInput,
} from "@/server/repositories/albumMarketRepository";
import { librarySettingsRepository } from "@/server/repositories/librarySettingsRepository";
import { getAlbumBandcamp, runBandcampRefresh } from "@/server/services/albumBandcampService";
import { notifyWantlistPrice, type PriceHit } from "@/server/notifications/triggers";
import {
  getMarketplaceStats,
  getMasterVersions,
  getPriceSuggestions,
  hasDiscogsToken,
} from "@/server/services/discogsApiClient";

/** Gap between Discogs requests: a little over a second keeps us under 60 a minute. */
export const MARKET_PACE_MS = 1_100;
/** Albums one hourly run refreshes at most, so a long wantlist spreads over several runs. */
export const MARKET_BATCH_SIZE = 25;
const TICK_MS = 60 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const DEFAULT_INTERVAL_DAYS = 7;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** `DISCOGS_MARKET_REFRESH_DAYS`: days between refreshes of one album; 7 unless set to a positive number. */
export function marketRefreshIntervalDays(raw = process.env.DISCOGS_MARKET_REFRESH_DAYS): number {
  const days = Number(raw);
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_INTERVAL_DAYS;
}

export type MarketDeps = {
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  /** Queue a banner for a price at or under the VG+ suggestion (#1578). Only the scheduled job sets it. */
  notifyPriceHit?: (hit: PriceHit) => Promise<unknown>;
};

export type RefreshOutcome = "refreshed" | "disabled" | "rate_limited" | "failed";

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The last request's time, shared by every refresh in this process so they pace together. */
let lastRequestAt = 0;

/** Wait out the pace gap, then run `fn`. */
async function paced<T>(
  deps: Required<Omit<MarketDeps, "notifyPriceHit">>,
  fn: () => Promise<T>,
): Promise<T> {
  const gap = lastRequestAt + MARKET_PACE_MS - deps.now().getTime();
  if (gap > 0) await deps.sleep(gap);
  lastRequestAt = deps.now().getTime();
  return fn();
}

/** Forget pacing state; for tests. */
export function resetMarketPacing(): void {
  lastRequestAt = 0;
}

function withDefaults(deps: MarketDeps): Required<Omit<MarketDeps, "notifyPriceHit">> {
  return { sleep: deps.sleep ?? wait, now: deps.now ?? (() => new Date()) };
}

/**
 * Refresh one wanted album whose claim the caller holds. The setting is read
 * first: off means no request at all. A rate limit that outlasts the client's
 * retries stops the run and is reported, so the caller can stop the batch too.
 */
export async function refreshAlbumMarket(
  target: MarketTarget,
  deps: MarketDeps = {},
): Promise<RefreshOutcome> {
  return (await refreshAlbumMarketDetailed(target, deps)).outcome;
}

/** `refreshAlbumMarket`, plus whether Discogs returned a price suggestion for the album. */
async function refreshAlbumMarketDetailed(
  target: MarketTarget,
  deps: MarketDeps,
): Promise<{ outcome: RefreshOutcome; gotSuggestions: boolean }> {
  const d = withDefaults(deps);
  const { release_id: releaseId, friend_id: friendId } = target;
  if (!(await librarySettingsRepository.isMarketTrackingEnabled(friendId))) {
    await albumMarketRepository.releaseClaim(releaseId, friendId);
    return { outcome: "disabled", gotSuggestions: false };
  }
  const retry = { sleep: d.sleep };
  try {
    const versions = target.master_id
      ? await paced(d, () => getMasterVersions(target.master_id as string, retry))
      : null;
    const pressings = selectPressings(versions ?? [], releaseId);

    const markets: PressingMarket[] = [];
    for (const pressing of pressings) {
      const stats = await paced(d, () => getMarketplaceStats(pressing.release_id, retry));
      // A release Discogs no longer has counts as nothing for sale.
      markets.push({
        ...pressing,
        num_for_sale: stats?.numForSale ?? 0,
        lowest_price: stats?.lowestPrice?.value ?? null,
        currency: stats?.lowestPrice?.currency ?? null,
      });
    }
    const suggestions = await paced(d, () => getPriceSuggestions(releaseId, retry));

    const [thisPressing, ...others] = markets;
    const vgPlus = vgPlusSuggestion(suggestions);
    const verdict = evaluateMarket({ thisPressing, others, suggestedVgPlus: vgPlus, now: d.now() });

    const snapshots: SnapshotInput[] = markets.map((market, index) => ({
      release_id: market.release_id,
      master_id: target.master_id,
      num_for_sale: market.num_for_sale,
      lowest_price: market.lowest_price,
      currency: market.currency,
      suggested_prices: index === 0 ? suggestions : null,
      year: market.year,
      label: market.label,
      country: market.country,
      format: market.format,
    }));
    const other = verdict.cheapest_other;
    const summary: MarketSummaryInput = {
      master_id: target.master_id,
      this_num_for_sale: thisPressing.num_for_sale,
      this_lowest_price: thisPressing.lowest_price,
      this_currency: thisPressing.currency,
      suggested_vg_plus: vgPlus?.value ?? null,
      suggested_currency: vgPlus?.currency ?? null,
      other: other && {
        release_id: other.release_id,
        year: other.year,
        label: other.label,
        country: other.country,
        format: other.format,
        num_for_sale: other.num_for_sale,
        lowest_price: other.lowest_price,
        currency: other.currency,
      },
      repress_available: verdict.repress_available,
      deal: verdict.deal,
      pressings_checked: markets.length,
    };
    await albumMarketRepository.saveRun(releaseId, friendId, snapshots, summary);
    if (deps.notifyPriceHit) {
      try {
        await deps.notifyPriceHit({
          releaseId,
          friendId,
          title: target.title ?? releaseId,
          artist: target.artist ?? null,
          lowestPrice: thisPressing.lowest_price,
          numForSale: thisPressing.num_for_sale,
          currency: thisPressing.currency,
          target: vgPlus,
        });
      } catch (error) {
        // The refresh is saved; a banner that could not be queued waits for the next run.
        console.error("[album-market] price banner failed:", errorMessage(error));
      }
    }
    return { outcome: "refreshed", gotSuggestions: suggestions !== null };
  } catch (error) {
    const rateLimited = (error as { status?: number }).status === 429;
    await albumMarketRepository.markFailed(
      releaseId,
      friendId,
      rateLimited ? "Discogs rate limit; will retry" : errorMessage(error),
    );
    return { outcome: rateLimited ? "rate_limited" : "failed", gotSuggestions: false };
  }
}

export type MarketRunResult = {
  refreshed: number;
  failed: number;
  stoppedByRateLimit: boolean;
  /** Refreshed albums for which Discogs returned a price suggestion. */
  withSuggestions: number;
};

/** Where an account turns on selling, which is what Discogs price suggestions need. */
export const DISCOGS_SELLER_SETTINGS_URL = "https://www.discogs.com/settings/seller";

/**
 * One pass of the job: due wanted albums in libraries that track the market,
 * oldest first. Nothing at all without a Discogs token, and no request when no
 * library has the setting on (the due list is empty).
 */
export async function runMarketRefresh(deps: MarketDeps = {}): Promise<MarketRunResult> {
  const result: MarketRunResult = {
    refreshed: 0,
    failed: 0,
    stoppedByRateLimit: false,
    withSuggestions: 0,
  };
  if (!hasDiscogsToken()) return result;
  const due = await albumMarketRepository.listDue(marketRefreshIntervalDays(), MARKET_BATCH_SIZE);
  for (const target of due) {
    if (!(await albumMarketRepository.claimRefresh(target.release_id, target.friend_id))) continue;
    const { outcome, gotSuggestions } = await refreshAlbumMarketDetailed(target, {
      notifyPriceHit: (hit) => notifyWantlistPrice(hit),
      ...deps,
    });
    if (outcome === "refreshed") {
      result.refreshed += 1;
      if (gotSuggestions) result.withSuggestions += 1;
    } else if (outcome === "failed") result.failed += 1;
    else if (outcome === "rate_limited") {
      result.failed += 1;
      result.stoppedByRateLimit = true;
      break;
    }
  }
  if (result.refreshed > 0 && result.withSuggestions === 0) {
    // One line per run, not per album: Discogs answers 404 to every price
    // suggestion request when the token's account has no seller settings.
    console.warn(
      `[album-market] Discogs returned no price suggestion for any of ${result.refreshed} refreshed albums, ` +
        `so wantlist price banners and the VG+ suggestion are off. ` +
        `Price suggestions need seller settings on the Discogs account: ${DISCOGS_SELLER_SETTINGS_URL}`,
    );
  }
  return result;
}

type GlobalWithMarket = typeof globalThis & { __groovenetMarketRefresh?: boolean };

/** Start the hourly job (instrumentation.ts); a second call is a no-op. */
export function startMarketRefresh(): void {
  const g = globalThis as GlobalWithMarket;
  if (g.__groovenetMarketRefresh) return;
  g.__groovenetMarketRefresh = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await runMarketRefresh();
      if (result.refreshed || result.failed) {
        console.log(
          `[album-market] refreshed ${result.refreshed}, failed ${result.failed}${result.stoppedByRateLimit ? " (rate limited)" : ""}`,
        );
      }
    } catch (error) {
      console.error("[album-market] run failed:", errorMessage(error));
    }
    try {
      const bandcamp = await runBandcampRefresh();
      if (bandcamp.refreshed || bandcamp.failed) {
        console.log(
          `[album-bandcamp] refreshed ${bandcamp.refreshed}, failed ${bandcamp.failed}${bandcamp.stoppedByRateLimit ? " (rate limited)" : ""}`,
        );
      }
    } catch (error) {
      console.error("[album-bandcamp] run failed:", errorMessage(error));
    } finally {
      running = false;
    }
  };
  setTimeout(() => void tick(), FIRST_TICK_DELAY_MS);
  setInterval(() => void tick(), TICK_MS);
  console.log("[album-market] started");
}

export type RequestRefreshResult =
  | { kind: "queued" | "already_running" }
  | { kind: "not_found" | "not_wanted" | "disabled" | "no_token" };

/**
 * The album page's Refresh: claims the album and runs the refresh in the
 * background, so the response is immediate and the panel polls for the result.
 */
export async function requestMarketRefresh(
  releaseId: string,
  friendId: number,
  deps: MarketDeps = {},
): Promise<RequestRefreshResult> {
  const ownership = await albumMarketRepository.getOwnership(releaseId, friendId);
  if (ownership === null) return { kind: "not_found" };
  if (ownership !== "wanted") return { kind: "not_wanted" };
  if (!(await librarySettingsRepository.isMarketTrackingEnabled(friendId))) {
    return { kind: "disabled" };
  }
  if (!hasDiscogsToken()) return { kind: "no_token" };
  const target = await albumMarketRepository.getWantedTarget(releaseId, friendId);
  if (!target) return { kind: "not_wanted" };
  if (!(await albumMarketRepository.claimRefresh(releaseId, friendId))) {
    return { kind: "already_running" };
  }
  void refreshAlbumMarket(target, deps).catch((error) =>
    console.error("[album-market] refresh failed:", errorMessage(error)),
  );
  return { kind: "queued" };
}

export const refreshResponse = (result: RequestRefreshResult): AlbumMarketRefreshResponse | null =>
  result.kind === "queued" || result.kind === "already_running" ? { status: result.kind } : null;

/** The panel's data for one album; null when the album doesn't exist. */
export async function getAlbumMarket(
  releaseId: string,
  friendId: number,
): Promise<AlbumMarket | null> {
  const ownership = await albumMarketRepository.getOwnership(releaseId, friendId);
  if (ownership === null) return null;
  const wanted = ownership === "wanted";
  const enabled = await librarySettingsRepository.isMarketTrackingEnabled(friendId);
  const row: MarketSummaryRow | null =
    enabled && wanted ? await albumMarketRepository.getSummary(releaseId, friendId) : null;
  const bandcamp = await getAlbumBandcamp(releaseId, friendId, wanted);
  return buildAlbumMarket({ releaseId, friendId, enabled, wanted, row, bandcamp });
}

/** Shape a stored summary into the panel's response. Pure. */
export function buildAlbumMarket(input: {
  releaseId: string;
  friendId: number;
  enabled: boolean;
  wanted: boolean;
  row: MarketSummaryRow | null;
  bandcamp: AlbumBandcamp;
}): AlbumMarket {
  const { releaseId, friendId, enabled, wanted, row, bandcamp } = input;
  const checked = row?.checked_at ?? null;
  const hasRun = row != null && checked != null;
  const this_pressing = hasRun
    ? {
        release_id: releaseId,
        year: null,
        label: null,
        country: null,
        format: null,
        num_for_sale: row.this_num_for_sale ?? 0,
        lowest_price: row.this_lowest_price,
        currency: row.this_currency,
        sell_url: discogsSellUrl(releaseId),
      }
    : null;
  const other = hasRun ? row.other : null;
  return {
    release_id: releaseId,
    friend_id: friendId,
    enabled,
    wanted,
    refreshing: row?.refreshing ?? false,
    checked_at: checked ? checked.toISOString() : null,
    this_pressing,
    suggested_vg_plus: hasRun ? row.suggested_vg_plus : null,
    suggested_currency: hasRun ? row.suggested_currency : null,
    cheapest_other: other ? { ...other, sell_url: discogsSellUrl(other.release_id) } : null,
    cheapest_other_first:
      this_pressing != null && other != null ? otherLeads(this_pressing, other) : false,
    repress_available: hasRun ? row.repress_available : false,
    deal: hasRun ? row.deal : false,
    pressings_checked: hasRun ? row.pressings_checked : 0,
    master_sell_url: hasRun && row.master_id ? discogsMasterSellUrl(row.master_id) : null,
    bandcamp,
  };
}

/** List badges for the wanted albums in a page of hits, keyed `release_id:friend_id`. */
export async function getMarketSummaries(
  hits: ReadonlyArray<{ release_id?: unknown; friend_id?: unknown; ownership?: unknown }>,
) {
  const refs = hits
    .filter(
      (h): h is { release_id: string; friend_id: number; ownership: string } =>
        h.ownership === "wanted" &&
        typeof h.release_id === "string" &&
        typeof h.friend_id === "number",
    )
    .map((h) => ({ release_id: h.release_id, friend_id: h.friend_id }));
  const rows = await albumMarketRepository.getSummaries(refs);
  const out = new Map<string, AlbumMarketSummary>();
  for (const [key, row] of rows) {
    out.set(key, {
      num_for_sale: row.this_num_for_sale ?? 0,
      lowest_price: row.this_lowest_price,
      currency: row.this_currency,
      repress_available: row.repress_available,
      deal: row.deal,
      checked_at: (row.checked_at as Date).toISOString(),
    });
  }
  return out;
}
