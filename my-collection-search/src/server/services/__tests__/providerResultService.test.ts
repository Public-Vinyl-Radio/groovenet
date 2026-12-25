import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ dir: "" }));
const queue = vi.hoisted(() => ({
  get: vi.fn(),
  release: vi.fn(),
  retryOrFail: vi.fn(),
  removeIncomingDir: vi.fn(),
}));
const attachSvc = vi.hoisted(() => ({ attach: vi.fn() }));
const jobs = vi.hoisted(() => ({ updateJob: vi.fn() }));
const outcome = vi.hoisted(() => ({ reportJobOutcome: vi.fn() }));

vi.mock("@/server/services/providerJobService", () => ({
  providerJobService: { get: queue.get, release: queue.release, retryOrFail: queue.retryOrFail },
  removeIncomingDir: queue.removeIncomingDir,
  incomingRoot: (id: string) => path.join(state.dir, ".incoming", id),
}));
vi.mock("@/server/services/audioAttachService", () => ({ audioAttachService: attachSvc }));
vi.mock("@/server/services/redisJobService", () => ({ redisJobService: jobs }));
vi.mock("@/server/services/jobOutcomeService", () => outcome);

import { locate, providerResultService } from "../providerResultService";

const record = (over: Record<string, unknown> = {}, tracks?: unknown[]) => ({
  job: {
    contract: 1,
    job_id: "job-1",
    provider: "apple-music",
    op: "fetch",
    scope: "track",
    attempt: 1,
    lease_seconds: 90,
    target: {
      friend_id: 1,
      release_id: "r1",
      tracks: tracks ?? [
        {
          track_id: "t1",
          position: "A1",
          title: "S",
          artist: "A",
          duration_seconds: null,
          isrc: null,
          links: {},
        },
      ],
    },
    source: { url: "https://music.apple.com/x", link_kind: "apple_music" },
    output: { dir: "job-1-1" },
    ...over,
  },
  chain: [],
  max_attempts: 3,
});

const done = (over: Record<string, unknown> = {}) => ({
  status: "completed",
  files: [{ path: "t1.flac", format: "flac", bytes: 5 }],
  ...over,
});

const attached = (over: Record<string, unknown> = {}) => ({
  status: "attached",
  local_audio_url: "t1.flac",
  alternate_audio_url: null,
  analysis_job_id: "analysis-1",
  queue_errors: [],
  ...over,
});

let outDir: string;
const request = new Request("http://app/");

beforeEach(async () => {
  vi.resetAllMocks();
  state.dir = await mkdtemp(path.join(os.tmpdir(), "provider-result-"));
  outDir = path.join(state.dir, ".incoming", "apple-music", "job-1-1");
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, "t1.flac"), "audio");
  queue.get.mockResolvedValue(record());
  queue.release.mockResolvedValue(true);
  queue.retryOrFail.mockResolvedValue("failed");
  attachSvc.attach.mockResolvedValue(attached());
  outcome.reportJobOutcome.mockResolvedValue({ status: 200, body: { reported: true } });
});

afterEach(() => rm(state.dir, { recursive: true, force: true }));

describe("rejections before anything is touched", () => {
  it("404 for an unknown job", async () => {
    queue.get.mockResolvedValue(null);
    await expect(providerResultService.record("nope", done())).resolves.toEqual({
      ok: false,
      status: 404,
      error: "No such job",
    });
  });

  it("400 for a match job, which this release never queues", async () => {
    queue.get.mockResolvedValue(record({ op: "match" }));
    const out = await providerResultService.record("job-1", done());
    expect(out).toMatchObject({ ok: false, status: 400 });
    expect(queue.release).not.toHaveBeenCalled();
  });

  it("400 for a result that does not parse, and keeps the lease", async () => {
    const out = await providerResultService.record("job-1", { status: "failed", files: [] });
    expect(out).toMatchObject({ ok: false, status: 400, error: expect.stringContaining("error") });
    const empty = await providerResultService.record("job-1", 7);
    expect(empty).toMatchObject({ ok: false, status: 400, error: expect.stringContaining("body") });
    expect(queue.release).not.toHaveBeenCalled();
  });

  it("409 and cleanup when the lease is already gone", async () => {
    queue.release.mockResolvedValue(false);
    const out = await providerResultService.record("job-1", done());
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(queue.removeIncomingDir).toHaveBeenCalledWith("apple-music", "job-1-1");
    expect(attachSvc.attach).not.toHaveBeenCalled();
  });
});

