// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { day, pick, response } from "@/stories/fixtures/albumOfTheDay";
import { renderWithProviders } from "@/test/renderWithProviders";
import PicksContent from "./PicksContent";
import { buildPicksScreen } from "./picksScreen";

const render = (data: ReturnType<typeof response>, onOpen = vi.fn(), date?: string) => {
  renderWithProviders(<PicksContent screen={buildPicksScreen(data, date)} onOpen={onOpen} />);
  return onOpen;
};

describe("PicksContent (#1644)", () => {
  it("shows each card's identifier, side chip, reason and Played state", () => {
    render(
      response([
        day("2026-12-23", [
          pick(1, {
            library_identifier: "LP-0142",
            sides: ["C", "D"],
            hit_at: "2026-12-23T20:00:00Z",
          }),
          pick(2, { library_identifier: null }),
          pick(3, { library_identifier: "LP-0007", sides: ["B"] }),
        ]),
      ]),
    );
    const cards = screen.getAllByTestId("pick-card");
    expect(cards).toHaveLength(3);
    expect(within(cards[0]).getByTestId("pick-identifier").textContent).toBe("LP-0142");
    expect(within(cards[0]).getByText("Sides C–D")).toBeTruthy();
    expect(within(cards[0]).getByText("Played ✓")).toBeTruthy();
    expect(within(cards[0]).getByText("Reason 1")).toBeTruthy();
    expect(within(cards[1]).getByTestId("pick-no-id").textContent).toMatch(/^No ID/);
    expect(within(cards[1]).getByText("Whole record")).toBeTruthy();
    expect(within(cards[1]).queryByText("Played ✓")).toBeNull();
    expect(within(cards[2]).getByText("Side B")).toBeTruthy();
    expect(cards[0].getAttribute("href")).toBe("/albums/r1?friend_id=6");
    expect(screen.getByRole("heading", { name: /Today’s picks/i })).toBeTruthy();
  });

  it("names the engine only when the install shows it", () => {
    render(
      response([day("2026-12-23", [pick(1, { engine_label: "Rediscovery" })])], {
        show_engine: true,
      }),
    );
    expect(screen.getByText("Rediscovery")).toBeTruthy();
  });

  it("reports the open with the card's day and slot", async () => {
    const onOpen = render(response([day("2026-12-23", [pick(1), pick(2)])]));
    const { default: userEvent } = await import("@testing-library/user-event");
    const cards = screen.getAllByTestId("pick-card");
    cards.forEach((c) => c.addEventListener("click", (e) => e.preventDefault()));
    await userEvent.setup().click(cards[1]);
    expect(onOpen).toHaveBeenCalledWith("2026-12-23", expect.objectContaining({ slot: 2 }));
  });

  it("lists the last 7 days with whether any pick was played", async () => {
    const onOpen = render(
      response([
        day("2026-12-23", [pick(1)]),
        day("2026-12-22", [
          pick(1, { hit_at: "2026-12-22T20:00:00Z", library_identifier: "LP-1" }),
          pick(2),
        ]),
        day("2026-12-21", [pick(1)]),
      ]),
    );
    const days = screen.getAllByTestId("picks-history-day");
    expect(days).toHaveLength(2);
    expect(within(days[0]).getByText("Tue, Dec 22")).toBeTruthy();
    expect(within(days[0]).getByTestId("picks-history-summary").textContent).toBe("1 of 2 played");
    expect(within(days[1]).getByTestId("picks-history-summary").textContent).toBe("None played");
    expect(within(days[0]).getByTestId("pick-identifier").textContent).toBe("LP-1");
    const { default: userEvent } = await import("@testing-library/user-event");
    const link = within(days[0]).getAllByRole("link")[1];
    link.addEventListener("click", (e) => e.preventDefault());
    await userEvent.setup().click(link);
    expect(onOpen).toHaveBeenCalledWith("2026-12-22", expect.objectContaining({ slot: 2 }));
  });

  it("before the push shows yesterday under a notice with the push time", () => {
    render(response([day("2026-12-22", [pick(1)])]));
    expect(screen.getByRole("status").textContent).toBe("Today’s picks arrive at 7:00.");
    expect(screen.getByRole("heading", { name: /Picks for Tue, Dec 22/ })).toBeTruthy();
  });

  it("links the off state to the notification settings", () => {
    render(response([], { enabled: false }));
    const link = screen.getByRole("link", { name: /Notification settings/ });
    expect(link.getAttribute("href")).toBe("/settings/notifications");
    expect(screen.queryByTestId("pick-card")).toBeNull();
  });

  it("says plainly when there was nothing to pick, and for an unknown date", () => {
    render(response([day("2026-12-23", [])]));
    expect(screen.getByRole("status").textContent).toMatch(/^No records to pick from/);
    expect(screen.queryByTestId("pick-card")).toBeNull();
  });

  it("says so for a date with no picks", () => {
    render(response([day("2026-12-23", [pick(1)])]), vi.fn(), "2026-12-01");
    expect(screen.getByRole("status").textContent).toBe("No picks for 2026-12-01.");
  });
});
