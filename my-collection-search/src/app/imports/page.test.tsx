// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const api = vi.hoisted(() => ({
  fetchImports: vi.fn(),
  resolveImport: vi.fn(),
  scanImports: vi.fn(),
}));
vi.mock("@/services/internalApi/imports", () => api);

import ImportsPage from "./page";

const offer = (over: Record<string, unknown> = {}) => ({
  id: 1,
  provider: "watch-folder",
  status: "review",
  path: "rips/a.flac",
  sha256: "a".repeat(64),
  size_bytes: 1,
  duration_seconds: 10,
  format: "flac",
  tags: { artist: "Band", title: "Song" },
  track_id: null,
  policy: "fill",
  reason: "ambiguous",
  candidates: [
    {
      track_id: "t1",
      title: "Song",
      artist: "Band",
      album: "Album",
      position: "A1",
      has_audio: false,
      method: "isrc",
    },
    {
      track_id: "t2",
      title: "Song",
      artist: "Band",
      album: null,
      position: null,
      has_audio: true,
      method: "isrc",
    },
  ],
  error: null,
  created_at: "2026-12-25T00:00:00.000Z",
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.resolveImport.mockResolvedValue(offer());
});

describe("Imports page", () => {
  it("lists files in review with their candidates and settles one", async () => {
    api.fetchImports.mockResolvedValue({
      results: [offer()],
      counts: { review: 1 },
      provider_registered: true,
    });
    renderWithProviders(<ImportsPage />);
    expect((await screen.findAllByText("Band - Song")).length).toBeGreaterThan(0);
    expect(screen.getByText("More than one track could match")).toBeTruthy();
    fireEvent.click(screen.getByText("Attach here"));
    await waitFor(() =>
      expect(api.resolveImport).toHaveBeenCalledWith(1, {
        action: "attach",
        track_id: "t1",
        policy: "fill",
      }),
    );
    fireEvent.click(screen.getByText("Replace its audio"));
    await waitFor(() =>
      expect(api.resolveImport).toHaveBeenCalledWith(1, {
        action: "attach",
        track_id: "t2",
        policy: "replace",
      }),
    );
    fireEvent.click(screen.getByText("Skip"));
    await waitFor(() => expect(api.resolveImport).toHaveBeenCalledWith(1, { action: "skip" }));
  });

  it("shows accepted and failed files without choices", async () => {
    api.fetchImports.mockResolvedValue({
      results: [
        offer({ id: 2, status: "accepted", tags: {}, album: undefined }),
        offer({ id: 3, status: "failed", error: "not readable", tags: { album: "Only Album" } }),
      ],
      counts: {},
      provider_registered: true,
    });
    renderWithProviders(<ImportsPage />);
    expect(await screen.findByText("Waiting for the provider to copy it.")).toBeTruthy();
    expect(screen.getByText("not readable")).toBeTruthy();
    expect(screen.getByText("Only Album")).toBeTruthy();
    expect(screen.getAllByText("rips/a.flac").length).toBe(3);
  });

  it("asks the providers to scan from the ⋯ menu and says what happened", async () => {
    api.fetchImports.mockResolvedValue({ results: [], counts: {}, provider_registered: true });
    api.scanImports
      .mockResolvedValueOnce({ requested: true })
      .mockResolvedValueOnce({ requested: false });
    const { user } = renderWithProviders(<ImportsPage />);
    await screen.findByText("Nothing to review.");
    await user.click(screen.getByRole("button", { name: "Imports actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Scan now" }));
    expect(await screen.findByText(/Scan requested/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Imports actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Scan now" }));
    expect(await screen.findByText(/No import provider is running/)).toBeTruthy();
  });

  it("says what to set up when no provider has registered", async () => {
    api.fetchImports.mockResolvedValue({ results: [], counts: {}, provider_registered: false });
    renderWithProviders(<ImportsPage />);
    expect(await screen.findByText(/No import provider has registered/)).toBeTruthy();
  });

  it("says there is nothing to review once a provider runs", async () => {
    api.fetchImports.mockResolvedValue({ results: [], counts: {}, provider_registered: true });
    renderWithProviders(<ImportsPage />);
    expect(await screen.findByText("Nothing to review.")).toBeTruthy();
  });

  it("reports a load failure", async () => {
    api.fetchImports.mockRejectedValue(new Error("boom"));
    renderWithProviders(<ImportsPage />);
    expect(await screen.findByText("Could not load imports.")).toBeTruthy();
  });
});
