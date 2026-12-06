// @vitest-environment jsdom
import React from "react";
import { describe, expect, it } from "vitest";
import { screen } from "@testing-library/react";
import type { AlbumMarketSummary } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";
import { MarketTags, marketPriceLabel } from "./MarketTags";

const market = (over: Partial<AlbumMarketSummary> = {}): AlbumMarketSummary => ({
  num_for_sale: 3,
  lowest_price: 12.5,
  currency: "USD",
  repress_available: false,
  deal: false,
  checked_at: "2026-12-01T10:00:00.000Z",
  ...over,
});

describe("marketPriceLabel() (#1396)", () => {
  it("says how many are for sale and the lowest price, as 'from'", () => {
    expect(marketPriceLabel(market())).toBe("3 for sale from $12.50");
  });

  it("says none for sale when there are none, or no price", () => {
    expect(marketPriceLabel(market({ num_for_sale: 0, lowest_price: null }))).toBe("None for sale");
    expect(marketPriceLabel(market({ lowest_price: null }))).toBe("None for sale");
  });
});

describe("MarketTags (#1396)", () => {
  it("shows the price line alone when there is no repress or deal", () => {
    renderWithProviders(<MarketTags market={market()} />);
    expect(screen.getByTestId("market-price-tag").textContent).toBe("3 for sale from $12.50");
    expect(screen.queryByTestId("market-repress-tag")).toBeNull();
    expect(screen.queryByTestId("market-deal-tag")).toBeNull();
  });

  it("adds Repress available and Deal when they apply", () => {
    renderWithProviders(
      <MarketTags market={market({ repress_available: true, deal: true })} size="xs" />,
    );
    expect(screen.getByTestId("market-repress-tag").textContent).toBe("Repress available");
    expect(screen.getByTestId("market-deal-tag").textContent).toBe("Deal");
    expect(screen.getByTestId("market-price-tag").getAttribute("title")).toContain(
      "before shipping",
    );
  });

  it.each([null, undefined])("shows nothing for %s", (value) => {
    renderWithProviders(<MarketTags market={value} />);
    expect(screen.queryByTestId("market-price-tag")).toBeNull();
  });
});

describe("MarketTags On Bandcamp (#1397)", () => {
  it("shows the badge alone, without any Discogs data", () => {
    renderWithProviders(<MarketTags market={null} onBandcamp />);
    expect(screen.getByTestId("bandcamp-tag").textContent).toBe("On Bandcamp");
    expect(screen.queryByTestId("market-price-tag")).toBeNull();
  });

  it("shows beside the price line, and not otherwise", () => {
    const { unmount } = renderWithProviders(<MarketTags market={market()} onBandcamp size="xs" />);
    expect(screen.getByTestId("market-price-tag")).toBeTruthy();
    expect(screen.getByTestId("bandcamp-tag")).toBeTruthy();
    unmount();
    renderWithProviders(<MarketTags market={market()} />);
    expect(screen.queryByTestId("bandcamp-tag")).toBeNull();
  });
});
