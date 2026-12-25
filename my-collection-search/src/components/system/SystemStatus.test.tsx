// @vitest-environment jsdom
import React from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
const api = vi.hoisted(() => ({
  fetchStatusInfo: vi.fn(),
  fetchVersionInfo: vi.fn(),
  fetchUpdateInfo: vi.fn(),
}));
vi.mock("@/services/internalApi/system", () => api);
import SystemStatus from "./SystemStatus";
beforeEach(() => {
  vi.resetAllMocks();
  api.fetchVersionInfo.mockResolvedValue({
    version: "1.2.3",
    gitSha: "abc123",
    builtAt: "2026-10-01T00:00:00Z",
    nodeEnv: "production",
  });
  api.fetchStatusInfo.mockResolvedValue({
    services: [
      { service: "app", status: "up", latencyMs: 0, detail: "Healthy" },
      { service: "redis", status: "down", latencyMs: 4, detail: "Connection refused" },
      { service: "essentia", status: "unknown", latencyMs: null },
    ],
  });
  api.fetchUpdateInfo.mockResolvedValue({ comparable: true, updateAvailable: false, error: null });
});
it("shows services, counts, timings, build and links", async () => {
  renderWithProviders(<SystemStatus />);
  expect(await screen.findByText("1 OF 3 SERVICES UP")).toBeTruthy();
  expect(screen.getByText("0 MS")).toBeTruthy();
  expect(screen.queryByText("4 MS")).toBeNull();
  expect(screen.getByText("Connection refused")).toBeTruthy();
  expect(screen.getByText("down")).toBeTruthy();
  expect(await screen.findByText("1.2.3")).toBeTruthy();
  expect(screen.getByRole("heading", { level: 3, name: "BUILD", hidden: true })).toBeTruthy();
  expect(screen.getByRole("link", { name: "abc123", hidden: true }).getAttribute("href")).toContain(
    "/commit/abc123",
  );
  expect(screen.getByText("Up to date")).toBeTruthy();
});
it.each([
  [
    { updateAvailable: true, latest: "2.0", releaseUrl: "https://example.com/release" },
    "2.0 available",
  ],
  [{ updateAvailable: true, latest: "2.0", releaseUrl: null }, "2.0 available"],
  [{ comparable: false }, "n/a (dev build)"],
  [{ error: "Unavailable" }, "Unavailable"],
])("reports the update state %j", async (patch, label) => {
  api.fetchUpdateInfo.mockResolvedValue({
    comparable: true,
    updateAvailable: false,
    error: null,
    ...patch,
  });
  renderWithProviders(<SystemStatus />);
  expect(await screen.findByText(label)).toBeTruthy();
  if ("releaseUrl" in patch && patch.releaseUrl)
    expect(screen.getByRole("link", { name: label, hidden: true }).getAttribute("href")).toBe(
      patch.releaseUrl,
    );
});
it("uses fallbacks for missing build values and absent update data", async () => {
  api.fetchVersionInfo.mockResolvedValue({
    version: null,
    gitSha: null,
    builtAt: null,
    nodeEnv: null,
  });
  api.fetchStatusInfo.mockResolvedValue({
    services: [{ service: "app", status: "up", latencyMs: null }],
  });
  api.fetchUpdateInfo.mockReturnValue(new Promise(() => {}));
  renderWithProviders(<SystemStatus />);
  expect(await screen.findByText("app")).toBeTruthy();
  expect(screen.getAllByText("—").length).toBeGreaterThan(3);
});
it("reports service and version request failures", async () => {
  api.fetchVersionInfo.mockRejectedValue(new Error("Version unavailable"));
  api.fetchStatusInfo.mockRejectedValue(new Error("Health unavailable"));
  renderWithProviders(<SystemStatus />);
  expect(await screen.findByText("Version unavailable")).toBeTruthy();
  expect(await screen.findByText("Health unavailable")).toBeTruthy();
});

it("shows no wrapper row when none is reported", async () => {
  renderWithProviders(<SystemStatus />);
  await screen.findByText("1 OF 3 SERVICES UP");
  expect(screen.queryByLabelText("Wrapper session")).toBeNull();
});
it.each([
  ["signed_in", "signed in", null],
  ["signed_out", "signed out", "just wrapper-login"],
  ["unreachable", "unreachable", "wrapper is running"],
  ["unknown", "not reporting", "stopped reporting"],
])("shows the %s wrapper session", async (state, label, hint) => {
  api.fetchStatusInfo.mockResolvedValue({
    services: [],
    wrapper: { state, checked_at: "2026-12-05T20:00:00.000Z" },
  });
  renderWithProviders(<SystemStatus />);
  const row = await screen.findByLabelText("Wrapper session");
  expect(row.textContent).toContain(label);
  expect(row.textContent).toContain("Last checked");
  if (hint) expect(row.textContent).toContain(hint);
  else expect(row.textContent).not.toContain("AAC");
});
it("shows a wrapper session that has never been checked without a time", async () => {
  api.fetchStatusInfo.mockResolvedValue({ services: [], wrapper: { state: "unknown" } });
  renderWithProviders(<SystemStatus />);
  const row = await screen.findByLabelText("Wrapper session");
  expect(row.textContent).not.toContain("Last checked");
});

const provider = (overrides: object = {}) => ({
  id: "apple-music",
  name: "Apple Music",
  version: "1.0.0",
  kind: "fetch",
  contract: 1,
  enabled: true,
  state: "ok",
  routable: true,
  health: { state: "ok" },
  first_seen_at: "2026-12-24T00:00:00.000Z",
  last_heartbeat_at: "2026-12-24T12:00:00.000Z",
  heartbeat_age_seconds: 12,
  queue_depth: 3,
  ...overrides,
});

it("shows no provider section when none has registered (#1676)", async () => {
  api.fetchStatusInfo.mockResolvedValue({ services: [], providers: [] });
  renderWithProviders(<SystemStatus />);
  await screen.findByText("0 OF 0 SERVICES UP");
  expect(screen.queryByLabelText("Download providers")).toBeNull();
});
it("lists each download provider with state, heartbeat, queue and checks (#1676)", async () => {
  api.fetchStatusInfo.mockResolvedValue({
    services: [],
    providers: [
      provider({
        health: {
          state: "ok",
          checks: [
            { id: "session", label: "Session", state: "signed_out", checked_at: "2026-12-24" },
          ],
        },
      }),
      provider({
        id: "yt-dlp",
        name: "yt-dlp",
        state: "down",
        routable: false,
        enabled: false,
        detail: "No heartbeat for 200 s",
        heartbeat_age_seconds: 200,
      }),
    ],
    // The old field is still sent; a provider that reports the session replaces its card.
    wrapper: { state: "signed_out" },
  });
  renderWithProviders(<SystemStatus />);
  const section = await screen.findByLabelText("Download providers");
  expect(section.textContent).toContain("Apple Music");
  expect(section.textContent).toContain("Session: signed out");
  expect(section.textContent).toContain("Heartbeat 12 s ago · queue 3");
  expect(section.textContent).toContain("No heartbeat for 200 s");
  expect(section.textContent).toContain("disabled · not routed");
  expect(screen.queryByLabelText("Wrapper session")).toBeNull();
});
it("keeps the wrapper card when no provider reports the session (#1676)", async () => {
  api.fetchStatusInfo.mockResolvedValue({
    services: [],
    providers: [provider()],
    wrapper: { state: "signed_in" },
  });
  renderWithProviders(<SystemStatus />);
  expect(await screen.findByLabelText("Wrapper session")).toBeTruthy();
});
