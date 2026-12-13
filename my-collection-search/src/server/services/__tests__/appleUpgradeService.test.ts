import { beforeEach, describe, expect, it, vi } from "vitest";

const jobs = vi.hoisted(() => ({ createAppleUpgradeJob: vi.fn(), getAllJobs: vi.fn() }));
const repo = vi.hoisted(() => ({
  listAppleUpgradeCandidates: vi.fn(),
  findTrackByTrackIdAndFriendId: vi.fn(),
}));
vi.mock("@/server/services/redisJobService", () => ({ redisJobService: jobs }));
vi.mock("@/server/repositories/trackRepository", () => ({ trackRepository: repo }));

import { AppleUpgradeError, appleUpgradeService } from "../appleUpgradeService";

const cand = (id: string, friend = 1) => ({
  track_id: id,
  friend_id: friend,
  release_id: "r",
  apple_music_url: "https://music.apple.com/x",
  local_audio_url: `${id}.opus`,
});
const job = (id: string, status: string, type = "apple-upgrade", friend = 1) => ({
  job_type: type,
  status,
  track_id: id,
  friend_id: friend,
});

beforeEach(() => {
  vi.resetAllMocks();
  jobs.getAllJobs.mockResolvedValue([]);
  jobs.createAppleUpgradeJob.mockImplementation(async (c) => `job-${c.track_id}`);
});

describe("queueTrack", () => {
  it("queues a job carrying only the Apple URL and the file being replaced", async () => {
    repo.listAppleUpgradeCandidates.mockResolvedValue([cand("t1")]);
    expect(await appleUpgradeService.queueTrack({ track_id: "t1", friend_id: 1 })).toBe("job-t1");
    expect(jobs.createAppleUpgradeJob).toHaveBeenCalledWith(cand("t1"));
  });

  it("refuses a track that is not a YouTube/SoundCloud file with an Apple link", async () => {
    repo.listAppleUpgradeCandidates.mockResolvedValue([]);
    repo.findTrackByTrackIdAndFriendId.mockResolvedValue({ track_id: "t1" });
    await expect(
      appleUpgradeService.queueTrack({ track_id: "t1", friend_id: 1 }),
    ).rejects.toMatchObject({
      code: "not_eligible",
    });
    expect(jobs.createAppleUpgradeJob).not.toHaveBeenCalled();
  });

  it("reports a missing track", async () => {
    repo.listAppleUpgradeCandidates.mockResolvedValue([]);
    repo.findTrackByTrackIdAndFriendId.mockResolvedValue(null);
    const error = await appleUpgradeService
      .queueTrack({ track_id: "x", friend_id: 1 })
      .catch((e) => e);
    expect(error).toBeInstanceOf(AppleUpgradeError);
    expect(error.code).toBe("not_found");
  });

  it.each(["queued", "processing"])(
    "will not queue a second job while one is %s",
    async (status) => {
      repo.listAppleUpgradeCandidates.mockResolvedValue([cand("t1")]);
      jobs.getAllJobs.mockResolvedValue([job("t1", status)]);
      await expect(
        appleUpgradeService.queueTrack({ track_id: "t1", friend_id: 1 }),
      ).rejects.toMatchObject({
        code: "in_progress",
      });
    },
  );

  it("allows a retry after a failed or finished job", async () => {
    repo.listAppleUpgradeCandidates.mockResolvedValue([cand("t1")]);
    jobs.getAllJobs.mockResolvedValue([job("t1", "failed"), job("t1", "completed")]);
    await appleUpgradeService.queueTrack({ track_id: "t1", friend_id: 1 });
    expect(jobs.createAppleUpgradeJob).toHaveBeenCalledOnce();
  });
});

describe("bulk", () => {
  beforeEach(() => {
    repo.listAppleUpgradeCandidates.mockResolvedValue([
      cand("a"),
      cand("b"),
      cand("c"),
      cand("d", 2),
    ]);
    jobs.getAllJobs.mockResolvedValue([
      job("b", "processing"),
      job("c", "processing", "download"), // a plain download is not an upgrade
      job("d", "queued", "apple-upgrade", 1), // other friend's track of the same id
    ]);
  });

  it("counts candidates and those already running", async () => {
    expect(await appleUpgradeService.countCandidates()).toEqual({ candidates: 4, in_progress: 1 });
  });

  it("queues every idle candidate, skipping the running one", async () => {
    const result = await appleUpgradeService.queueAll(100);
    expect(result).toEqual({
      queued: 3,
      skipped_in_progress: 1,
      job_ids: ["job-a", "job-c", "job-d"],
    });
  });

  it("never queues more than the confirmed limit", async () => {
    const result = await appleUpgradeService.queueAll(2);
    expect(result.queued).toBe(2);
    expect(jobs.createAppleUpgradeJob).toHaveBeenCalledTimes(2);
  });
});
