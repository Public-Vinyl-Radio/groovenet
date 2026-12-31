// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { renderWithProviders } from "@/test/renderWithProviders";
import { sampleTrack } from "@/stories/fixtures/track";

const api = vi.hoisted(() => ({ queueAppleUpgrade: vi.fn() }));
const jobsApi = vi.hoisted(() => ({ fetchJobs: vi.fn() }));
const tracksApi = vi.hoisted(() => ({ fetchTrackById: vi.fn() }));
vi.mock("@/services/internalApi/appleUpgrade", () => api);
vi.mock("@/services/internalApi/jobs", () => jobsApi);
vi.mock("@/services/internalApi/tracks", () => tracksApi);
const supported = vi.hoisted(() => ({ on: true }));
vi.mock("@/hooks/useDownloadProviders", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useDownloadProviders")>()),
  useUpgradeSupported: () => supported.on,
}));

import AppleUpgradePrompt from "./AppleUpgradePrompt";
import AppleUpgradeNotice from "@/components/track-detail/AppleUpgradeNotice";
import { canUpgradeToApple } from "@/hooks/useAppleUpgrade";
import { useTrackStore } from "@/stores/trackStore";

const track = {
  ...sampleTrack,
  local_audio_url: "t.opus",
  audio_source: "youtube" as const,
  audio_codec: "opus",
  audio_bitrate: 160000,
  apple_music_url: "https://music.apple.com/x",
};
const job = (state: string, extra = {}) => ({
  jobs: [
    {
      id: "j",
      name: "apple-upgrade",
      state,
      progress: 40,
      data: { track_id: track.track_id, friend_id: track.friend_id },
      ...extra,
    },
    // another track's job must be ignored
    {
      id: "o",
      name: "apple-upgrade",
      state: "active",
      progress: 90,
      data: { track_id: "other", friend_id: 1 },
    },
  ],
});

beforeEach(() => {
  vi.resetAllMocks();
  supported.on = true;
  jobsApi.fetchJobs.mockResolvedValue({ jobs: [] });
});

describe("canUpgradeToApple", () => {
  it.each([
    [{}, true],
    [{ audio_source: "soundcloud" }, true],
    [{ audio_source: "apple_music" }, false],
    [{ audio_source: "upload" }, false],
    [{ apple_music_url: "  " }, false],
    [{ apple_music_url: undefined }, false],
    [{ local_audio_url: undefined }, false],
  ])("%j -> %s", (patch, expected) => {
    expect(canUpgradeToApple({ ...track, ...patch } as typeof track)).toBe(expected);
  });
});

describe("with no provider that can upgrade files (#1724)", () => {
  it("shows no prompt, no notice and polls no jobs, even for an eligible track", () => {
    supported.on = false;
    const { container } = renderWithProviders(
      <>
        <AppleUpgradePrompt track={track} />
        <AppleUpgradeNotice track={track} />
      </>,
    );
    expect(container.textContent).toBe("");
    expect(jobsApi.fetchJobs).not.toHaveBeenCalled();
  });
});

describe("AppleUpgradePrompt", () => {
  it("renders nothing for a file that is not a YouTube/SoundCloud one", () => {
    renderWithProviders(<AppleUpgradePrompt track={{ ...track, audio_source: "apple_music" }} />);
    expect(screen.queryByTestId("apple-upgrade")).toBeNull();
  });

  it("shows Now vs Expected and queues one job on click", async () => {
    api.queueAppleUpgrade.mockResolvedValue({ job_id: "j" });
    const { user } = renderWithProviders(<AppleUpgradePrompt track={track} />);
    expect(screen.getByText("Now")).toBeTruthy();
    expect(screen.getByText("Expected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Get Apple version" }));
    await waitFor(() => expect(api.queueAppleUpgrade).toHaveBeenCalledWith(track));
  });

  it("shows progress and keeps playing the old file while a job runs", async () => {
    jobsApi.fetchJobs.mockResolvedValue(job("active"));
    renderWithProviders(<AppleUpgradePrompt track={track} />);
    expect(await screen.findByText(/Downloading from Apple Music, 40%/)).toBeTruthy();
    expect(screen.getByText(/Playing the YouTube file until it's done/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get Apple version" })).toBeNull();
  });

  it("shows the job error, says the old file was kept, and offers a retry", async () => {
    jobsApi.fetchJobs.mockResolvedValue(job("failed", { failedReason: "Authentication failed" }));
    renderWithProviders(<AppleUpgradePrompt track={track} />);
    expect(await screen.findByText(/Last attempt failed: Authentication failed/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("falls back to a generic message when a failed job has no reason", async () => {
    jobsApi.fetchJobs.mockResolvedValue(job("failed"));
    renderWithProviders(<AppleUpgradePrompt track={track} />);
    expect(await screen.findByText(/The download failed/)).toBeTruthy();
  });

  it("shows a queueing error", async () => {
    api.queueAppleUpgrade.mockRejectedValue(new Error("An Apple Music upgrade is already queued"));
    const { user } = renderWithProviders(<AppleUpgradePrompt track={track} />);
    await user.click(screen.getByRole("button", { name: "Get Apple version" }));
    expect(await screen.findByText("An Apple Music upgrade is already queued")).toBeTruthy();
  });

  it("re-reads the track when a running job completes", async () => {
    jobsApi.fetchJobs.mockResolvedValueOnce(job("active")).mockResolvedValue(job("completed"));
    const fresh = { ...track, audio_source: "apple_music" as const };
    tracksApi.fetchTrackById.mockResolvedValue(fresh);
    const setTrack = vi.spyOn(useTrackStore.getState(), "setTrack");
    renderWithProviders(<AppleUpgradePrompt track={track} />);
    expect(await screen.findByText(/Downloading from Apple Music/)).toBeTruthy();
    await waitFor(() => expect(tracksApi.fetchTrackById).toHaveBeenCalled(), { timeout: 8000 });
    await waitFor(() => expect(setTrack).toHaveBeenCalledWith(fresh));
  }, 15000);
});

describe("AppleUpgradeNotice", () => {
  it("is silent for an ineligible track and starts no polling", () => {
    renderWithProviders(<AppleUpgradeNotice track={{ ...track, audio_source: "upload" }} />);
    expect(jobsApi.fetchJobs).not.toHaveBeenCalled();
  });

  it("is silent when idle", async () => {
    const { container } = renderWithProviders(<AppleUpgradeNotice track={track} />);
    await waitFor(() => expect(jobsApi.fetchJobs).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });

  it("shows progress on the track page", async () => {
    jobsApi.fetchJobs.mockResolvedValue(job("waiting"));
    renderWithProviders(<AppleUpgradeNotice track={track} />);
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByText(/Playing the YouTube file until it's done/)).toBeTruthy();
  });

  it("shows a failure on the track page", async () => {
    jobsApi.fetchJobs.mockResolvedValue(job("failed", { failedReason: "No file" }));
    renderWithProviders(<AppleUpgradeNotice track={track} />);
    expect((await screen.findByRole("alert")).textContent).toContain("No file");
  });
});
