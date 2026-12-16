import { expect, it, vi } from "vitest";
import { http } from "@/services/http";
import { fetchApiUsage } from "./usage";
vi.mock("@/services/http", () => ({ http: vi.fn() }));

it("reads 24 hours, 30 days by provider and op, and the Pacific quota day", async () => {
  vi.mocked(http).mockImplementation(async (url) => ({ url }) as never);
  const snapshot = await fetchApiUsage(new Date("2026-12-16T12:00:00Z"));
  const urls = vi.mocked(http).mock.calls.map(([url]) => decodeURIComponent(String(url)));
  expect(urls).toEqual([
    "/api/telemetry/usage?from=2026-12-15T12:00:00.000Z&to=2026-12-16T12:00:00.000Z&groupBy=provider&granularity=hour",
    "/api/telemetry/usage?from=2026-11-16T12:00:00.000Z&to=2026-12-16T12:00:00.000Z&groupBy=provider&granularity=day",
    "/api/telemetry/usage?from=2026-11-16T12:00:00.000Z&to=2026-12-16T12:00:00.000Z&groupBy=provider_op&granularity=day",
    "/api/telemetry/usage?from=2026-12-16T08:00:00.000Z&to=2026-12-16T12:00:00.000Z&groupBy=op&granularity=hour",
  ]);
  expect(Object.keys(snapshot)).toEqual(["day", "month", "ops", "quotaDay"]);
});

it("defaults to the current time", async () => {
  vi.mocked(http).mockResolvedValue({} as never);
  await fetchApiUsage();
  expect(http).toHaveBeenCalledTimes(4);
});
