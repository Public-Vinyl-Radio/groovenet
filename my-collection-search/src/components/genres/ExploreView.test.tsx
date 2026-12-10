// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderHook } from "@testing-library/react";
import type { ExplorePick, ExploreResponse } from "@groovenet/contracts";
import { renderWithProviders } from "@/test/renderWithProviders";

const api = vi.hoisted(() => ({
  getExplore: vi.fn(),
  buildExplore: vi.fn(),
  wantExplorePick: vi.fn(),
  logExploreEvents: vi.fn(),
}));
const gate = vi.hoisted(() => ({
  household: undefined as unknown,
  libraries: undefined as unknown,
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/services/internalApi/explore", () => api);
vi.mock("@/providers/HouseholdProvider", () => ({
  useHousehold: () => ({ data: gate.household }),
}));
vi.mock("@/hooks/useLibraries", () => ({ useLibrariesQuery: () => ({ data: gate.libraries }) }));
vi.mock("@/components/ui/toaster", () => ({ toaster: { create: toast } }));

import ExploreView, { buildLine } from "./ExploreView";
import { useExploreAvailable } from "@/hooks/useExplore";

const pick = (over: Partial<ExplorePick> = {}): ExplorePick => ({
  subject: "master:101",
  master_id: 101,
  release_id: 1010,
  title: "My Love And Music",
  artist: "Ebo Taylor",
  artist_id: 10,
  year: 1976,
  styles: ["Afrobeat", "Highlife"],
  label: "Essiebons",
  thumb: "https://i.discogs.com/x.jpg",
  community: { have: 90, want: 900 },
  kind: "artist",
  link: { type: "artist", id: 10, name: "Ebo Taylor", scope: "genre" },
  reason: "You own 2 Ebo Taylor records. This is the most-wanted one you don't have.",
  evidence: {},
  parts: { affinity: 1, significance: 1, fit: 1, novelty: 0 },
  score: 0.9,
  discogs_url: "https://www.discogs.com/master/101",
  ...over,
});

const response = (over: Partial<ExploreResponse> = {}): ExploreResponse => ({
  topic: "Afrobeat",
  genre: { id: "g", slug: "afrobeat", name: "Afrobeat" },
  styles: ["Afrobeat"],
  state: "ready",
  picks: [pick()],
  total: 1,
  offset: 0,
  limit: 24,
  has_more: false,
  excluded: { owned: 0, wanted: 0, passed: 0, dismissed: 0, already_have: 0, ignored: 0 },
  build: {
    built_at: "2026-12-09T12:00:00.000Z",
    requests: 40,
    request_cap: 60,
    skipped: { artists: 0, labels: 0, people: 0, scene: 0, masters: 0 },
    complete: true,
    candidates: 3,
  },
  building: null,
  weights: { affinity: 0.4, significance: 0.3, fit: 0.2, novelty: 0.1 },
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.logExploreEvents.mockResolvedValue(undefined);
});

describe("ExploreView (#1438)", () => {
  it("lists picks with their reason, kind, styles and Discogs link, and logs them as shown once", async () => {
    api.getExplore.mockResolvedValue(response());
    renderWithProviders(<ExploreView genre="afrobeat" />);
    const row = await screen.findByRole("listitem", { name: "Ebo Taylor — My Love And Music" });
    expect(within(row).getByText(/most-wanted one you don't have/)).toBeTruthy();
    expect(within(row).getByText("Artist you like")).toBeTruthy();
    expect(within(row).getByText("Highlife")).toBeTruthy();
    expect(
      within(row)
        .getByRole("link", { name: /on Discogs/, hidden: true })
        .getAttribute("href"),
    ).toBe("https://www.discogs.com/master/101");
    expect(screen.getByRole("status").textContent).toMatch(/40 of 60 Discogs requests/);
    expect(api.getExplore).toHaveBeenCalledWith("afrobeat", { limit: 24, offset: 0 });
    await waitFor(() => expect(api.logExploreEvents).toHaveBeenCalledTimes(1));
    expect(api.logExploreEvents.mock.calls[0][0]).toEqual([
      expect.objectContaining({ kind: "shown", topic: "Afrobeat", discogs_master_id: 101 }),
    ]);
  });

  it("wants a pick, and hides it", async () => {
    api.getExplore.mockResolvedValue(response());
    api.wantExplorePick.mockResolvedValue({ outcome: "added" });
    const { user } = renderWithProviders(<ExploreView genre="afrobeat" />);
    await user.click(
      await screen.findByRole("button", {
        name: "Want Ebo Taylor — My Love And Music",
        hidden: true,
      }),
    );
    expect(api.wantExplorePick).toHaveBeenCalledWith(
      "Afrobeat",
      expect.objectContaining({ master_id: 101 }),
    );
    await waitFor(() => expect(screen.queryByRole("listitem")).toBeNull());
    expect(toast).toHaveBeenCalledWith({ title: "Wanted “My Love And Music”", type: "success" });
    expect(screen.getByText(/No picks left/)).toBeTruthy();
  });

  it("logs Not interested and Already have, and says when saving fails", async () => {
    api.getExplore.mockResolvedValue(
      response({
        picks: [
          pick(),
          pick({
            subject: "master:2",
            master_id: 2,
            title: "Twer",
            thumb: null,
            year: null,
            label: null,
          }),
        ],
      }),
    );
    const { user } = renderWithProviders(<ExploreView genre="afrobeat" />);
    await user.click(
      await screen.findByRole("button", {
        name: "Not interested in Ebo Taylor — My Love And Music",
        hidden: true,
      }),
    );
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    expect(api.logExploreEvents).toHaveBeenLastCalledWith([
      expect.objectContaining({ kind: "not_interested", discogs_master_id: 101 }),
    ]);
    api.logExploreEvents.mockRejectedValueOnce(new Error("offline"));
    await user.click(
      screen.getByRole("button", { name: "Already have Ebo Taylor — Twer", hidden: true }),
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ title: "Couldn't save: offline", type: "error" }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    api.logExploreEvents.mockRejectedValueOnce("odd");
    await user.click(
      screen.getByRole("button", { name: "Already have Ebo Taylor — Twer", hidden: true }),
    );
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({ title: "Couldn't save: unknown error", type: "error" }),
    );
  });

  it("acts from the phone sheet", async () => {
    api.getExplore.mockResolvedValue(response());
    api.logExploreEvents.mockResolvedValue(undefined);
    const { user } = renderWithProviders(<ExploreView genre="afrobeat" />);
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for Ebo Taylor — My Love And Music",
        hidden: true,
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Already have" }));
    await waitFor(() => expect(screen.queryByRole("listitem")).toBeNull());
    expect(api.logExploreEvents).toHaveBeenLastCalledWith([
      expect.objectContaining({ kind: "already_have" }),
    ]);
  });

  it("builds on first open, polls while building, and shows each empty state", async () => {
    api.getExplore.mockResolvedValueOnce(response({ state: "not_built", picks: [], build: null }));
    api.buildExplore.mockResolvedValue(
      response({
        picks: [],
        building: { phase: "artists", message: "Ebo Taylor's discography", started_at: "x" },
      }),
    );
    renderWithProviders(<ExploreView genre="afrobeat" />);
    await waitFor(() =>
      expect(api.buildExplore).toHaveBeenCalledWith("afrobeat", { refresh: false, limit: 24 }),
    );
    expect(await screen.findByText("Building… Ebo Taylor's discography")).toBeTruthy();
    expect(screen.getByText("Looking for picks…")).toBeTruthy();
    expect(api.logExploreEvents).not.toHaveBeenCalled();
  });

  it.each([
    ["no_style", "Explore needs a Discogs style for this genre."],
    ["no_taste", "Own or rate a few records in this genre first."],
  ] as const)("says %s plainly, with no refresh", async (state, message) => {
    api.getExplore.mockResolvedValue(response({ state, picks: [], build: null }));
    renderWithProviders(<ExploreView genre="afrobeat" />);
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Refresh/ })).toBeNull();
    expect(api.buildExplore).not.toHaveBeenCalled();
  });

  it("refreshes, pages with Show more, and reports a failed build", async () => {
    api.getExplore
      .mockResolvedValueOnce(response({ has_more: true, total: 2 }))
      .mockResolvedValueOnce(
        response({ offset: 1, picks: [pick({ subject: "master:2", title: "Twer" }), pick()] }),
      );
    api.buildExplore.mockRejectedValueOnce(new Error("Discogs refused"));
    const { user } = renderWithProviders(<ExploreView genre="afrobeat" />);
    await user.click(await screen.findByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(api.getExplore).toHaveBeenLastCalledWith("afrobeat", { limit: 24, offset: 1 });
    await user.click(screen.getByRole("button", { name: /Refresh/ }));
    expect(await screen.findByText("Couldn't build: Discogs refused")).toBeTruthy();
    expect(api.buildExplore).toHaveBeenCalledWith("afrobeat", { refresh: true, limit: 24 });
  });

  it("retries a failed read", async () => {
    api.getExplore.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(response());
    const { user } = renderWithProviders(<ExploreView genre="afrobeat" />);
    expect(await screen.findByText("Couldn't load Explore: boom")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("listitem")).toBeTruthy();
  });

  it("logs a page again after a failed log", async () => {
    api.getExplore
      .mockResolvedValueOnce(response({ build: null }))
      .mockResolvedValue(response({ build: null, total: 2 }));
    api.logExploreEvents.mockRejectedValueOnce(new Error("offline"));
    const { queryClient } = renderWithProviders(<ExploreView genre="afrobeat" />);
    await waitFor(() => expect(api.logExploreEvents).toHaveBeenCalledTimes(1));
    await act(async () => {
      await queryClient.refetchQueries();
    });
    await waitFor(() => expect(api.logExploreEvents).toHaveBeenCalledTimes(2));
  });
});

describe("buildLine", () => {
  it("names what the cap left, and a build with no time", () => {
    const r = response();
    expect(buildLine({ ...r, build: null })).toBeNull();
    expect(
      buildLine({
        ...r,
        build: {
          ...r.build!,
          built_at: null,
          skipped: { ...r.build!.skipped, labels: 2, masters: 3 },
        },
      }),
    ).toBe("Built — · 40 of 60 Discogs requests · 5 left for the next refresh");
  });
});

describe("useExploreAvailable", () => {
  it("is the owner with a Discogs token, null while loading", () => {
    const hook = () => renderHook(() => useExploreAvailable()).result.current;
    expect(hook()).toBeNull();
    gate.household = { current: { is_owner: true } };
    gate.libraries = { discogs_token_set: true };
    expect(hook()).toBe(true);
    gate.libraries = { discogs_token_set: false };
    expect(hook()).toBe(false);
    gate.household = { current: null };
    gate.libraries = { discogs_token_set: true };
    expect(hook()).toBe(false);
  });
});
