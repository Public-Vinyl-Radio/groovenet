// @vitest-environment jsdom
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { emptyUsage, usageFixture } from "@/stories/fixtures/apiUsage";
const api = vi.hoisted(() => ({ fetchApiUsage: vi.fn() }));
vi.mock("@/services/internalApi/usage", () => api);
import ApiUsageCard, { formatCost, formatTokensOut } from "./ApiUsageCard";

const full = () => ({
  day: usageFixture({ groupBy: "provider", granularity: "hour", today: false }),
  month: usageFixture({ groupBy: "provider", granularity: "day", today: false }),
  ops: usageFixture({ groupBy: "provider_op", granularity: "day", today: false }),
  quotaDay: usageFixture({ groupBy: "op", granularity: "hour", today: true }),
});

beforeEach(() => vi.resetAllMocks());

it("formats cost", () => {
  expect(formatCost(0)).toBe("—");
  expect(formatCost(0.000019)).toBe("$0.000019");
  expect(formatCost(0.0123456)).toBe("$0.01");
  expect(formatCost(0.0041)).toBe("$0.0041");
  expect(formatCost(0.0412)).toBe("$0.04");
  expect(formatCost(12.345)).toBe("$12.35");
});

it("shows a dash for tokens out of zero", () => {
  expect(formatTokensOut(0)).toBe("—");
  expect(formatTokensOut(1200)).toBe("1,200");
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

it("merges the windows into one table and nests AI features under providers", async () => {
  api.fetchApiUsage.mockResolvedValue(full());
  renderWithProviders(<ApiUsageCard />);
  const calls = await screen.findByRole("table", { name: "Outside calls" });
  expect(screen.getAllByRole("table", { name: /24 hours|30 days/i })).toHaveLength(1);
  expect(within(calls).getByText("Last 24 hours")).toBeTruthy();
  expect(within(calls).getByText("Last 30 days")).toBeTruthy();
  const discogs = within(calls).getByText("discogs").closest("tr") as HTMLElement;
  expect(discogs.textContent).toContain("320");
  expect(discogs.textContent).toContain("1.3%");
  expect(discogs.textContent).toContain("5,400");
  expect(discogs.textContent).toContain("500 ms");
  // No calls in the last 24 hours: dashes in the 24 h columns.
  const youtube = within(calls).getByText("youtube").closest("tr") as HTMLElement;
  expect(within(youtube).getAllByText("—")).toHaveLength(2);
  // Sorted by 30-day calls.
  const names = within(calls)
    .getAllByRole("row")
    .slice(2)
    .map((r) => r.querySelector("td")?.textContent);
  expect(names[0]).toBe("discogs");
  expect(screen.getByText(/38 requests/)).toBeTruthy();
  expect(screen.getByText(/YouTube quota today/).textContent).toContain("1,230 of 10,000");
  const ai = screen.getByRole("table", { name: "AI, last 30 days" });
  expect(within(ai).getByText("$0.000019")).toBeTruthy();
  expect(within(ai).getAllByText("120,000").length).toBeGreaterThan(0);
  const openai = within(ai).getByText("openai").closest("tr") as HTMLElement;
  expect(openai.textContent).toContain("$0.83");
  expect(within(ai).getByText("embedding").closest("tr")?.textContent).toContain("—");
});

it("hides the quota box when there is nothing in it", async () => {
  const s = full();
  api.fetchApiUsage.mockResolvedValue({
    ...s,
    day: usageFixture({ groupBy: "provider", granularity: "hour", today: false, shape: "single" }),
    month: usageFixture({ groupBy: "provider", granularity: "day", today: false, shape: "single" }),
    quotaDay: emptyUsage("op", "hour"),
  });
  renderWithProviders(<ApiUsageCard />);
  expect(await screen.findByText(/Discogs rate limit/)).toBeTruthy();
  expect(screen.queryByText(/YouTube quota/)).toBeNull();
});

it("renders no quota box and no AI table without those rows", async () => {
  const s = full();
  api.fetchApiUsage.mockResolvedValue({
    ...s,
    day: emptyUsage("provider", "hour"),
    month: {
      ...s.month,
      rows: s.month.rows.filter((r) => r.key === "apple_music"),
    },
    ops: emptyUsage("provider_op", "day"),
    quotaDay: emptyUsage("op", "hour"),
  });
  renderWithProviders(<ApiUsageCard />);
  await screen.findByRole("table", { name: "Outside calls" });
  expect(screen.queryByText(/YouTube quota/)).toBeNull();
  expect(screen.queryByText(/Discogs rate limit/)).toBeNull();
  expect(screen.queryByRole("table", { name: "AI, last 30 days" })).toBeNull();
});

it("shows only the quota line when Discogs has no headroom to report", async () => {
  const s = full();
  api.fetchApiUsage.mockResolvedValue({
    ...s,
    day: usageFixture({
      groupBy: "provider",
      granularity: "hour",
      today: false,
      shape: "quota-only",
    }),
    month: usageFixture({
      groupBy: "provider",
      granularity: "day",
      today: false,
      shape: "quota-only",
    }),
    ops: emptyUsage("provider_op", "day"),
  });
  renderWithProviders(<ApiUsageCard />);
  expect(await screen.findByText(/YouTube quota today/)).toBeTruthy();
  expect(screen.queryByText(/Discogs rate limit/)).toBeNull();
});
