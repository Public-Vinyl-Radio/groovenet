// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { useEnrichmentStore } from "@/stores/enrichmentStore";
import { useTrackStore } from "@/stores/trackStore";
import type { Track } from "@/types/track";

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn() }));
const { fetchTracksByIds, prefetch, fetchPrompt } = vi.hoisted(() => ({
  fetchTracksByIds: vi.fn(),
  prefetch: vi.fn(),
  fetchPrompt: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/services/internalApi/settings", () => ({ fetchAiPromptSettings: fetchPrompt }));
vi.mock("@/services/internalApi/tracks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/internalApi/tracks")>()),
  fetchTracksByIds,
}));
vi.mock("@/lib/enrichment/lookups", () => ({
  prefetchTrackLookups: prefetch,
  clearEnrichmentLookups: vi.fn(),
}));
vi.mock("@/lib/analytics/client", () => ({ analytics: { track: vi.fn() } }));
vi.mock("../EnrichmentTrackStep", () => ({ default: () => <div>track step</div> }));
vi.mock("@/components/settings/ApiKeyNotice", () => ({ default: () => null }));
vi.mock("../EnrichmentAlbumView", () => ({
  default: (props: {
    tracks: Track[];
    aiPrompt: string;
    aiPromptReady: boolean;
    onDone: (outcome: Record<string, { saved?: boolean; skipped?: boolean }>) => void;
  }) => (
    <div>
      <p>album view: {props.tracks.map((t) => t.track_id).join(",")}</p>
      <p>prompt: {props.aiPromptReady ? props.aiPrompt : "pending"}</p>
      <button onClick={() => props.onDone({ "a:1": { saved: true }, "b:1": { skipped: true } })}>
        finish album
      </button>
    </div>
  ),
}));

import EnrichmentWizard from "../EnrichmentWizard";

const track = (id: string) =>
  ({ track_id: id, friend_id: 1, title: id, artist: "X", album: "Y", release_id: "100" }) as Track;

beforeEach(() => {
  vi.clearAllMocks();
  useTrackStore.setState({ tracks: new Map() });
  fetchPrompt.mockResolvedValue({ prompt: "PRE" });
  fetchTracksByIds.mockResolvedValue([]);
});

describe("EnrichmentWizard album mode (#1390)", () => {
  beforeEach(() => {
    useEnrichmentStore.getState().setQueue([
      { trackId: "a", friendId: 1, releaseId: "100" },
      { trackId: "b", friendId: 1, releaseId: "100" },
    ]);
  });

  it("loads missing tracks in one request, then shows one screen", async () => {
    fetchTracksByIds.mockResolvedValue([track("a"), track("b")]);
    const { user } = renderWithProviders(<EnrichmentWizard />);
    await user.click(screen.getByRole("button", { name: /Start Enrichment/ }));
    expect(fetchTracksByIds).toHaveBeenCalledWith([
      { track_id: "a", friend_id: 1 },
      { track_id: "b", friend_id: 1 },
    ]);
    expect(await screen.findByText("album view: a,b")).toBeTruthy();
    expect(screen.getByTestId("page-header-meta").textContent).toBe("Album · 2 tracks");
    expect(await screen.findByText("prompt: PRE")).toBeTruthy();
    expect(prefetch).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByTestId("page-header")).getAllByRole("button", {
        name: "Exit",
        hidden: true,
      })[0],
    );
    expect(nav.push).toHaveBeenCalledWith("/tracks");
  });

  it("records the album's outcome and finishes", async () => {
    useTrackStore.getState().setTracks([track("a"), track("b")]);
    const { user } = renderWithProviders(<EnrichmentWizard />);
    await user.click(screen.getByRole("button", { name: /Start Enrichment/ }));
    expect(fetchTracksByIds).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "finish album" }));
    expect(await screen.findByText("Done")).toBeTruthy();
    expect(useEnrichmentStore.getState().results).toEqual({
      "a:1": { saved: true },
      "b:1": { skipped: true },
    });
  });

  it("waits for the tracks before showing the album", async () => {
    fetchTracksByIds.mockRejectedValue(new Error("offline"));
    const { user } = renderWithProviders(<EnrichmentWizard />);
    await user.click(screen.getByRole("button", { name: /Start Enrichment/ }));
    expect(screen.getByText("Loading tracks...")).toBeTruthy();
  });

  it("marks the prompt ready even when it fails to load", async () => {
    fetchPrompt.mockRejectedValue(new Error("x"));
    useTrackStore.getState().setTracks([track("a"), track("b")]);
    const { user } = renderWithProviders(<EnrichmentWizard />);
    await user.click(screen.getByRole("button", { name: /Start Enrichment/ }));
    expect(await screen.findByText("prompt:")).toBeTruthy();
  });
});

describe("EnrichmentWizard track mode prefetch (#1390)", () => {
  it("starts the next two tracks' lookups", async () => {
    useEnrichmentStore.getState().setQueue([
      { trackId: "a", friendId: 1, releaseId: "100" },
      { trackId: "b", friendId: 1, releaseId: "200" },
      { trackId: "c", friendId: 1 },
      { trackId: "d", friendId: 1 },
    ]);
    useTrackStore.getState().setTracks([track("a"), track("b"), track("d")]);
    const { user } = renderWithProviders(<EnrichmentWizard />);
    await user.click(screen.getByRole("button", { name: /Start Enrichment/ }));
    expect(await screen.findByText("track step")).toBeTruthy();
    await waitFor(() => expect(prefetch).toHaveBeenCalled());
    const prefetched = prefetch.mock.calls.map(([t]) => (t as Track).track_id);
    expect(new Set(prefetched)).toEqual(new Set(["b"]));
  });
});
