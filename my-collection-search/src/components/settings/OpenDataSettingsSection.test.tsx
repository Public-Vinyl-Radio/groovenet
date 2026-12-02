// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  useHousehold: vi.fn(),
  fetchOpenDataSettings: vi.fn(),
  updateOpenDataSettings: vi.fn(),
}));
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: mocks.useHousehold }));
vi.mock("@/services/internalApi/settings", () => ({
  fetchOpenDataSettings: mocks.fetchOpenDataSettings,
  updateOpenDataSettings: mocks.updateOpenDataSettings,
}));
import OpenDataSettingsSection from "./OpenDataSettingsSection";

const sites = [
  { name: "Wikipedia", host: "*.wikipedia.org", purpose: "Article summaries" },
  { name: "MusicBrainz", host: "musicbrainz.org", purpose: "Artist identifiers" },
];
const owner = (is_owner: boolean) =>
  mocks.useHousehold.mockReturnValue({ data: { current: { is_owner } } });
beforeEach(() => {
  vi.resetAllMocks();
  owner(true);
  mocks.fetchOpenDataSettings.mockResolvedValue({ enabled: false, sites });
});

describe("OpenDataSettingsSection", () => {
  it("is off by default and lists every site it contacts", async () => {
    renderWithProviders(<OpenDataSettingsSection />);
    expect(await screen.findByText("Off")).toBeTruthy();
    const list = screen.getByTestId("open-data-sites");
    expect(list.textContent).toContain("Wikipedia");
    expect(list.textContent).toContain("musicbrainz.org");
    expect(list.textContent).toContain("Bandcamp is never contacted");
  });
  it("lets the owner turn it on", async () => {
    mocks.updateOpenDataSettings.mockResolvedValue({ enabled: true, sites });
    renderWithProviders(<OpenDataSettingsSection />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Fetch from open sources/, hidden: true }),
    );
    await waitFor(() => expect(mocks.updateOpenDataSettings.mock.calls[0]?.[0]).toBe(true));
    expect(await screen.findByText("On")).toBeTruthy();
  });
  it("reports a failed save", async () => {
    mocks.updateOpenDataSettings.mockRejectedValue(new Error("Owner profile required"));
    renderWithProviders(<OpenDataSettingsSection />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Fetch from open sources/, hidden: true }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("Owner profile required");
  });
  it("is read-only for other profiles", async () => {
    owner(false);
    renderWithProviders(<OpenDataSettingsSection />);
    expect(await screen.findByText(/Only the owner profile can change this/)).toBeTruthy();
    const box = screen.getByRole("checkbox", { name: /Fetch from open sources/, hidden: true });
    expect((box as HTMLInputElement).disabled).toBe(true);
  });
  it("shows loading and load errors", async () => {
    mocks.fetchOpenDataSettings.mockRejectedValue(new Error("offline"));
    renderWithProviders(<OpenDataSettingsSection />);
    expect(screen.getByRole("status").textContent).toBe("Loading…");
    expect((await screen.findByRole("alert", {}, { timeout: 5000 })).textContent).toBe("offline");
  });
});
