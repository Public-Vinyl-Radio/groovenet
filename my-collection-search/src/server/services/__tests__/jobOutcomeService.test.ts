import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getJobStatus: vi.fn(),
  markOutcomeReported: vi.fn(),
  track: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("@/server/services/redisJobService", () => ({
  redisJobService: { getJobStatus: m.getJobStatus, markOutcomeReported: m.markOutcomeReported },
}));
vi.mock("@/lib/analytics/server", () => ({ analytics: { track: m.track } }));
vi.mock("@/server/notifications/triggers", () => ({ notifyDownloadEnded: m.notify }));

import { downloadedBy, reportJobOutcome } from "../jobOutcomeService";

const job = (over: Record<string, unknown> = {}) => ({
  job_id: "j1",
  status: "completed",
  job_type: "download",
  track_id: "t1",
  friend_id: 1,
  created_at: 1000,
  started_at: 2000,
  updated_at: 5000,
  result: { downloader: "gamdl", source_url_key: "apple_music_url" },
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  m.markOutcomeReported.mockResolvedValue(true);
});

describe("downloadedBy", () => {
  it("reads the previous worker's downloader and url key", () => {
    expect(downloadedBy({ downloader: "yt-dlp", source_url_key: "youtube_url" })).toEqual({
      downloader: "yt-dlp",
      urlKind: "youtube",
    });
  });

  it("reads a provider's id and link kind, naming Apple Music gamdl as analytics always has", () => {
    expect(downloadedBy({ provider: "apple-music", link_kind: "apple_music" })).toEqual({
      downloader: "gamdl",
      urlKind: "apple_music",
    });
    expect(downloadedBy({ provider: "bandcamp-buyer", link_kind: "bandcamp" })).toEqual({
      downloader: "bandcamp-buyer",
      urlKind: "bandcamp",
    });
  });

  it("is null when no download happened", () => {
    expect(downloadedBy(undefined)).toBeNull();
    expect(downloadedBy({ downloader: "freyr", source_url_key: "apple_music_url" })).toBeNull();
    expect(downloadedBy({ downloader: "gamdl" })).toBeNull();
    expect(downloadedBy({ provider: "apple-music" })).toBeNull();
  });
});

describe("reportJobOutcome", () => {
  it("404s an unknown job and 409s one still running", async () => {
    m.getJobStatus.mockResolvedValueOnce(null);
    await expect(reportJobOutcome("j1")).resolves.toEqual({
      status: 404,
      body: { error: "Job not found" },
    });
    m.getJobStatus.mockResolvedValueOnce(job({ status: "processing" }));
    await expect(reportJobOutcome("j1")).resolves.toEqual({
      status: 409,
      body: { error: "Job is processing, not finished" },
    });
  });

  it("counts a completed provider download once, with its duration", async () => {
    const request = new Request("http://app/");
    m.getJobStatus.mockResolvedValue(
      job({ result: { provider: "yt-dlp", link_kind: "youtube", analysis_status: "failed" } }),
    );
    await expect(reportJobOutcome("j1", request)).resolves.toEqual({
      status: 200,
      body: { reported: true },
    });
    expect(m.track).toHaveBeenCalledWith(
      "track_download_completed",
      {
        track_id: "t1",
        downloader: "yt-dlp",
        url_kind: "youtube",
        duration_ms: 3000,
        analysis_ok: false,
      },
      { request },
    );
    expect(m.notify).toHaveBeenCalled();
  });

  it("falls back to creation time, and null when times are unusable", async () => {
    m.getJobStatus.mockResolvedValueOnce(job({ started_at: undefined }));
    await reportJobOutcome("j1");
    expect(m.track.mock.calls[0][1].duration_ms).toBe(4000);
    m.getJobStatus.mockResolvedValueOnce(job({ started_at: undefined, created_at: NaN }));
    await reportJobOutcome("j1");
    expect(m.track.mock.calls[1][1].duration_ms).toBeNull();
  });

  it("reports a failure and queues the banner, surviving a banner error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.notify.mockRejectedValue(new Error("outbox down"));
    m.getJobStatus.mockResolvedValue(job({ status: "failed", result: undefined }));
    await expect(reportJobOutcome("j1")).resolves.toEqual({
      status: 200,
      body: { reported: true },
    });
    expect(m.track).toHaveBeenCalledWith(
      "track_download_failed",
      { track_id: "t1", duration_ms: 3000 },
      { request: undefined },
    );
  });

  it("does not report analysis jobs, successes that downloaded nothing, or a second time", async () => {
    m.getJobStatus.mockResolvedValueOnce(job({ job_type: "analyze-local" }));
    await expect(reportJobOutcome("j1")).resolves.toMatchObject({ body: { reported: false } });
    m.getJobStatus.mockResolvedValueOnce(job({ result: {} }));
    await expect(reportJobOutcome("j1")).resolves.toMatchObject({ body: { reported: false } });
    m.getJobStatus.mockResolvedValueOnce(job());
    m.markOutcomeReported.mockResolvedValueOnce(false);
    await expect(reportJobOutcome("j1")).resolves.toMatchObject({ body: { reported: false } });
    expect(m.track).not.toHaveBeenCalled();
  });
});
