"use client";

import React from "react";
import type { AlbumMarketSummary } from "@groovenet/contracts";
import { MetaTag, StatusTag, type TagSize } from "@/components/ui/RoleTags";
import { formatMarketPrice } from "@/lib/albumMarket";

/** "3 for sale from $12.50", or "None for sale". The lowest price ignores condition and shipping. */
export function marketPriceLabel(market: AlbumMarketSummary): string {
  if (market.num_for_sale <= 0 || market.lowest_price == null) return "None for sale";
  return `${market.num_for_sale} for sale from ${formatMarketPrice(market.lowest_price, market.currency)}`;
}

/** One market badge, keyed, for a fitted tag line (#1419). */
export type MarketTagItem = { key: string; label: string; element: React.ReactElement };

/**
 * The market badges as separate items, in display order: the price line,
 * "Repress available", "Deal", then "On Bandcamp". `withTestIds: false` gives
 * the measuring copy a fitted line needs without duplicate test ids.
 */
export function marketTagItems(
  market: AlbumMarketSummary | null | undefined,
  onBandcamp = false,
  size: TagSize = "sm",
  withTestIds = true,
): MarketTagItem[] {
  const id = (value: string) => (withTestIds ? value : undefined);
  const items: MarketTagItem[] = [];
  if (market) {
    const price = marketPriceLabel(market);
    items.push({
      key: "market-price",
      label: price,
      element: (
        <MetaTag
          size={size}
          whiteSpace="nowrap"
          data-testid={id("market-price-tag")}
          title="Lowest Discogs asking price for this pressing, before shipping"
        >
          {price}
        </MetaTag>
      ),
    });
    if (market.repress_available) {
      items.push({
        key: "market-repress",
        label: "Repress available",
        element: (
          <MetaTag
            size={size}
            whiteSpace="nowrap"
            data-testid={id("market-repress-tag")}
            title="Another pressing from the last five years has copies for sale"
          >
            Repress available
          </MetaTag>
        ),
      });
    }
    if (market.deal) {
      items.push({
        key: "market-deal",
        label: "Deal",
        element: (
          <StatusTag
            tone="success"
            size={size}
            whiteSpace="nowrap"
            data-testid={id("market-deal-tag")}
            title="The lowest price is under the suggested price for a VG+ copy"
          >
            Deal
          </StatusTag>
        ),
      });
    }
  }
  if (onBandcamp) {
    items.push({
      key: "bandcamp",
      label: "On Bandcamp",
      element: (
        <MetaTag
          size={size}
          whiteSpace="nowrap"
          data-testid={id("bandcamp-tag")}
          title="A Bandcamp page for this record has an LP in stock (unofficial lookup)"
        >
          On Bandcamp
        </MetaTag>
      ),
    });
  }
  return items;
}

/**
 * Discogs marketplace badges for a wanted album in a list (#1396): the price
 * line, "Repress available" and "Deal". Nothing before the first refresh, and
 * only wanted albums in libraries that track prices carry a `market` at all.
 * "On Bandcamp" (#1397) stands on its own: it needs the other setting, not this one.
 */
export function MarketTags({
  market,
  onBandcamp = false,
  size = "sm",
}: {
  market: AlbumMarketSummary | null | undefined;
  /** A confirmed Bandcamp match with an LP in stock (#1397): the lookup is its own opt-in. */
  onBandcamp?: boolean;
  size?: TagSize;
}) {
  const items = marketTagItems(market, onBandcamp, size);
  if (items.length === 0) return null;
  return (
    <>
      {items.map(({ key, element }) => (
        <React.Fragment key={key}>{element}</React.Fragment>
      ))}
    </>
  );
}
