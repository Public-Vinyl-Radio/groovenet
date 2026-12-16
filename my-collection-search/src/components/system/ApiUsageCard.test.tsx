// @vitest-environment jsdom
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { emptyUsage, usageFixture } from "@/stories/fixtures/apiUsage";
const api = vi.hoisted(() => ({ fetchApiUsage: vi.fn() }));
vi.mock("@/services/internalApi/usage", () => api);
import ApiUsageCard, { formatCost } from "./ApiUsageCard";

const full = () => ({
  day: usageFixture({ groupBy: "provider", granularity: "hour", today: false }),
  month: usageFixture({ groupBy: "provider", granularity: "day", today: false }),
  ops: usageFixture({ groupBy: "op", granularity: "day", today: false }),
  quotaDay: usageFixture({ groupBy: "op", granularity: "hour", today: true }),
});

beforeEach(() => vi.resetAllMocks());

it("formats cost", () => {
  expect(formatCost(0)).toBe("—");
  expect(formatCost(0.0412)).toBe("$0.0412");
  expect(formatCost(12.345)).toBe("$12.35");
});

it("shows a spinner while loading", () => {
  api.fetchApiUsage.mockReturnValue(new Promise(() => {}));
  renderWithProviders(<ApiUsageCard />);
  expect(screen.getByLabelText("Loading API usage")).toBeTruthy();
});

it("shows the error message", async () => {
  api.fetchApiUsage.mockRejectedValue(new Error("Failed to read usage"));
  renderWithProviders(<ApiUsageCard />);
  expect((await screen.findByRole("alert")).textContent).toBe("Failed to read usage");
});

it("explains itself on a new install", async () => {
  api.fetchApiUsage.mockResolvedValue({
    day: emptyUsage("provider", "hour"),
    month: emptyUsage("provider", "day"),
    ops: emptyUsage("op", "day"),
    quotaDay: emptyUsage("op", "hour"),
  });
  renderWithProviders(<ApiUsageCard />);
  expect(await screen.findByText(/No outside calls recorded yet/)).toBeTruthy();
});

it("shows providers, headroom, YouTube quota and AI spend", async () => {
  api.fetchApiUsage.mockResolvedValue(full());
  renderWithProviders(<ApiUsageCard />);
  const day = await screen.findByRole("table", { name: "LAST 24 HOURS" });
  const discogs = within(day).getByText("discogs").closest("tr") as HTMLElement;
  expect(discogs.textContent).toContain("320");
  expect(discogs.textContent).toContain("1.3%");
  expect(discogs.textContent).toContain("500 ms");
  expect(screen.getByRole("table", { name: "LAST 30 DAYS" })).toBeTruthy();
  expect(screen.getByText(/38 requests/)).toBeTruthy();
  expect(screen.getByText(/YouTube quota today/).textContent).toContain("1,230 of 10,000");
  const ai = screen.getByRole("table", { name: "AI, LAST 30 DAYS" });
  expect(within(ai).getByText("$0.8300")).toBeTruthy();
  expect(within(ai).getByText("120,000")).toBeTruthy();
  const features = screen.getByRole("table", { name: "AI BY FEATURE" });
  expect(within(features).getByText("album.enrich")).toBeTruthy();
});

it("says so when a window has no calls and hides AI/quota extras", async () => {
  const s = full();
  api.fetchApiUsage.mockResolvedValue({
    ...s,
    day: emptyUsage("provider", "hour"),
    month: {
      ...s.month,
      rows: s.month.rows.filter((r) => r.key === "apple_music"),
    },
    quotaDay: emptyUsage("op", "hour"),
  });
  renderWithProviders(<ApiUsageCard />);
  expect(await screen.findByText("No calls.")).toBeTruthy();
  expect(screen.queryByText(/YouTube quota/)).toBeNull();
  expect(screen.queryByText(/Discogs rate limit/)).toBeNull();
  expect(screen.queryByRole("table", { name: "AI, LAST 30 DAYS" })).toBeNull();
});
