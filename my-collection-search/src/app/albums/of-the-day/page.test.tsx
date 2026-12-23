// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { day, pick, response } from "@/stories/fixtures/albumOfTheDay";
import { renderWithProviders } from "@/test/renderWithProviders";

const state = vi.hoisted(() => ({
  search: "",
  query: { picks: null, isPending: true, error: null, refetch: vi.fn() } as Record<string, unknown>,
  asked: vi.fn(),
  open: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  usePathname: () => "/albums/of-the-day",
}));
vi.mock("@/hooks/useAlbumOfTheDayQuery", () => ({
  useAlbumOfTheDayQuery: (params: unknown) => {
    state.asked(params);
    return state.query;
  },
  useOpenAlbumOfTheDayPick: () => state.open,
}));

import AlbumOfTheDayPage from "./page";
import AlbumOfTheDayLayout, { metadata } from "./layout";

beforeEach(() => {
  state.search = "";
  state.asked.mockClear();
  state.open.mockClear();
  state.query = { picks: null, isPending: true, error: null, refetch: vi.fn() };
});

describe("/albums/of-the-day (#1644)", () => {
  it("has its own title and passes the page through", () => {
    expect(metadata.title).toBe("Today’s picks");
    expect(AlbumOfTheDayLayout({ children: "x" })).toBe("x");
  });

  it("shows a spinner while the picks load, asking for the week up to today", () => {
    renderWithProviders(<AlbumOfTheDayPage />);
    expect(screen.getByLabelText("Loading today’s picks")).toBeTruthy();
    expect(state.asked).toHaveBeenCalledWith({ date: undefined, days: 8 });
  });

  it("shows the cards and reports an open once", async () => {
    state.query = {
      picks: response([day("2026-12-23", [pick(1, { library_identifier: "LP-0142" })])]),
      isPending: false,
      error: null,
      refetch: vi.fn(),
    };
    renderWithProviders(<AlbumOfTheDayPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Today’s picks" })).toBeTruthy();
    const link = screen.getByTestId("pick-card");
    link.addEventListener("click", (e) => e.preventDefault());
    const user = userEvent.setup();
    await user.click(link);
    await user.click(link);
    expect(state.open).toHaveBeenCalledTimes(1);
    expect(state.open).toHaveBeenCalledWith({ date: "2026-12-23", slot: 1 });
  });

  it("opens the day a banner names, and ignores a malformed date", () => {
    state.search = "date=2026-12-21";
    state.query = {
      picks: response([day("2026-12-21", [pick(1, { title: "Then" })])]),
      isPending: false,
      error: null,
      refetch: vi.fn(),
    };
    const first = renderWithProviders(<AlbumOfTheDayPage />);
    expect(state.asked).toHaveBeenCalledWith({ date: "2026-12-21", days: 8 });
    expect(screen.getByText("Then")).toBeTruthy();
    first.unmount();
    state.search = "date=yesterday";
    renderWithProviders(<AlbumOfTheDayPage />);
    expect(state.asked).toHaveBeenLastCalledWith({ date: undefined, days: 8 });
  });

  it("says when it could not load, and tries again", async () => {
    const refetch = vi.fn();
    state.query = { picks: null, isPending: false, error: new Error("boom"), refetch };
    renderWithProviders(<AlbumOfTheDayPage />);
    expect(screen.getByRole("alert").textContent).toContain("boom");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalled();
  });
});
