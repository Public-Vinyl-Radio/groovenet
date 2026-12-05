// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import type { AlbumMarket } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutate: vi.fn(),
  toast: vi.fn(),
  pending: false,
}));
vi.mock("@/hooks/useAlbumMarket", () => ({
  useAlbumMarketQuery: (...args: unknown[]) => mocks.query(...args),
  useRefreshAlbumMarket: () => ({ mutate: mocks.mutate, isPending: mocks.pending }),
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: mocks.toast } }));

import WhereToBuy, {
  MarketProviderRow,
  WHERE_TO_BUY_ANCHOR,
  WhereToBuyView,
  checkedLabel,
} from "./WhereToBuy";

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
    label: "Reissue Co",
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
  ...over,
});

const view = (data: AlbumMarket | null | undefined, extra: { disabled?: boolean } = {}) =>
  renderWithProviders(
    <WhereToBuyView
      data={data}
      timeZone="UTC"
      onRefresh={mocks.mutate}
      refreshDisabled={extra.disabled}
    />,
  );

beforeEach(() => {
  vi.resetAllMocks();
  mocks.pending = false;
});

describe("checkedLabel()", () => {
  it("says when it was checked, that it is checking, or that it has not been", () => {
    expect(checkedLabel(market(), "UTC")).toBe("Checked Dec 1, 2026");
    expect(checkedLabel(market({ refreshing: true }), "UTC")).toBe("Checking…");
    expect(checkedLabel(market({ checked_at: null }), "UTC")).toBe("Not checked yet");
  });
});

describe("WhereToBuyView (#1396)", () => {
  it("renders nothing for no data or an album that is not wanted", () => {
    const { container } = view(null);
    expect(container.querySelector("section")).toBeNull();
    view(market({ wanted: false }));
    expect(screen.queryByText("Where to buy")).toBeNull();
  });

  it("shows this pressing with its VG+ price, the Deal verdict and a Discogs link", () => {
    view(market());
    const row = screen.getByTestId("market-this-pressing");
    expect(row.textContent).toContain("2 for sale from $80.00");
    expect(row.textContent).toContain("VG+ usually $90.00");
    expect(row.textContent).toContain("Deal");
    const link = within(row).getByRole("link", { name: "On Discogs" });
    expect(link.getAttribute("href")).toBe("https://www.discogs.com/sell/release/100");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  it("shows the cheapest other pressing with its year, label and country, and Repress available", () => {
    view(market());
    const row = screen.getByTestId("market-cheapest-other");
    expect(row.textContent).toContain("2023 · Reissue Co · UK");
    expect(row.textContent).toContain("5 for sale from $25.00");
    expect(row.textContent).toContain("Repress available");
    expect(within(row).getByRole("link").getAttribute("href")).toContain("/sell/release/201");
    expect(screen.getByText("Browse 4 on Discogs").getAttribute("href")).toContain("master_id=55");
    expect(screen.getByText(/ignores condition and shipping/)).toBeTruthy();
  });

  it("puts the other pressing first when it is much cheaper", () => {
    view(market({ cheapest_other_first: true }));
    const rows = screen.getAllByText(/for sale from/).map((el) => el.closest("[data-testid]"));
    expect(rows[0]?.getAttribute("data-testid")).toBe("market-cheapest-other");
    expect(rows[1]?.getAttribute("data-testid")).toBe("market-this-pressing");
  });

  it("keeps this pressing first otherwise", () => {
    view(market());
    const rows = screen.getAllByText(/for sale from/).map((el) => el.closest("[data-testid]"));
    expect(rows[0]?.getAttribute("data-testid")).toBe("market-this-pressing");
  });

  it("copes with nothing for sale, no suggestion, no other pressing, no master and unnamed pressings", () => {
    view(
      market({
        this_pressing: pressing({ num_for_sale: 0, lowest_price: null, currency: null }),
        suggested_vg_plus: null,
        deal: false,
        cheapest_other: pressing({ release_id: "333" }),
        repress_available: false,
        master_sell_url: null,
      }),
    );
    const mine = screen.getByTestId("market-this-pressing");
    expect(mine.textContent).toContain("None for sale");
    expect(mine.textContent).not.toContain("VG+");
    expect(mine.textContent).not.toContain("Deal");
    const other = screen.getByTestId("market-cheapest-other");
    expect(other.textContent).toContain("Release 333");
    expect(other.textContent).not.toContain("Repress");
    expect(screen.queryByText(/Browse/)).toBeNull();
  });

  it("has no cheapest-other row when no other pressing is for sale", () => {
    view(market({ cheapest_other: null }));
    expect(screen.queryByTestId("market-cheapest-other")).toBeNull();
  });

  it("says when it was last checked, and refreshes on request", async () => {
    const { user } = view(market());
    expect(screen.getByText("Checked Dec 1, 2026")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("disables Refresh while a refresh runs or is being asked for", () => {
    view(market({ refreshing: true }));
    expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText("Checking…")).toBeTruthy();
  });

  it("disables Refresh while the request is in flight", () => {
    view(market(), { disabled: true });
    expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it("explains an unchecked wanted album, and a running first check", () => {
    view(market({ this_pressing: null, checked_at: null, cheapest_other: null }));
    expect(screen.getByText(/No prices yet/)).toBeTruthy();
    view(market({ this_pressing: null, checked_at: null, refreshing: true }));
    expect(screen.getByText("Looking up prices on Discogs…")).toBeTruthy();
  });

  it("points to Settings when the library does not track prices", () => {
    view(market({ enabled: false }));
    expect(screen.getByText(/Price tracking is off for this library/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings → Libraries" }).getAttribute("href")).toBe(
      "/settings/libraries",
    );
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
  });

  it("is built from provider rows, so another provider is one more row", () => {
    renderWithProviders(
      <div>
        <MarketProviderRow name="Discogs" meta="Checked today">
          <span>a</span>
        </MarketProviderRow>
        <MarketProviderRow name="Bandcamp" action={<button>Check</button>}>
          <span>b</span>
        </MarketProviderRow>
      </div>,
    );
    const rows = screen.getAllByTestId("market-provider");
    expect(rows.map((r) => r.getAttribute("data-provider"))).toEqual(["Discogs", "Bandcamp"]);
    expect(within(rows[1]).getByRole("button", { name: "Check" })).toBeTruthy();
    expect(WHERE_TO_BUY_ANCHOR).toBe("where-to-buy");
  });
});

describe("WhereToBuy (#1396)", () => {
  it("reads the album's market only for a wanted album", () => {
    mocks.query.mockReturnValue({ data: undefined });
    renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted={false} />);
    expect(mocks.query).toHaveBeenCalledWith("100", 1, false);
  });

  it("refreshes through the mutation, and says when that fails", async () => {
    mocks.query.mockReturnValue({ data: market() });
    const { user } = renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    expect(mocks.query).toHaveBeenCalledWith("100", 1, true);
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    const [, options] = mocks.mutate.mock.calls[0];
    options.onError(new Error("409"));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", description: "409" }),
    );
    options.onError("x");
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: "Unknown error" }),
    );
  });

  it("disables Refresh while the request is pending", () => {
    mocks.pending = true;
    mocks.query.mockReturnValue({ data: market() });
    renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});
