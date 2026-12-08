// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  palette: null as null | {
    setPaletteOpen: (v: boolean) => void;
    scope?: { id: string; label: string };
  },
  track: vi.fn(),
}));
vi.mock("@/providers/CommandPaletteProvider", () => ({
  useOptionalCommandPalette: () => mocks.palette,
}));
vi.mock("@/lib/analytics/client", () => ({ analytics: { track: mocks.track } }));

import PaletteSearchButton from "./PaletteSearchButton";

describe("PaletteSearchButton (#1145)", () => {
  it("renders nothing without a palette provider", () => {
    mocks.palette = null;
    renderWithProviders(<PaletteSearchButton />);
    expect(screen.queryByRole("button", { name: "Search" })).toBeNull();
  });

  it("opens the palette and reports the page's scope", async () => {
    const setPaletteOpen = vi.fn();
    mocks.palette = { setPaletteOpen, scope: { id: "albums", label: "Albums" } };
    const { user } = renderWithProviders(<PaletteSearchButton />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(setPaletteOpen).toHaveBeenCalledWith(true);
    expect(mocks.track).toHaveBeenCalledWith("command_palette_used", {
      command: "open_from_header",
      scope: "albums",
    });
  });

  it("reports the global scope when the page registered none", async () => {
    mocks.palette = { setPaletteOpen: vi.fn() };
    const { user } = renderWithProviders(<PaletteSearchButton />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(mocks.track).toHaveBeenLastCalledWith("command_palette_used", {
      command: "open_from_header",
      scope: "global",
    });
  });

  it("is a wide 'Search <scope> ⌘K' button on desktop (#1419)", async () => {
    const setPaletteOpen = vi.fn();
    mocks.palette = { setPaletteOpen, scope: { id: "playlists", label: "Playlists" } };
    const { user } = renderWithProviders(<PaletteSearchButton variant="desktop" />);
    const button = screen.getByTestId("header-search-button");
    expect(button.textContent).toBe("Search playlists⌘K");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Meta+K");
    await user.click(button);
    expect(setPaletteOpen).toHaveBeenCalledWith(true);
    expect(mocks.track).toHaveBeenLastCalledWith("command_palette_used", {
      command: "open_from_header",
      scope: "playlists",
    });
  });

  it("reads plain 'Search' on desktop without a page scope", () => {
    mocks.palette = { setPaletteOpen: vi.fn() };
    renderWithProviders(<PaletteSearchButton variant="desktop" />);
    expect(screen.getByTestId("header-search-button").textContent).toBe("Search⌘K");
  });
});
