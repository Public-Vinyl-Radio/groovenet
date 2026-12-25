// @vitest-environment jsdom
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";

const navigation = vi.hoisted(() => ({ params: new URLSearchParams(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => navigation.params,
  useRouter: () => ({ push: navigation.push }),
}));

const jobs = vi.hoisted(() => ({
  query: vi.fn(),
  refetch: vi.fn(),
  total: 3,
  rows: [] as import("@/types/jobs").JobInfo[],
  isLoading: false,
  clear: vi.fn(),
  updatedAt: 0,
}));
vi.mock("@/hooks/useJobsQuery", () => ({
  useJobsQuery: (params: unknown) => {
    jobs.query(params);
    return {
      data: {
        jobs: jobs.rows,
        summary: { total: jobs.total, waiting: 0, active: 0, completed: 246, failed: 2 },
        pagination: { total_filtered: jobs.rows.length, has_more: false },
      },
      isLoading: jobs.isLoading,
      refetch: jobs.refetch,
      dataUpdatedAt: jobs.updatedAt,
    };
  },
}));
vi.mock("@/services/internalApi/jobs", () => ({ clearAllJobs: jobs.clear }));
vi.mock("@/components/TrackResultStore", () => ({
  default: ({ footer }: { footer: React.ReactNode }) => <div>{footer}</div>,
}));
vi.mock("@/components/jobs/EmbeddingQueueSection", () => ({ default: () => null }));

import JobsPage from "./page";

const header = () => within(screen.getByTestId("page-header"));

beforeEach(() => {
  navigation.params = new URLSearchParams();
  navigation.push.mockReset();
  jobs.refetch.mockReset();
  jobs.clear.mockReset().mockResolvedValue(undefined);
  jobs.total = 3;
  jobs.rows = [];
  jobs.isLoading = false;
  jobs.updatedAt = 0;
});

const openMenu = async (user: ReturnType<typeof renderWithProviders>["user"]) => {
  await user.click(header().getAllByRole("button", { name: "Downloads actions", hidden: true })[0]);
};

describe("JobsPage header", () => {
  it("titles the page with the job count and update time on its baseline", () => {
    jobs.updatedAt = new Date(2026, 11, 7, 19, 52, 1).getTime();
    renderWithProviders(<JobsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Downloads" })).toBeTruthy();
    expect(screen.getByTestId("page-header-meta").textContent).toMatch(/^3 jobs · updated 7:52/);
  });

  it("leaves the update time out before the first load", () => {
    renderWithProviders(<JobsPage />);
    expect(screen.getByTestId("page-header-meta").textContent).toBe("3 jobs");
  });

  it("refreshes from the ⋯ menu, with no separate header button", async () => {
    const { user } = renderWithProviders(<JobsPage />);
    expect(header().queryAllByRole("button", { name: "Refresh jobs", hidden: true })).toHaveLength(
      0,
    );
    await openMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Refresh jobs" }));
    expect(jobs.refetch).toHaveBeenCalledTimes(1);
  });

  it("disables refresh while loading", async () => {
    jobs.isLoading = true;
    const { user } = renderWithProviders(<JobsPage />);
    await openMenu(user);
    const item = await screen.findByRole("menuitem", { name: "Refresh jobs" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });

  it("clears all jobs from the ⋯ menu", async () => {
    const { user } = renderWithProviders(<JobsPage />);
    await openMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Clear all jobs" }));
    await waitFor(() => expect(jobs.clear).toHaveBeenCalledTimes(1));
  });

  it("links to the Imports page from the ⋯ menu", async () => {
    const { user } = renderWithProviders(<JobsPage />);
    await openMenu(user);
    await user.click(await screen.findByRole("menuitem", { name: "Imports" }));
    expect(navigation.push).toHaveBeenCalledWith("/imports");
  });

  it("offers only Refresh when there is nothing to clear", async () => {
    jobs.total = 0;
    const { user } = renderWithProviders(<JobsPage />);
    await openMenu(user);
    expect(await screen.findByRole("menuitem", { name: "Refresh jobs" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Clear all jobs" })).toBeNull();
  });
});

describe("state strip", () => {
  const strip = () => screen.getByRole("group", { name: "Job state" });

  it("shows every state with its count, zero included", () => {
    renderWithProviders(<JobsPage />);
    const labels = within(strip())
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(labels).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^All\s*3$/),
        expect.stringMatching(/^Waiting\s*0$/),
        expect.stringMatching(/^Active\s*0$/),
        expect.stringMatching(/^Completed\s*Done\s*246$/),
        expect.stringMatching(/^Failed\s*2$/),
      ]),
    );
  });

  it("filters by clicking a segment, even one with zero jobs", async () => {
    navigation.params = new URLSearchParams("keep=1");
    const { user } = renderWithProviders(<JobsPage />);
    await user.click(within(strip()).getByRole("button", { name: /^Waiting/ }));
    expect(navigation.push).toHaveBeenCalledWith("/jobs?keep=1&state=waiting");
    await user.click(within(strip()).getByRole("button", { name: /^Failed/ }));
    expect(navigation.push).toHaveBeenLastCalledWith("/jobs?keep=1&state=failed");
  });

  it("selects the segment a deep link names", () => {
    navigation.params = new URLSearchParams("state=failed");
    renderWithProviders(<JobsPage />);
    expect(
      within(strip())
        .getByRole("button", { name: /^Failed/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(within(strip()).getByRole("button", { name: /^All/ }).getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  it("has no state select any more", () => {
    renderWithProviders(<JobsPage />);
    expect(screen.queryByRole("combobox", { name: "Job state" })).toBeNull();
  });

  it("says how many of the filtered jobs are loaded at the end of the list", () => {
    jobs.rows = [
      {
        id: "j1",
        queue: "downloads",
        name: "download",
        state: "completed",
        progress: 100,
        attemptsMade: 1,
        data: { track_id: "t1", friend_id: 1 },
      },
    ];
    renderWithProviders(<JobsPage />);
    expect(screen.getByText(/1 of 1 jobs · Page 1 \/ 1/)).toBeTruthy();
  });
});

it("opens job details, refreshes logs and dismisses the shared viewer", async () => {
  jobs.rows = [
    {
      id: "j1",
      queue: "downloads",
      name: "download",
      state: "completed",
      progress: 100,
      attemptsMade: 1,
      data: { track_id: "t1", friend_id: 1 },
    },
  ];
  const fetchLogs = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(JSON.stringify({ logs: ["Download complete"] }), { status: 200 }),
    );
  try {
    const { user } = renderWithProviders(<JobsPage />);
    await user.click(await screen.findByRole("button", { name: "Job details" }));
    const dialog = await screen.findByRole("dialog", { name: "Job Details" });
    expect(within(dialog).getByText("j1")).toBeTruthy();
    await user.click(within(dialog).getByRole("tab", { name: /Logs/ }));
    expect(await within(dialog).findByText("Download complete")).toBeTruthy();
    const calls = fetchLogs.mock.calls.length;
    await user.click(within(dialog).getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(fetchLogs.mock.calls.length).toBeGreaterThan(calls));
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  } finally {
    fetchLogs.mockRestore();
  }
});

it("shows failed-job details and distinguishes loading logs from an empty log", async () => {
  jobs.rows = [
    {
      id: "failed-job",
      queue: "downloads",
      name: "download",
      state: "failed",
      progress: 0,
      attemptsMade: 2,
      failedReason: "Source unavailable",
      data: { track_id: "t2", friend_id: 1 },
    },
  ];
  let finishLogs!: (response: Response) => void;
  const pendingLogs = new Promise<Response>((resolve) => {
    finishLogs = resolve;
  });
  const fetchLogs = vi.spyOn(globalThis, "fetch").mockReturnValue(pendingLogs);
  try {
    const { user } = renderWithProviders(<JobsPage />);
    await user.click(await screen.findByRole("button", { name: "Job details" }));
    const dialog = await screen.findByRole("dialog", { name: "Job Details" });
    expect(within(dialog).getByText("Source unavailable")).toBeTruthy();
    await user.click(within(dialog).getByRole("tab", { name: "Logs" }));
    expect(dialog.querySelector(".chakra-spinner")).not.toBeNull();
    expect(within(dialog).queryByText("No logs captured for this job.")).toBeNull();
    finishLogs(new Response(JSON.stringify({ logs: [] }), { status: 200 }));
    expect(await within(dialog).findByText("No logs captured for this job.")).toBeTruthy();
    expect(dialog.querySelector(".chakra-spinner")).toBeNull();
    expect(within(dialog).getByRole("tab", { name: "Logs" }).textContent).toBe("Logs");
  } finally {
    fetchLogs.mockRestore();
  }
});

it.each(["all", "waiting", "active", "completed", "failed", "invalid"])(
  "reads job state %s from URL",
  (value) => {
    navigation.params = new URLSearchParams(`state=${value}`);
    renderWithProviders(<JobsPage />);
    expect(jobs.query).toHaveBeenLastCalledWith({
      limit: 50,
      offset: 0,
      state: value === "invalid" ? "all" : value,
    });
  },
);
it("writes state and follows URL navigation", async () => {
  navigation.params = new URLSearchParams("state=failed&keep=1");
  const { user, rerender } = renderWithProviders(<JobsPage />);
  await user.click(
    within(screen.getByRole("group", { name: "Job state" })).getByRole("button", {
      name: /^Active/,
    }),
  );
  expect(navigation.push).toHaveBeenCalledWith("/jobs?state=active&keep=1");
  navigation.params = new URLSearchParams("state=completed");
  rerender(<JobsPage />);
  await waitFor(() =>
    expect(jobs.query).toHaveBeenLastCalledWith({ limit: 50, offset: 0, state: "completed" }),
  );
});

it("tags each job's queue, name, downloader and state with badge roles (#963)", () => {
  jobs.rows = [
    {
      id: "j2",
      queue: "downloads",
      name: "",
      state: "delayed",
      progress: 0,
      attemptsMade: 0,
      data: { track_id: "t2", friend_id: 1, downloader: "gamdl", apple_music_url: "x" },
    },
    {
      id: "j3",
      queue: "downloads",
      name: "download",
      state: "active",
      progress: 10,
      attemptsMade: 1,
      data: { track_id: "t3", friend_id: 1 },
    },
  ] as import("@/types/jobs").JobInfo[];
  renderWithProviders(<JobsPage />);
  expect(screen.getByText("unknown-job")).toBeTruthy();
  // A state the map doesn't name is a neutral status, written in sentence case.
  expect(screen.getByText("Delayed")).toBeTruthy();
  expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
  expect(screen.getByText("gamdl")).toBeTruthy();
  expect(screen.getByText("unknown")).toBeTruthy();
});

describe("AAC fallback (#1392)", () => {
  const completed = (returnvalue: unknown) => ({
    id: "j-fallback",
    queue: "downloads",
    name: "download",
    state: "completed" as const,
    progress: 100,
    attemptsMade: 1,
    data: { track_id: "t9", friend_id: 1 },
    returnvalue,
  });

  it("flags a completed job that fell back, with a sign-in hint when the wrapper was signed out", async () => {
    jobs.rows = [completed({ fallback: "aac", fallback_reason: "wrapper_signed_out" })];
    renderWithProviders(<JobsPage />);
    expect(await screen.findByText("Completed: AAC fallback")).toBeTruthy();
    expect(screen.getByText(/just wrapper-login/)).toBeTruthy();
  });

  it("flags a fallback from a download error without the sign-in hint", async () => {
    jobs.rows = [completed({ fallback: "aac", fallback_reason: "download_error" })];
    renderWithProviders(<JobsPage />);
    expect(await screen.findByText("Completed: AAC fallback")).toBeTruthy();
    expect(screen.queryByText(/just wrapper-login/)).toBeNull();
  });

  it("leaves an ordinary completed job as plain success", async () => {
    jobs.rows = [completed({ success: true })];
    renderWithProviders(<JobsPage />);
    await screen.findByRole("button", { name: "Job details" });
    expect(screen.queryByText("Completed: AAC fallback")).toBeNull();
  });
});