describe("a failed result", () => {
  it("hands the failure to retry-or-fail and reports what it did", async () => {
    queue.retryOrFail.mockResolvedValueOnce("requeued").mockResolvedValueOnce("failed");
    const body = {
      status: "failed",
      files: [],
      error: { code: "rate_limited", message: "slow down", retryable: true },
    };
    await expect(providerResultService.record("job-1", body, request)).resolves.toEqual({
      ok: true,
      response: { outcome: "requeued" },
    });
    expect(queue.retryOrFail).toHaveBeenCalledWith(
      expect.anything(),
      { message: "slow down", retryable: true, code: "rate_limited" },
      request,
    );
    await expect(providerResultService.record("job-1", body)).resolves.toEqual({
      ok: true,
      response: { outcome: "failed" },
    });
  });
});

describe("a completed result", () => {
  it("attaches the file and records a completed job with the legacy-readable result", async () => {
    const out = await providerResultService.record(
      "job-1",
      done({
        source: { url: "https://music.apple.com/real", provider_ref: "123" },
        quality_fallback: { requested: "lossless", delivered: "aac", reason: "wrapper_signed_out" },
      }),
      request,
    );

    expect(out).toEqual({ ok: true, response: { outcome: "completed" } });
    expect(attachSvc.attach).toHaveBeenCalledWith({
      friend_id: 1,
      track_id: "t1",
      file: path.join(outDir, "t1.flac"),
      source: "apple_music",
      provider: "apple-music",
      provenance: {
        job_id: "job-1",
        link_kind: "apple_music",
        url: "https://music.apple.com/real",
        provider_ref: "123",
      },
      policy: "keep_both_prefer_new",
      queue: { coverArt: false },
      request,
    });
    const [, fields, options] = jobs.updateJob.mock.calls[0];
    expect(fields).toMatchObject({ status: "completed", progress: 100 });
    expect(JSON.parse(fields.result)).toEqual({
      success: true,
      local_audio_url: "t1.flac",
      track_id: "t1",
      friend_id: 1,
      provider: "apple-music",
      link_kind: "apple_music",
      downloader: "gamdl",
      source_url_key: "apple_music_url",
      analysis_status: "queued",
      analysis_job_id: "analysis-1",
      fallback: "aac",
      fallback_reason: "wrapper_signed_out",
    });
    expect(options).toEqual({ terminal: true, logs: ["Queued analysis job analysis-1"] });
    expect(queue.removeIncomingDir).toHaveBeenCalledWith("apple-music", "job-1-1");
    expect(outcome.reportJobOutcome).toHaveBeenCalledWith("job-1", request);
  });

  it("replaces when the job is an upgrade, and records an unknown source for a provider's own kind", async () => {
    queue.get.mockResolvedValue(
      record({
        replace: { local_audio_url: "t1.m4a" },
        source: { url: "https://b", link_kind: "bandcamp" },
      }),
    );
    await providerResultService.record("job-1", done());
    expect(attachSvc.attach).toHaveBeenCalledWith(
      expect.objectContaining({ policy: "replace", source: "unknown", provider: "apple-music" }),
    );
  });

  it("names another provider's own id as the downloader, with no url key for a kind it declared", async () => {
    queue.get.mockResolvedValue(
      record({ provider: "yt-dlp", source: { url: "https://b", link_kind: "bandcamp" } }),
    );
    const other = path.join(state.dir, ".incoming", "yt-dlp", "job-1-1");
    await mkdir(other, { recursive: true });
    await writeFile(path.join(other, "t1.flac"), "audio");
    await providerResultService.record("job-1", done());
    const result = JSON.parse(jobs.updateJob.mock.calls[0][1].result);
    expect(result).toMatchObject({
      provider: "yt-dlp",
      downloader: "yt-dlp",
      link_kind: "bandcamp",
    });
    expect(result).not.toHaveProperty("source_url_key");
  });

  it("uses the job's source for provenance when the provider reports none, and none for a sourceless job", async () => {
    await providerResultService.record("job-1", done());
    expect(attachSvc.attach.mock.calls[0][0].provenance.url).toBe("https://music.apple.com/x");

    queue.get.mockResolvedValue(record({ source: null }));
    await providerResultService.record("job-1", done());
    expect(attachSvc.attach.mock.calls[1][0]).toMatchObject({
      source: "unknown",
      provenance: { link_kind: null, url: null },
    });
  });

  it("does not call a fallback to a lossless format a fallback", async () => {
    await providerResultService.record(
      "job-1",
      done({ quality_fallback: { requested: "lossless", delivered: "flac", reason: "x" } }),
    );
    const result = JSON.parse(jobs.updateJob.mock.calls[0][1].result);
    expect(result).not.toHaveProperty("fallback");
  });

  it("maps any other fallback reason to download_error", async () => {
    await providerResultService.record(
      "job-1",
      done({ quality_fallback: { requested: "lossless", delivered: "AAC", reason: "other" } }),
    );
    expect(JSON.parse(jobs.updateJob.mock.calls[0][1].result).fallback_reason).toBe(
      "download_error",
    );
  });

  it("records an analysis failure, and the alternate that was kept", async () => {
    attachSvc.attach.mockResolvedValue(
      attached({ analysis_job_id: null, alternate_audio_url: "t1.m4a", queue_errors: ["boom"] }),
    );
    await providerResultService.record("job-1", done());
    const [, fields, options] = jobs.updateJob.mock.calls[0];
    expect(fields).toMatchObject({ analysis_error: "Failed to enqueue analysis job" });
    expect(JSON.parse(fields.result)).toMatchObject({
      analysis_status: "failed",
      analysis_error: "Failed to enqueue analysis job",
    });
    expect(options.logs).toEqual(["Keeping t1.m4a beside t1.flac"]);
  });

  it("logs, and still completes, when the outcome cannot be reported", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    outcome.reportJobOutcome.mockRejectedValue(new Error("analytics down"));
    await expect(providerResultService.record("job-1", done())).resolves.toMatchObject({
      ok: true,
    });
    expect(error).toHaveBeenCalled();
  });

  it("maps files to tracks by id, then position, and skips what matches none", async () => {
    queue.get.mockResolvedValue(
      record({}, [
        {
          track_id: "t1",
          position: "A1",
          title: "",
          artist: "",
          duration_seconds: null,
          isrc: null,
          links: {},
        },
        {
          track_id: "t2",
          position: "A2",
          title: "",
          artist: "",
          duration_seconds: null,
          isrc: null,
          links: {},
        },
      ]),
    );
    for (const name of ["a.flac", "b.flac", "c.flac", "d.flac"]) {
      await writeFile(path.join(outDir, name), "x");
    }
    const out = await providerResultService.record(
      "job-1",
      done({
        files: [
          { path: "a.flac", track_id: "t2", format: "flac", bytes: 1 },
          { path: "b.flac", position: "A1", format: "flac", bytes: 1 },
          { path: "c.flac", track_id: "other", format: "flac", bytes: 1 },
          { path: "d.flac", format: "flac", bytes: 1 },
        ],
      }),
    );
    expect(out).toMatchObject({ ok: true });
    expect(attachSvc.attach.mock.calls.map((c) => c[0].track_id)).toEqual(["t2", "t1"]);
    const logs = jobs.updateJob.mock.calls[0][2].logs as string[];
    expect(logs.filter((l) => l.startsWith("Skipped:"))).toHaveLength(2);
  });

  it("refuses a file outside the output directory, a missing one, and a directory", async () => {
    await mkdir(path.join(outDir, "dir.flac"));
    await writeFile(path.join(state.dir, "secret.flac"), "x");
    // A symlink inside the directory pointing out of it is not a regular file either.
    await symlink(path.join(state.dir, "secret.flac"), path.join(outDir, "link.flac"));
    const out = await providerResultService.record(
      "job-1",
      done({
        files: [
          { path: "../secret.flac", format: "flac", bytes: 1 },
          { path: "gone.flac", format: "flac", bytes: 1 },
          { path: "dir.flac", format: "flac", bytes: 1 },
          { path: "link.flac", format: "flac", bytes: 1 },
        ],
      }),
    );
    // ".." fails the contract itself.
    expect(out).toMatchObject({ ok: false, status: 400 });

    queue.release.mockResolvedValue(true);
    await providerResultService.record(
      "job-1",
      done({
        files: [
          { path: "gone.flac", format: "flac", bytes: 1 },
          { path: "dir.flac", format: "flac", bytes: 1 },
          { path: "link.flac", format: "flac", bytes: 1 },
        ],
      }),
    );
    expect(attachSvc.attach).not.toHaveBeenCalled();
    expect(queue.retryOrFail).toHaveBeenCalledWith(
      expect.anything(),
      { message: "gone.flac is missing", retryable: false },
      undefined,
    );
  });

  it("fails over to the next source when the attach rejects the file", async () => {
    attachSvc.attach.mockResolvedValue({
      status: "rejected",
      code: "not_readable",
      message: "not audio",
    });
    queue.retryOrFail.mockResolvedValue("requeued");
    const out = await providerResultService.record("job-1", done());
    expect(out).toEqual({ ok: true, response: { outcome: "requeued" } });
    expect(queue.retryOrFail).toHaveBeenCalledWith(
      expect.anything(),
      { message: "not audio", retryable: false },
      undefined,
    );
  });

  it("fails a completed result that carries no files", async () => {
    await providerResultService.record("job-1", done({ files: [] }));
    expect(queue.retryOrFail).toHaveBeenCalledWith(
      expect.anything(),
      { message: "the provider returned no usable audio file", retryable: false },
      undefined,
    );
  });
});

