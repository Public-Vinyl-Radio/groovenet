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

/**
 * Discogs marketplace badges for a wanted album in a list (#1396): the price
 * line, "Repress available" and "Deal". Nothing before the first refresh, and
 * only wanted albums in libraries that track prices carry a `market` at all.
 */
export function MarketTags({
  market,
  size = "sm",
}: {
  market: AlbumMarketSummary | null | undefined;
  size?: TagSize;
}) {
  if (!market) return null;
  return (
    <>
      <MetaTag
        size={size}
        whiteSpace="nowrap"
        data-testid="market-price-tag"
        title="Lowest Discogs asking price for this pressing, before shipping"
      >
        {marketPriceLabel(market)}
      </MetaTag>
      {market.repress_available && (
        <MetaTag
          size={size}
          whiteSpace="nowrap"
          data-testid="market-repress-tag"
          title="Another pressing from the last five years has copies for sale"
        >
          Repress available
        </MetaTag>
      )}
      {market.deal && (
        <StatusTag
          tone="success"
          size={size}
          whiteSpace="nowrap"
          data-testid="market-deal-tag"
          title="The lowest price is under the suggested price for a VG+ copy"
        >
          Deal
        </StatusTag>
      )}
    </>
  );
}
