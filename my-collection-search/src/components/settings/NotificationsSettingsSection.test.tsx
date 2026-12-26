// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({ fetchPrefs: vi.fn(), updatePref: vi.fn() }));
vi.mock("@/services/internalApi/settings", () => ({
  fetchNotificationPreferences: mocks.fetchPrefs,
  updateNotificationPreference: mocks.updatePref,
}));
import NotificationsSettingsSection from "./NotificationsSettingsSection";

const list = (downloads: boolean) => ({
  preferences: [
    {
      category: "download_failed",
      label: "Failed downloads",
      description: "A download failed.",
      enabled: downloads,
      default: true,
    },
    {
      category: "wantlist_price",
      label: "Wantlist price hits",
      description: "A price is at or under VG+.",
      enabled: true,
      default: true,
    },
  ],
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.fetchPrefs.mockResolvedValue(list(true));
});

describe("NotificationsSettingsSection", () => {
  it("shows a switch per category with its description", async () => {
    renderWithProviders(<NotificationsSettingsSection />);
    expect((await screen.findAllByText("Failed downloads")).length).toBeGreaterThan(0);
    expect(screen.getByText("A price is at or under VG+.")).toBeTruthy();
    expect(screen.getAllByText("On")).toHaveLength(2);
  });

  it("shows why album of the day can't deliver without a library (#1695)", async () => {
    const withNotice = list(true);
    withNotice.preferences.push({
      category: "album_of_the_day",
      label: "Album of the day",
      description: "Three records to play.",
      enabled: true,
      default: false,
      notice: "Album of the day needs a library: connect Discogs.",
    } as (typeof withNotice.preferences)[number]);
    mocks.fetchPrefs.mockResolvedValue(withNotice);
    renderWithProviders(<NotificationsSettingsSection />);
    expect(
      await screen.findByText(/Three records to play\. Album of the day needs a library/),
    ).toBeTruthy();
  });

  it("saves a category switched off", async () => {
    mocks.updatePref.mockResolvedValue(list(false));
    renderWithProviders(<NotificationsSettingsSection />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Failed downloads/, hidden: true }),
    );
    await waitFor(() => expect(mocks.updatePref.mock.calls[0]).toEqual(["download_failed", false]));
    expect(await screen.findByText("Off")).toBeTruthy();
  });

  it("reports a failed save and a failed load", async () => {
    mocks.updatePref.mockRejectedValue(new Error("Could not save"));
    renderWithProviders(<NotificationsSettingsSection />);
    await userEvent.click(
      await screen.findByRole("checkbox", { name: /Wantlist price hits/, hidden: true }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain("Could not save");
  });

  it("says when the list can't be read", async () => {
    mocks.fetchPrefs.mockRejectedValue(new Error("nope"));
    renderWithProviders(<NotificationsSettingsSection />);
    expect((await screen.findByRole("alert")).textContent).toContain("nope");
  });
});
