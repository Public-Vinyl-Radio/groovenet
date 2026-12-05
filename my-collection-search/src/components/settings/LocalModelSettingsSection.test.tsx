// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderWithProviders } from "@/test/renderWithProviders";

const mocks = vi.hoisted(() => ({
  useHousehold: vi.fn(),
  fetchLocalModelSettings: vi.fn(),
  updateLocalModelSettings: vi.fn(),
}));
vi.mock("@/providers/HouseholdProvider", () => ({ useHousehold: mocks.useHousehold }));
vi.mock("@/services/internalApi/settings", () => ({
  fetchLocalModelSettings: mocks.fetchLocalModelSettings,
  updateLocalModelSettings: mocks.updateLocalModelSettings,
}));
import LocalModelSettingsSection from "./LocalModelSettingsSection";

const off = {
  enabled: false,
  model: "qwen3.5:9b-q4_K_M",
  configured: false,
  unavailable_reason: "OLLAMA_URL is not set",
};
const owner = (is_owner: boolean) =>
  mocks.useHousehold.mockReturnValue({ data: { current: { is_owner } } });
beforeEach(() => {
  vi.resetAllMocks();
  owner(true);
  mocks.fetchLocalModelSettings.mockResolvedValue(off);
});

describe("Settings → Local model (#1334)", () => {
  it("says why extraction is unavailable", async () => {
    renderWithProviders(<LocalModelSettingsSection />);
    const status = await screen.findByTestId("local-model-status");
    expect(status.textContent).toContain("qwen3.5:9b-q4_K_M");
    expect(status.textContent).toContain("Unavailable: OLLAMA_URL is not set");
    expect(status.textContent).toContain("public addresses are refused");
  });

  it("falls back to a generic reason", async () => {
    mocks.fetchLocalModelSettings.mockResolvedValue({ ...off, unavailable_reason: null });
    renderWithProviders(<LocalModelSettingsSection />);
    expect((await screen.findByTestId("local-model-status")).textContent).toContain(
      "Unavailable: Ollama is not configured",
    );
  });

  it("lets the owner turn it on", async () => {
    mocks.fetchLocalModelSettings.mockResolvedValue({
      ...off,
      configured: true,
      unavailable_reason: "Off",
    });
    mocks.updateLocalModelSettings.mockResolvedValue({
      ...off,
      enabled: true,
      configured: true,
      unavailable_reason: null,
    });
    renderWithProviders(<LocalModelSettingsSection />);
    expect((await screen.findByTestId("local-model-status")).textContent).toContain(
      "Ollama is configured",
    );
    await userEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(mocks.updateLocalModelSettings).toHaveBeenCalled());
    expect(mocks.updateLocalModelSettings.mock.calls[0][0]).toBe(true);
    await waitFor(() => expect(screen.getByText("On")).toBeTruthy());
  });

  it("is read-only for other profiles, and shows errors", async () => {
    owner(false);
    mocks.updateLocalModelSettings.mockRejectedValue(new Error("Owner profile required"));
    renderWithProviders(<LocalModelSettingsSection />);
    expect(await screen.findByText(/Only the owner profile can change this/)).toBeTruthy();
    expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
  });

  it("reports a failed load and a failed save", async () => {
    mocks.fetchLocalModelSettings.mockRejectedValueOnce(
      new Error("Failed to load local model settings"),
    );
    const { unmount } = renderWithProviders(<LocalModelSettingsSection />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    unmount();
    mocks.fetchLocalModelSettings.mockResolvedValue({
      ...off,
      unavailable_reason: null,
      configured: true,
    });
    mocks.updateLocalModelSettings.mockRejectedValue(new Error("nope"));
    renderWithProviders(<LocalModelSettingsSection />);
    await screen.findByTestId("local-model-status");
    await userEvent.click(screen.getByRole("checkbox"));
    expect(await screen.findByText("nope")).toBeTruthy();
  });
});
