// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import type { AlbumBandcamp, AlbumMarket } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  mutate: vi.fn(),
  toast: vi.fn(),
  pending: false,
  refreshBandcamp: vi.fn(),
  decide: vi.fn(),
  owner: false,
  wantOther: vi.fn(),
  wantPending: false,
  libraries: [] as Array<{ id: number; is_account: boolean }>,
}));
vi.mock("@/hooks/useWantlist", () => ({
  useWantOtherPressing: () => ({ mutate: mocks.wantOther, isPending: mocks.wantPending }),
}));
vi.mock("@/hooks/useLibraries", () => ({
  useLibrariesQuery: () => ({ data: { results: mocks.libraries } }),
}));
vi.mock("@/hooks/useAlbumMarket", () => ({
  useAlbumMarketQuery: (...args: unknown[]) => mocks.query(...args),
  useRefreshAlbumMarket: () => ({ mutate: mocks.mutate, isPending: mocks.pending }),
  useRefreshAlbumBandcamp: () => ({ mutate: mocks.refreshBandcamp, isPending: false }),
  useDecideAlbumBandcamp: () => ({ mutate: mocks.decide, isPending: false }),
}));
vi.mock("@/providers/HouseholdProvider", () => ({
  useHousehold: () => ({ data: { current: { is_owner: mocks.owner } } }),
}));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: mocks.toast } }));

