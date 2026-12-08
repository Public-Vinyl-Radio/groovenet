// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { HOME_COUNTS } from "@/stories/fixtures/home";
import type { HomeSync } from "./useHomeSync";

const nav = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
const sync = vi.hoisted(() => ({ value: { state: "hidden" } as unknown as HomeSync }));
vi.mock("./useHomeSync", () => ({ useHomeSync: () => sync.value }));
const scope = vi.hoisted(() => ({ last: undefined as unknown }));
vi.mock("@/providers/CommandPaletteProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/providers/CommandPaletteProvider")>()),
  usePaletteScope: (value: unknown) => {
    scope.last = value;
  },
}));

import HomeHeader, { formatHomeCounts } from "./HomeHeader";

const menu = () => screen.getAllByRole("button", { name: "Home actions", hidden: true });

describe("formatHomeCounts", () => {
  it("separates thousands and names each count", () => {
    expect(formatHomeCounts(HOME_COUNTS)).toBe("4,044 tracks · 312 albums · 18 playlists");
  });

  it("keeps a count of one singular", () => {
    expect(formatHomeCounts({ tracks: 1, albums: 1, playlists: 0 })).toBe(
      "1 track · 1 album · 0 playlists",
    );
  });
});

describe("HomeHeader", () => {
  it("titles the page Home with the counts line", () => {
    renderWithProviders(<HomeHeader counts={HOME_COUNTS} onSearch={() => {}} />);
    expect(screen.getByRole("heading", { level: 1, name: "Home" })).toBeTruthy();
    expect(screen.getByTestId("page-header-meta").textContent).toBe(
      "4,044 tracks · 312 albums · 18 playlists",
    );
  });

  it("leaves the counts out until they load", () => {
    renderWithProviders(<HomeHeader counts={null} onSearch={() => {}} />);
    expect(screen.queryByTestId("page-header-meta")).toBeNull();
  });

  it("opens search from the desktop field; phones get the header's own button", async () => {
    const onSearch = vi.fn();
    const { user } = renderWithProviders(<HomeHeader counts={null} onSearch={onSearch} />);
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
    const field = screen.getByRole("button", {
      name: "Search tracks, albums, artists",
      hidden: true,
    });
    expect(field.textContent).toContain("⌘K");
    expect(field.getAttribute("aria-keyshortcuts")).toBe("Meta+K");
    await user.click(field);
    expect(onSearch).toHaveBeenCalledTimes(1);
  });
});

describe("HomeHeader ⋯ menu (#1421)", () => {
  it("has no menu when the viewer can't sync", () => {
    sync.value = { state: "hidden" };
    renderWithProviders(<HomeHeader counts={null} onSearch={() => {}} />);
    expect(screen.queryAllByRole("button", { name: "Home actions", hidden: true })).toHaveLength(0);
    expect(scope.last).toMatchObject({ id: "home", actions: undefined });
  });

  it("starts the sync from the menu and the palette", async () => {
    const start = vi.fn();
    sync.value = { state: "ready", start };
    const { user } = renderWithProviders(<HomeHeader counts={null} onSearch={() => {}} />);
    await user.click(menu()[0]);
    await user.click(await screen.findByRole("menuitem", { name: "Sync with Discogs" }));
    expect(start).toHaveBeenCalledTimes(1);
    const actions = (scope.last as { actions: { id: string; onSelect: () => void }[] }).actions;
    expect(actions[0].id).toBe("sync_discogs");
    actions[0].onSelect();
    expect(start).toHaveBeenCalledTimes(2);
  });

  it("shows progress, disables the item and says so in the header while syncing", async () => {
    const start = vi.fn();
    sync.value = { state: "syncing", progress: "120 of 340" };
    const { user } = renderWithProviders(<HomeHeader counts={HOME_COUNTS} onSearch={() => {}} />);
    expect(screen.getByTestId("page-header-meta").textContent).toBe(
      "4,044 tracks · 312 albums · 18 playlists · Syncing from Discogs",
    );
    await user.click(menu()[0]);
    const item = await screen.findByRole("menuitem", { name: "Syncing… 120 of 340" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    await user.click(item);
    expect(start).not.toHaveBeenCalled();
    expect((scope.last as { actions?: unknown }).actions).toBeUndefined();
  });

  it("syncing without a progress line reads just Syncing…", async () => {
    sync.value = { state: "syncing", progress: null };
    const { user } = renderWithProviders(<HomeHeader counts={null} onSearch={() => {}} />);
    await user.click(menu()[0]);
    expect(await screen.findByRole("menuitem", { name: "Syncing…" })).toBeTruthy();
  });

  it("shows the item disabled with the reason when Discogs isn't configured", async () => {
    sync.value = { state: "unavailable", reason: "Needs a Discogs token" };
    const { user } = renderWithProviders(<HomeHeader counts={null} onSearch={() => {}} />);
    await user.click(menu()[0]);
    const item = await screen.findByRole("menuitem", {
      name: "Sync with Discogs (Needs a Discogs token)",
    });
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });

  it("links to Settings → Libraries for the sync log", async () => {
    sync.value = { state: "ready", start: vi.fn() };
    const { user } = renderWithProviders(<HomeHeader counts={null} onSearch={() => {}} />);
    await user.click(menu()[0]);
    await user.click(await screen.findByRole("menuitem", { name: "View sync log" }));
    expect(nav.push).toHaveBeenCalledWith("/settings/libraries");
  });
});
