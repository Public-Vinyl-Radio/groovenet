import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMarketplaceStats, getPriceSuggestions } from "../discogsApiClient";
import { addTelemetrySink, type TelemetryEvent } from "@/server/telemetry/outbound";

// Real `http` and `outboundFetch` over a fake `fetch`: nothing reaches Discogs (#1558).
describe("marketplace telemetry (#1558)", () => {
  let events: TelemetryEvent[];
  let off: () => void;
  const reply = (status: number) =>
    vi.fn(async () => new Response(JSON.stringify({ message: "nope" }), { status }));

  beforeEach(() => {
    events = [];
    off = addTelemetrySink((e) => events.push(e));
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    off();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("stats 404: null, recorded as not_found on marketplace.stats", async () => {
    vi.stubGlobal("fetch", reply(404));
    await expect(getMarketplaceStats("1")).resolves.toBeNull();
    expect(events).toMatchObject([
      { op: "marketplace.stats", status: 404, outcome: "not_found", level: "info" },
    ]);
  });

  it("price suggestions 404: null, recorded as not_found on marketplace.price_suggestions", async () => {
    vi.stubGlobal("fetch", reply(404));
    await expect(getPriceSuggestions("1")).resolves.toBeNull();
    expect(events).toMatchObject([
      { op: "marketplace.price_suggestions", status: 404, outcome: "not_found" },
    ]);
  });

  it("stats 401 is still an error", async () => {
    vi.stubGlobal("fetch", reply(401));
    await expect(getMarketplaceStats("1")).rejects.toMatchObject({ status: 401 });
    expect(events).toMatchObject([{ op: "marketplace.stats", outcome: "error", level: "error" }]);
  });

  it("a 429 is rate_limited and is retried", async () => {
    vi.stubGlobal("fetch", reply(429));
    const sleep = vi.fn(async () => {});
    await expect(getPriceSuggestions("1", { sleep })).rejects.toMatchObject({ status: 429 });
    expect(events.length).toBeGreaterThan(1);
    expect(events.every((e) => e.outcome === "rate_limited")).toBe(true);
  });
});