describe("locate", () => {
  it("refuses a path that resolves outside the output directory, whatever the contract said", async () => {
    await expect(
      locate(record() as never, { path: "../../x.flac", format: "flac", bytes: 1 }),
    ).resolves.toEqual({ ok: false, reason: "../../x.flac is outside the output directory" });
    await expect(
      locate(record() as never, { path: "/etc/passwd", format: "flac", bytes: 1 }),
    ).resolves.toMatchObject({ ok: false });
  });
});

describe("files that cannot be placed", () => {
  it("skips a position no track has, and a file the attach left alone", async () => {
    await writeFile(path.join(outDir, "b.flac"), "x");
    attachSvc.attach.mockResolvedValueOnce({ status: "skipped", reason: "has_audio" });
    attachSvc.attach.mockResolvedValueOnce(attached());
    const out = await providerResultService.record(
      "job-1",
      done({
        files: [
          { path: "t1.flac", format: "flac", bytes: 1 },
          { path: "b.flac", position: "Z9", format: "flac", bytes: 1 },
          { path: "t1.flac", position: "A1", format: "flac", bytes: 1 },
        ],
      }),
    );
    expect(out).toMatchObject({ ok: true, response: { outcome: "completed" } });
    const logs = jobs.updateJob.mock.calls[0][2].logs as string[];
    expect(logs).toContain("Skipped: t1.flac: the track already has audio");
    expect(logs).toContain("Skipped: b.flac does not match a track of this job");
  });
});
