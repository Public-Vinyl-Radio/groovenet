// @vitest-environment jsdom
import React from "react";
import { CommandPaletteProvider } from "@/providers/CommandPaletteProvider";
import { PaletteScopeControls } from "@/test/PaletteScopeControls";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const library = vi.hoisted(() => ({
  emptiness: "ready" as "loading" | "empty" | "ready",
  friend: { id: 7 } as { id: number } | null,
}));

const paletteMocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  params: new URLSearchParams(
    "sort=year_desc&genre=cumbia&genre=salsa&artist=mirlos&missing_audio=1",
  ),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => paletteMocks.params,
  useRouter: () => ({ push: paletteMocks.push, replace: paletteMocks.replace }),
}));
vi.mock("@/providers/UsernameProvider", () => ({
  useUsername: () => ({ friend: library.friend, isHydrated: true }),
}));
vi.mock("@/hooks/useLibraryEmpty", () => ({ useLibraryEmpty: () => library.emptiness }));
vi.mock("@/components/onboarding/EmptyLibrary", () => ({
  default: () => <div data-testid="empty-library">empty library</div>,
}));
vi.mock("@/hooks/useGenreTaxonomyQuery", () => ({ useGenreTaxonomyQuery: () => ({ genres: [] }) }));
vi.mock("@/components/AlbumSearchResults", () => ({ default: () => <div>results</div> }));
vi.mock("@/components/FilterChips", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/FilterChips")>()),
  default: ({
    chips,
    onToggle,
    onClearAll,
  }: {
    chips: { key: string; label: string }[];
    onToggle: (key: string) => void;
    onClearAll?: () => void;
  }) => (
    <div data-testid="chips">
      {chips.map((chip) => (
        <button key={chip.key} onClick={() => onToggle(chip.key)}>
          {`chip:${chip.label}`}
        </button>
      ))}
      {onClearAll && <button onClick={onClearAll}>clear all chips</button>}
    </div>
  ),
}));
vi.mock("@/components/GenreFilter", () => ({
  default: () => null,
  IncludeSimilarToggle: () => null,
  SelectedGenreTags: () => null,
  INCLUDE_SIMILAR_CHIP_KEY: "include-similar",
  addedGenreChips: () => [],
  genreFilterChips: () => [],
  genreSlugFromChipKey: () => null,
  includeSimilarChips: () => [],
  similarGenreIdFromChipKey: () => null,
}));

// The phone modal, reduced to its ownership and reset controls (always mounted here).
vi.mock("@/components/AlbumFiltersModal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/AlbumFiltersModal")>()),
  default: ({
    onToggleOwnership,
    onReset,
  }: {
    onToggleOwnership?: (o: "owned" | "wanted" | "passed") => void;
    onReset: () => void;
  }) => (
    <div>
      <button onClick={() => onToggleOwnership?.("passed")}>toggle passed</button>
      <button onClick={() => onToggleOwnership?.("owned")}>toggle owned</button>
      <button onClick={onReset}>reset filters</button>
    </div>
  ),
}));

import AlbumsPage from "./page";

beforeEach(() => {
  library.emptiness = "ready";
  library.friend = { id: 7 };
});

describe("AlbumsPage empty library (#1246)", () => {
  it("shows the empty state, not results or a spinner, for a library with nothing in it", async () => {
    library.emptiness = "empty";
    renderWithProviders(<AlbumsPage />);
    expect(await screen.findByTestId("empty-library")).toBeTruthy();
    expect(screen.queryByText("results")).toBeNull();
    expect(document.querySelector(".chakra-spinner")).toBeNull();
    // The header stays, so the page still reads as Albums.
    expect(screen.getByRole("heading", { level: 1, name: "Albums" })).toBeTruthy();
  });

  it("shows it when no library is selected yet", async () => {
    library.emptiness = "empty";
    library.friend = null;
    renderWithProviders(<AlbumsPage />);
    expect(await screen.findByTestId("empty-library")).toBeTruthy();
  });

  it("still shows a spinner while the library is loading", async () => {
    library.emptiness = "loading";
    renderWithProviders(<AlbumsPage />);
    await screen.findByRole("heading", { level: 1, name: "Albums" });
    expect(document.querySelector(".chakra-spinner")).toBeTruthy();
    expect(screen.queryByTestId("empty-library")).toBeNull();
    expect(screen.queryByText("results")).toBeNull();
  });

  it("shows the results, not the empty state, for a library with albums", async () => {
    renderWithProviders(<AlbumsPage />);
    expect(await screen.findByText("results")).toBeTruthy();
    expect(screen.queryByTestId("empty-library")).toBeNull();
  });
});

