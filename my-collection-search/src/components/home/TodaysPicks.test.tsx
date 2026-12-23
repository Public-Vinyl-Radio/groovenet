// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { day, pick, response } from "@/stories/fixtures/albumOfTheDay";
import { renderWithProviders } from "@/test/renderWithProviders";

const state = vi.hoisted(() => ({ picks: null as unknown, open: vi.fn(), query: vi.fn() }));
vi.mock("@/hooks/useAlbumOfTheDayQuery", () => ({
  useAlbumOfTheDayQuery: (...args: unknown[]) => {
    state.query(...args);
    return { picks: state.picks };
  },
  useOpenAlbumOfTheDayPick: () => state.open,
}));

import TodaysPicks from "./TodaysPicks";

beforeEach(() => {
  state.open.mockClear();
  state.query.mockClear();
});

describe("TodaysPicks (#1644)", () => {
  it("shows the three picks with their IDs and links to the full screen", () => {
    state.picks = response([
      day("2026-12-23", [
        pick(1, { library_identifier: "LP-0142", sides: ["C", "D"] }),
        pick(2),
        pick(3, { hit_at: "2026-12-23T20:00:00Z" }),
      ]),
    ]);
    renderWithProviders(<TodaysPicks enabled />);
    const card = screen.getByRole("region", { name: /Today’s picks/i });
    expect(within(card).getAllByTestId("pick-card")).toHaveLength(3);
    expect(within(card).getByTestId("pick-identifier").textContent).toBe("LP-0142");
    expect(within(card).getByText("Played ✓")).toBeTruthy();
    expect(within(card).getByRole("link", { name: /All/ }).getAttribute("href")).toBe(
      "/albums/of-the-day",
    );
    expect(state.query).toHaveBeenCalledWith({ days: 2 }, { enabled: true });
  });

  it("reports an open once per pick", async () => {
    state.picks = response([day("2026-12-23", [pick(1)])]);
    renderWithProviders(<TodaysPicks enabled />);
    const link = screen.getByTestId("pick-card");
    link.addEventListener("click", (e) => e.preventDefault());
    const user = userEvent.setup();
    await user.click(link);
    await user.click(link);
    expect(state.open).toHaveBeenCalledTimes(1);
    expect(state.open).toHaveBeenCalledWith({ date: "2026-12-23", slot: 1 });
  });

  it("before the push time shows yesterday and when today arrives", () => {
    state.picks = response([day("2026-12-22", [pick(1)])]);
    renderWithProviders(<TodaysPicks enabled />);
    expect(screen.getByRole("status").textContent).toBe("Today’s picks arrive at 7:00.");
    expect(screen.getByText("Tue, Dec 22")).toBeTruthy();
    expect(screen.getAllByTestId("pick-card")).toHaveLength(1);
  });

  it("shows only the notice before the first push", () => {
    state.picks = response([]);
    renderWithProviders(<TodaysPicks enabled />);
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByTestId("pick-card")).toBeNull();
  });

  it("renders nothing while loading, or with the category off and no picks", () => {
    state.picks = null;
    const { container, rerender } = renderWithProviders(<TodaysPicks enabled />);
    expect(container.querySelector("[data-slot='todays-picks']")).toBeNull();
    state.picks = response([], { enabled: false });
    rerender(<TodaysPicks enabled />);
    expect(container.querySelector("[data-slot='todays-picks']")).toBeNull();
  });

  it("says plainly when there was nothing to pick", () => {
    state.picks = response([day("2026-12-23", [])]);
    renderWithProviders(<TodaysPicks enabled />);
    expect(screen.getByRole("status").textContent).toMatch(/^No records to pick from/);
  });
});