import WhereToBuy, {
  BandcampRow,
  LOW_STOCK,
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

const bandcampOff = (): AlbumBandcamp => ({
  enabled: false,
  refreshing: false,
  checked_at: null,
  state: "not_checked",
  url: null,
  title: null,
  artist: null,
  label: null,
  confirmed: false,
  packages_known: true,
  vinyl: [],
  digital: null,
  vinyl_in_stock: false,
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
  bandcamp: bandcampOff(),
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
  mocks.wantPending = false;
  mocks.libraries = [];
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

  it("points to Settings when the library looks nowhere", () => {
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

const bc = (over: Partial<AlbumBandcamp> = {}): AlbumBandcamp => ({
  ...bandcampOff(),
  enabled: true,
  state: "matched",
  checked_at: "2026-12-02T10:00:00.000Z",
  url: "https://band.bandcamp.com/album/a",
  title: "A",
  artist: "Band",
  label: "Some Label",
  vinyl: [
    {
      title: "Black Vinyl",
      format: "Vinyl LP",
      price: 28,
      currency: "USD",
      sold_out: false,
      quantity: 138,
    },
    {
      title: "Sky Blue",
      format: "Vinyl LP",
      price: 30,
      currency: "USD",
      sold_out: false,
      quantity: 3,
    },
    { title: "Red", format: "Vinyl LP", price: null, currency: null, sold_out: true, quantity: 0 },
  ],
  digital: { available: true, price: 9, currency: "USD", free: false },
  vinyl_in_stock: true,
  ...over,
});

const bcView = (data: AlbumBandcamp, extra: { owner?: boolean; discogs?: boolean } = {}) =>
  renderWithProviders(
    <WhereToBuyView
      data={market({ enabled: extra.discogs ?? true, bandcamp: data })}
      timeZone="UTC"
      onRefresh={mocks.mutate}
      isOwner={extra.owner}
      onRefreshBandcamp={mocks.refreshBandcamp}
      onDecideBandcamp={mocks.decide}
    />,
  );

describe("the Bandcamp row (#1397)", () => {
  it("shows each LP's price and stock, digital, the badge and a link", () => {
    bcView(bc());
    const row = screen.getByTestId("bandcamp-row");
    const packages = within(row).getAllByTestId("bandcamp-package");
    expect(packages.map((p) => p.textContent)).toEqual([
      "VinylBlack Vinyl: $28.00 · in stock",
      `Sky Blue: $30.00 · in stock · 3 left`,
      "Red: no price · sold out",
    ]);
    expect(LOW_STOCK).toBe(10);
    expect(row.textContent).toContain("Digital$9.00");
    expect(screen.getByTestId("bandcamp-badge").textContent).toBe("On Bandcamp");
    expect(within(row).getByRole("link", { name: "On Bandcamp" }).getAttribute("href")).toBe(
      "https://band.bandcamp.com/album/a",
    );
    expect(row.textContent).toContain("Some Label");
    expect(screen.getByText("Checked Dec 2, 2026")).toBeTruthy();
    // The Discogs row is still there.
    expect(screen.getAllByTestId("market-provider")).toHaveLength(2);
  });

  it("has no badge without an LP in stock, and says what is missing", () => {
    bcView(bc({ vinyl_in_stock: false, label: null, url: null, vinyl: [], digital: null }));
    expect(screen.queryByTestId("bandcamp-badge")).toBeNull();
    expect(screen.getByText("No vinyl listed")).toBeTruthy();
    cleanup();
    bcView(bc({ vinyl: [], packages_known: false }));
    expect(screen.getByText("Package details not available")).toBeTruthy();
  });

  it("describes digital: free, unpriced, not for sale", () => {
    bcView(bc({ digital: { available: true, price: 0, currency: "USD", free: true } }));
    expect(screen.getByTestId("bandcamp-row").textContent).toContain("Digitalfree");
    cleanup();
    bcView(bc({ digital: { available: true, price: null, currency: null, free: false } }));
    expect(screen.getByTestId("bandcamp-row").textContent).toContain("Digitalfor sale");
    cleanup();
    bcView(bc({ digital: { available: false, price: null, currency: null, free: false } }));
    expect(screen.getByTestId("bandcamp-row").textContent).toContain("Digitalnot for sale");
  });

  it("links a possible match to check, with no price", () => {
    bcView(bc({ state: "possible", vinyl: [], digital: null, vinyl_in_stock: false }));
    expect(screen.getByText(/Possible match on Bandcamp, check/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "A · Band" }).getAttribute("href")).toBe(
      "https://band.bandcamp.com/album/a",
    );
    expect(screen.queryByTestId("bandcamp-package")).toBeNull();
  });

  it("says unavailable without touching the Discogs row", () => {
    bcView(bc({ state: "unavailable", vinyl: [], digital: null, vinyl_in_stock: false }));
    expect(screen.getByText(/Bandcamp lookup unavailable/)).toBeTruthy();
    expect(screen.getByTestId("market-this-pressing")).toBeTruthy();
  });

  it("covers not found, not yet looked up and looking", () => {
    bcView(bc({ state: "none", vinyl: [], digital: null }));
    expect(screen.getByText("Not found on Bandcamp.")).toBeTruthy();
    cleanup();
    bcView(bc({ state: "not_checked", checked_at: null }));
    expect(screen.getByText(/Not looked up yet/)).toBeTruthy();
    expect(screen.getByText("Not checked yet")).toBeTruthy();
    cleanup();
    bcView(bc({ state: "not_checked", checked_at: null, refreshing: true }));
    expect(screen.getByText("Looking on Bandcamp…")).toBeTruthy();
    expect(screen.getByText("Checking…")).toBeTruthy();
  });

  it("shows Bandcamp alone when Discogs prices are off, and nothing when both are", () => {
    bcView(bc(), { discogs: false });
    expect(screen.getAllByTestId("market-provider")).toHaveLength(1);
    expect(screen.queryByText(/Price tracking is off/)).toBeNull();
  });

  it("refreshes through its own button", async () => {
    const { user } = bcView(bc());
    const row = screen.getAllByTestId("market-provider")[1];
    await user.click(within(row).getByRole("button", { name: "Refresh" }));
    expect(mocks.refreshBandcamp).toHaveBeenCalledTimes(1);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("offers confirm and reject to the owner only, and confirm only until confirmed", async () => {
    bcView(bc({ state: "possible" }));
    expect(screen.queryByRole("button", { name: "Confirm match" })).toBeNull();
    cleanup();
    const { user } = bcView(bc({ state: "possible" }), { owner: true });
    await user.click(screen.getByRole("button", { name: "Confirm match" }));
    await user.click(screen.getByRole("button", { name: "Not this album" }));
    expect(mocks.decide.mock.calls.map((c) => c[0])).toEqual(["confirm", "reject"]);
    cleanup();
    bcView(bc({ confirmed: true }), { owner: true });
    expect(screen.queryByRole("button", { name: "Confirm match" })).toBeNull();
    expect(screen.getByRole("button", { name: "Not this album" })).toBeTruthy();
  });

  it("renders standalone and disables Refresh while busy", () => {
    renderWithProviders(
      <BandcampRow
        data={bc({ refreshing: true })}
        timeZone="UTC"
        isOwner={false}
        onRefresh={() => {}}
        onDecide={() => {}}
        busy
      />,
    );
    expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });
});

describe("WhereToBuyView defaults (#1397)", () => {
  it("does nothing when no Bandcamp handlers are given", async () => {
    const { user } = renderWithProviders(
      <WhereToBuyView
        data={market({ bandcamp: bc({ state: "possible" }) })}
        timeZone="UTC"
        onRefresh={mocks.mutate}
        isOwner
      />,
    );
    const row = screen.getAllByTestId("market-provider")[1];
    await user.click(within(row).getByRole("button", { name: "Refresh" }));
    await user.click(screen.getByRole("button", { name: "Confirm match" }));
    expect(mocks.refreshBandcamp).not.toHaveBeenCalled();
    expect(mocks.decide).not.toHaveBeenCalled();
  });
});

describe("WhereToBuy with Bandcamp (#1397)", () => {
  it("wires the Bandcamp row to its mutations, owner-aware, and toasts failures", async () => {
    mocks.owner = true;
    mocks.query.mockReturnValue({ data: market({ bandcamp: bc({ state: "possible" }) }) });
    const { user } = renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    const row = screen.getAllByTestId("market-provider")[1];
    await user.click(within(row).getByRole("button", { name: "Refresh" }));
    expect(mocks.refreshBandcamp.mock.calls[0][1].onError).toBeTypeOf("function");
    mocks.refreshBandcamp.mock.calls[0][1].onError(new Error("blocked"));
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't look on Bandcamp", description: "blocked" }),
    );
    await user.click(screen.getByRole("button", { name: "Not this album" }));
    expect(mocks.decide.mock.calls[0][0]).toBe("reject");
    mocks.decide.mock.calls[0][1].onError("x");
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Couldn't save the Bandcamp decision",
        description: "Unknown error",
      }),
    );
    mocks.owner = false;
  });
});

describe("Want this pressing (#1416)", () => {
  const viewWant = (want?: { onWant: () => void; busy?: boolean }, over = {}) =>
    renderWithProviders(
      <WhereToBuyView
        data={market(over)}
        timeZone="UTC"
        onRefresh={mocks.mutate}
        wantPressing={want}
      />,
    );

  it("offers nothing without the right to write the wantlist", () => {
    viewWant(undefined);
    expect(screen.queryByRole("button", { name: "Want this pressing" })).toBeNull();
  });

  it("wants the other pressing, with the current want kept unless asked", async () => {
    const onWant = vi.fn();
    const { user } = viewWant({ onWant });
    await user.click(screen.getByRole("button", { name: "Want this pressing" }));
    expect(onWant).toHaveBeenLastCalledWith(expect.objectContaining({ release_id: "201" }), false);
    const box = screen.getByRole("checkbox", { name: "Also remove the current want" });
    expect((box as HTMLInputElement).checked).toBe(false);
    await user.click(box);
    await user.click(screen.getByRole("button", { name: "Want this pressing" }));
    expect(onWant).toHaveBeenLastCalledWith(expect.objectContaining({ release_id: "201" }), true);
  });

  it("disables the button while a write runs, and shows it on the other-first layout too", () => {
    viewWant({ onWant: vi.fn(), busy: true }, { cheapest_other_first: true });
    expect(
      (screen.getByRole("button", { name: "Want this pressing" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("shows the button in the container for the owner's account library only", () => {
    mocks.query.mockReturnValue({ data: market() });
    mocks.owner = true;
    mocks.libraries = [{ id: 1, is_account: true }];
    renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    expect(screen.getByRole("button", { name: "Want this pressing" })).toBeTruthy();
    cleanup();
    mocks.libraries = [{ id: 1, is_account: false }];
    renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    expect(screen.queryByRole("button", { name: "Want this pressing" })).toBeNull();
    cleanup();
    mocks.libraries = [{ id: 1, is_account: true }];
    mocks.owner = false;
    renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    expect(screen.queryByRole("button", { name: "Want this pressing" })).toBeNull();
  });

  it("adds the pressing, optionally removing the current want, and toasts each result", async () => {
    mocks.query.mockReturnValue({ data: market() });
    mocks.owner = true;
    mocks.libraries = [{ id: 1, is_account: true }];
    const { user } = renderWithProviders(<WhereToBuy releaseId="100" friendId={1} wanted />);
    await user.click(screen.getByRole("checkbox", { name: "Also remove the current want" }));
    await user.click(screen.getByRole("button", { name: "Want this pressing" }));
    const [vars, handlers] = mocks.wantOther.mock.calls[0];
    expect(vars).toEqual({ releaseId: "201", currentReleaseId: "100", removeCurrent: true });
    handlers.onSuccess({ release_id: "201", outcome: "added", ownership: "wanted", error: null });
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "success", title: "Added to your wantlist" }),
    );
    handlers.onError(new Error("Discogs: down"));
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "error", description: "Discogs: down" }),
    );
    handlers.onError("x");
    expect(mocks.toast).toHaveBeenLastCalledWith(
      expect.objectContaining({ description: "Unknown error" }),
    );
    mocks.owner = false;
  });
});