describe("AlbumsPage", () => {
  it("titles the page through the shared header", async () => {
    renderWithProviders(<AlbumsPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Albums" })).toBeTruthy();
    expect(screen.getByText("results")).toBeTruthy();
  });
});

it("scoped album search preserves sort and filters", async () => {
  const { user } = renderWithProviders(
    <CommandPaletteProvider>
      <AlbumsPage />
      <PaletteScopeControls />
    </CommandPaletteProvider>,
  );
  await user.click(screen.getByText("Run scoped search"));
  const url = new URL(paletteMocks.push.mock.calls.at(-1)![0], "http://localhost");
  expect(url.pathname).toBe("/albums");
  expect(url.searchParams.get("q")).toBe("dusty");
  expect(url.searchParams.get("sort")).toBe("year_desc");
  expect(url.searchParams.getAll("genre")).toEqual(["cumbia", "salsa"]);
  expect(url.searchParams.get("artist")).toBe("mirlos");
  expect(url.searchParams.get("missing_audio")).toBe("1");
});

describe("AlbumsPage search through the palette (#1419)", () => {
  const initial = paletteMocks.params;
  const lastReplace = () =>
    new URL(paletteMocks.replace.mock.calls.at(-1)![0], "http://localhost").searchParams;

  beforeEach(() => paletteMocks.replace.mockReset());
  afterEach(() => {
    paletteMocks.params = initial;
  });

  it("shows ?q= as the first chip, which clears only the query", async () => {
    paletteMocks.params = new URLSearchParams("q=dub&missing_audio=1");
    const { user } = renderWithProviders(
      <CommandPaletteProvider>
        <AlbumsPage />
        <PaletteScopeControls />
      </CommandPaletteProvider>,
    );
    const chips = (await screen.findByTestId("chips")).querySelectorAll("button");
    expect(chips[0].textContent).toBe("chip:Search: dub");
    expect(screen.getByTestId("palette-scope-query").textContent).toBe("dub");
    await user.click(chips[0]);
    expect(lastReplace().has("q")).toBe(false);
    expect(lastReplace().get("missing_audio")).toBe("1");
  });

  it("clears the query with the filters from Clear all", async () => {
    paletteMocks.params = new URLSearchParams("q=dub&sort=year_desc");
    const { user } = renderWithProviders(<AlbumsPage />);
    await user.click(await screen.findByText("clear all chips"));
    expect(lastReplace().has("q")).toBe(false);
    expect(lastReplace().get("sort")).toBe("year_desc");
  });

  it("offers Clear all for a query alone", async () => {
    paletteMocks.params = new URLSearchParams("q=dub");
    renderWithProviders(<AlbumsPage />);
    expect(await screen.findByText("clear all chips")).toBeTruthy();
  });

  it("has no Clear all without a query or filters", async () => {
    paletteMocks.params = new URLSearchParams("");
    renderWithProviders(<AlbumsPage />);
    await screen.findByTestId("chips");
    expect(screen.queryByText("clear all chips")).toBeNull();
  });
});

describe("AlbumsPage ownership filter (#1384)", () => {
  const initial = paletteMocks.params;
  const lastReplace = () =>
    new URL(paletteMocks.replace.mock.calls.at(-1)![0], "http://localhost").searchParams;

  beforeEach(() => paletteMocks.replace.mockReset());
  afterEach(() => {
    paletteMocks.params = initial;
  });

  it("shows no chip for the default, owned and wanted", async () => {
    renderWithProviders(<AlbumsPage />);
    await screen.findByTestId("chips");
    expect(screen.queryByText(/^chip:(Owned|Wanted|All)/)).toBeNull();
  });

  it("names a chosen ownership in a chip that resets it, and keeps it on a new search", async () => {
    paletteMocks.params = new URLSearchParams("ownership=wanted,passed&missing_audio=1");
    const { user } = renderWithProviders(
      <CommandPaletteProvider>
        <AlbumsPage />
        <PaletteScopeControls />
      </CommandPaletteProvider>,
    );
    await user.click(await screen.findByText("chip:Wanted + passed"));
    expect(lastReplace().has("ownership")).toBe(false);
    expect(lastReplace().get("missing_audio")).toBe("1");

    await user.click(screen.getByText("Run scoped search"));
    const url = new URL(paletteMocks.push.mock.calls.at(-1)![0], "http://localhost");
    expect(url.searchParams.get("ownership")).toBe("wanted,passed");
  });

  it("toggles ownership from the filters and clears it with the rest", async () => {
    paletteMocks.params = new URLSearchParams("ownership=owned,wanted,passed");
    const { user } = renderWithProviders(<AlbumsPage />);
    expect(await screen.findByText("chip:All ownership")).toBeTruthy();
    await user.click(screen.getByText("toggle passed"));
    expect(lastReplace().has("ownership")).toBe(false);
    await user.click(screen.getByText("toggle owned"));
    expect(lastReplace().get("ownership")).toBe("wanted,passed");
    await user.click(screen.getByText("reset filters"));
    expect(lastReplace().has("ownership")).toBe(false);
  });
});
