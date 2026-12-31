// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const api = vi.hoisted(() => ({
  fetchAppleUpgradeCandidates: vi.fn(),
  queueAppleUpgrades: vi.fn(),
}));
vi.mock("@/services/internalApi/appleUpgrade", () => api);
const supported = vi.hoisted(() => ({ on: true }));
vi.mock("@/hooks/useDownloadProviders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useDownloadProviders")>()),
  useUpgradeSupported: () => supported.on,
}));

import AppleUpgradeRow from "./AppleUpgradeRow";

beforeEach(() => {
  vi.resetAllMocks();
  supported.on = true;
  api.fetchAppleUpgradeCandidates.mockResolvedValue({ candidates: 5, in_progress: 2 });
});

describe("AppleUpgradeRow", () => {
  it("renders nothing and asks for nothing while no provider can upgrade files (#1724)", async () => {
    supported.on = false;
    const { container } = renderWithProviders(<AppleUpgradeRow />);
    await Promise.resolve();
    expect(container.textContent).toBe("");
    expect(api.fetchAppleUpgradeCandidates).not.toHaveBeenCalled();
  });

  it("hides itself when there is nothing to upgrade", async () => {
    api.fetchAppleUpgradeCandidates.mockResolvedValue({ candidates: 0, in_progress: 0 });
    const { container } = renderWithProviders(<AppleUpgradeRow />);
    await vi.waitFor(() => expect(api.fetchAppleUpgradeCandidates).toHaveBeenCalled());
    await vi.waitFor(() => expect(container.textContent).toBe(""));
  });

  it("asks before queueing, and queues only the files not already running", async () => {
    api.queueAppleUpgrades.mockResolvedValue({ queued: 3, skipped_in_progress: 2, job_ids: [] });
    const { user } = renderWithProviders(<AppleUpgradeRow />);
    expect(await screen.findByText(/5 YouTube or SoundCloud files are on tracks/)).toBeTruthy();
    expect(screen.getByText(/\(2 in progress\)/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Get Apple versions" }));
    expect(api.queueAppleUpgrades).not.toHaveBeenCalled();
    expect(screen.getByText("Queue 3 Apple Music downloads?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Queue 3" }));
    expect(api.queueAppleUpgrades).toHaveBeenCalledWith(3);
    expect(await screen.findByText("Queued 3 upgrades.")).toBeTruthy();
  });

  it("cancel queues nothing", async () => {
    const { user } = renderWithProviders(<AppleUpgradeRow />);
    await user.click(await screen.findByRole("button", { name: "Get Apple versions" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.queueAppleUpgrades).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Get Apple versions" })).toBeTruthy();
  });

  it("uses singular wording and disables the button when all are already running", async () => {
    api.fetchAppleUpgradeCandidates.mockResolvedValue({ candidates: 1, in_progress: 1 });
    renderWithProviders(<AppleUpgradeRow />);
    expect(await screen.findByText(/1 YouTube or SoundCloud file is on tracks/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Get Apple versions" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("reports a queueing failure and a load failure", async () => {
    api.queueAppleUpgrades.mockRejectedValue("boom");
    const { user } = renderWithProviders(<AppleUpgradeRow />);
    await user.click(await screen.findByRole("button", { name: "Get Apple versions" }));
    await user.click(screen.getByRole("button", { name: "Queue 3" }));
    expect(await screen.findByText("boom")).toBeTruthy();
  });

  it("reports a failure to load the count", async () => {
    api.fetchAppleUpgradeCandidates.mockRejectedValue(new Error("db down"));
    renderWithProviders(<AppleUpgradeRow />);
    expect(await screen.findByText("db down")).toBeTruthy();
  });

  it("singular queued wording", async () => {
    api.fetchAppleUpgradeCandidates.mockResolvedValue({ candidates: 1, in_progress: 0 });
    api.queueAppleUpgrades.mockResolvedValue({ queued: 1, skipped_in_progress: 0, job_ids: ["a"] });
    const { user } = renderWithProviders(<AppleUpgradeRow />);
    await user.click(await screen.findByRole("button", { name: "Get Apple versions" }));
    expect(screen.getByText("Queue 1 Apple Music download?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Queue 1" }));
    expect(await screen.findByText("Queued 1 upgrade.")).toBeTruthy();
  });
});
