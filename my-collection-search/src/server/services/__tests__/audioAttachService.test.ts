import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  findTrack: vi.fn(),
  listAlternates: vi.fn(),
  isReferenced: vi.fn(),
  applyTrackUpdate: vi.fn(),
  createAnalyzeLocalJob: vi.fn(),
  createCoverArtJob: vi.fn(),
}));

vi.mock("@/server/repositories/trackRepository", () => ({
  trackRepository: { findTrackByTrackIdAndFriendId: m.findTrack },
}));
vi.mock("@/server/repositories/trackAudioFileRepository", () => ({
  trackAudioFileRepository: { listAlternates: m.listAlternates, isReferenced: m.isReferenced },
}));
vi.mock("@/server/services/trackUpdateService", () => ({ applyTrackUpdate: m.applyTrackUpdate }));
vi.mock("@/server/services/redisJobService", () => ({
  redisJobService: {
    createAnalyzeLocalJob: m.createAnalyzeLocalJob,
    createCoverArtJob: m.createCoverArtJob,
  },
}));

import { trackAudioMetadataService } from "../trackAudioMetadataService";
import {
  ATTACH_POLICIES,
  audioAttachService,
  audioLibraryDir,
  flacArgs,
  inspectAudioFile,
  safeTrackId,
  type AttachInput,
} from "../audioAttachService";

const probe = (codec: string, format: string) => ({
  streams: [{ codec_type: "audio", codec_name: codec }],
  format: { format_name: format },
});
const FLAC = probe("flac", "flac");
const MP3 = probe("mp3", "mp3");
const AAC = probe("aac", "mov,mp4,m4a,3gp,3g2,mj2");

let root: string;
let library: string;
let incoming: string;

const put = (name: string, content = "audio") =>
  fs.writeFileSync(path.join(library, name), content);
const exists = (name: string) => fs.existsSync(path.join(library, name));
const track = (extra: Record<string, unknown> = {}) => ({
  track_id: "t1",
  friend_id: 1,
  local_audio_url: null,
  audio_file_album_art_url: null,
  ...extra,
});
function incomingFile(content = "new") {
  const file = path.join(incoming, "dl.bin");
  fs.writeFileSync(file, content);
  return file;
}
const input = (extra: Partial<AttachInput> = {}): AttachInput => ({
  friend_id: 1,
  track_id: "t1",
  file: incomingFile(),
  source: "youtube",
  policy: "fill",
  ...extra,
});
const sentBody = () => m.applyTrackUpdate.mock.calls[0][0] as Record<string, unknown>;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "attach-"));
  library = path.join(root, "audio");
  incoming = path.join(root, "incoming");
  fs.mkdirSync(library);
  fs.mkdirSync(incoming);
  vi.stubEnv("AUDIO_DIR", library);
  vi.spyOn(trackAudioMetadataService, "runFfprobe").mockResolvedValue(FLAC);
  m.findTrack.mockResolvedValue(track());
  m.listAlternates.mockResolvedValue([]);
  m.isReferenced.mockResolvedValue(false);
  m.applyTrackUpdate.mockResolvedValue({ status: 200, body: {} });
  m.createAnalyzeLocalJob.mockResolvedValue("analysis-1");
  m.createCoverArtJob.mockResolvedValue("cover-1");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("helpers", () => {
  it("lists the three policies", () => {
    expect(ATTACH_POLICIES).toEqual(["fill", "replace", "keep_both_prefer_new"]);
  });

  it("keeps a track id from reaching a path as anything but a name", () => {
    expect(safeTrackId("123-A1")).toBe("123-A1");
    expect(safeTrackId("../../etc/passwd")).toBe("__.._etc_passwd");
    expect(safeTrackId(".hidden")).toBe("_hidden");
    expect(safeTrackId("")).toBe("_");
  });

  it("defaults the library to ./audio and builds the FLAC conversion", () => {
    vi.unstubAllEnvs();
    vi.stubEnv("AUDIO_DIR", "");
    expect(audioLibraryDir()).toBe(path.join(process.cwd(), "audio"));
    expect(flacArgs("in", "out").slice(-1)).toEqual(["out"]);
    expect(flacArgs("in", "out")).toEqual(expect.arrayContaining(["-c:a", "flac", "0:v?"]));
  });

  it("inspects a file without touching it", async () => {
    expect(await inspectAudioFile("x")).toEqual({
      ok: true,
      storage: { action: "keep", extension: "flac", lossless: true },
    });
    vi.mocked(trackAudioMetadataService.runFfprobe).mockResolvedValueOnce(probe("wmav2", "asf"));
    expect(await inspectAudioFile("x")).toEqual({ ok: false, code: "unsupported_format" });
    vi.mocked(trackAudioMetadataService.runFfprobe).mockRejectedValueOnce(new Error("bad"));
    expect(await inspectAudioFile("x")).toEqual({ ok: false, code: "not_readable" });
  });
});

describe("fill", () => {
  it("places the file as <track_id>.<ext>, updates the row and queues the jobs", async () => {
    const result = await audioAttachService.attach(
      input({ provider: "p1", provenance: { recording_id: 3 } }),
    );

    expect(result).toMatchObject({
      status: "attached",
      local_audio_url: "t1.flac",
      alternate_audio_url: null,
      primary_changed: true,
      removed: null,
      analysis_job_id: "analysis-1",
      cover_art_job_id: "cover-1",
      queue_errors: [],
    });
    expect(fs.readFileSync(path.join(library, "t1.flac"), "utf8")).toBe("new");
    expect(fs.statSync(path.join(library, "t1.flac")).mode & 0o777).toBe(0o644);
    // No temp file is left behind, and the incoming file was moved.
    expect(fs.readdirSync(library)).toEqual(["t1.flac"]);
    expect(fs.readdirSync(incoming)).toEqual([]);
    expect(sentBody()).toEqual({
      track_id: "t1",
      friend_id: 1,
      audio_source: "youtube",
      local_audio_url: "t1.flac",
      audio_provider: "p1",
      audio_provenance: { recording_id: 3 },
    });
    expect(m.applyTrackUpdate.mock.calls[0][1]).toBeInstanceOf(Request);
    expect(m.createAnalyzeLocalJob).toHaveBeenCalledWith({
      track_id: "t1",
      friend_id: 1,
      local_audio_url: "t1.flac",
    });
    expect(m.createCoverArtJob).toHaveBeenCalledWith({
      track_id: "t1",
      friend_id: 1,
      local_audio_url: "t1.flac",
    });
  });

  it("does nothing when the track already has audio", async () => {
    m.findTrack.mockResolvedValue(track({ local_audio_url: "old.mp3" }));
    const file = incomingFile();

    expect(await audioAttachService.attach(input({ file }))).toEqual({
      status: "skipped",
      reason: "has_audio",
    });
    expect(fs.existsSync(file)).toBe(true);
    expect(m.applyTrackUpdate).not.toHaveBeenCalled();
  });

  it("makes a FLAC already on the library's disk the primary of a lossy download", async () => {
    vi.mocked(trackAudioMetadataService.runFfprobe).mockResolvedValue(AAC);
    put("t1.flac", "lossless");

    const result = await audioAttachService.attach(input());

    // An AAC never displaces a FLAC: the FLAC becomes the primary, the AAC its alternate.
    expect(result).toMatchObject({ local_audio_url: "t1.flac", alternate_audio_url: "t1.m4a" });
    expect(sentBody()).toMatchObject({ local_audio_url: "t1.flac", alternate_audio_url: "t1.m4a" });
    expect(fs.readFileSync(path.join(library, "t1.flac"), "utf8")).toBe("lossless");
    expect(exists("t1.m4a")).toBe(true);
  });

  it("keeps an existing AAC beside a new lossless file", async () => {
    put("t1.m4a");
    const result = await audioAttachService.attach(input());
    expect(result).toMatchObject({ local_audio_url: "t1.flac", alternate_audio_url: "t1.m4a" });
  });

  it("leaves queueing out when asked, and skips cover art for a track with art", async () => {
    await audioAttachService.attach(input({ queue: { analysis: false, coverArt: false } }));
    expect(m.createAnalyzeLocalJob).not.toHaveBeenCalled();
    expect(m.createCoverArtJob).not.toHaveBeenCalled();

    m.findTrack.mockResolvedValue(track({ audio_file_album_art_url: "/art.jpg" }));
    await audioAttachService.attach(input());
    expect(m.createAnalyzeLocalJob).toHaveBeenCalledTimes(1);
    expect(m.createCoverArtJob).not.toHaveBeenCalled();
  });

  it("never writes over a file the track links as an alternate", async () => {
    vi.mocked(trackAudioMetadataService.runFfprobe).mockResolvedValue(AAC);
    m.listAlternates.mockResolvedValue([{ filename: "t1.m4a" }]);
    put("t1.m4a", "kept");

    const result = await audioAttachService.attach(input());

    if (result.status !== "attached") throw new Error("unreachable");
    expect(result.local_audio_url).toMatch(/^t1-[0-9a-f]{8}\.m4a$/);
    expect(fs.readFileSync(path.join(library, "t1.m4a"), "utf8")).toBe("kept");
  });

  it("reports a queueing failure without failing the attach", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    m.createAnalyzeLocalJob.mockRejectedValue("nope");
    m.createCoverArtJob.mockRejectedValue(new Error("redis down"));

    const result = await audioAttachService.attach(input());

    expect(result).toMatchObject({
      status: "attached",
      analysis_job_id: null,
      cover_art_job_id: null,
      queue_errors: ["analysis: nope", "cover_art: redis down"],
    });
    expect(errorSpy).toHaveBeenCalledTimes(2);
  });

  it("words a queueing failure whether it is an Error or not", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.createAnalyzeLocalJob.mockRejectedValue(new Error("redis down"));
    m.createCoverArtJob.mockRejectedValue("nope");
    const result = await audioAttachService.attach(input());
    expect(result).toMatchObject({ queue_errors: ["analysis: redis down", "cover_art: nope"] });
  });

  it("copies when the library is on another filesystem", async () => {
    const rename = fs.promises.rename.bind(fs.promises);
    vi.spyOn(fs.promises, "rename").mockImplementationOnce(async () => {
      throw Object.assign(new Error("cross-device"), { code: "EXDEV" });
    });
    const result = await audioAttachService.attach(input());

    expect(result.status).toBe("attached");
    expect(fs.readFileSync(path.join(library, "t1.flac"), "utf8")).toBe("new");
    // Copied, so the caller still has its file to clean up.
    expect(fs.readdirSync(incoming)).toEqual(["dl.bin"]);
    expect(rename).toBeDefined();
  });

  it("names a file for an unsafe track id safely", async () => {
    m.findTrack.mockResolvedValue(track({ track_id: "../x" }));
    const result = await audioAttachService.attach(input({ track_id: "../x" }));
    expect(result).toMatchObject({ local_audio_url: "__x.flac" });
    expect(fs.readdirSync(root).sort()).toEqual(["audio", "incoming"]);
  });
});

describe("replace", () => {
  beforeEach(() => {
    m.findTrack.mockResolvedValue(track({ local_audio_url: "old.mp3" }));
    put("old.mp3", "old");
  });

  it("makes the new file primary and deletes the old one after the row accepts it", async () => {
    m.applyTrackUpdate.mockImplementation(async () => {
      // Still there while the row is being updated.
      expect(exists("old.mp3")).toBe(true);
      return { status: 200, body: {} };
    });

    const result = await audioAttachService.attach(input({ policy: "replace" }));

    expect(result).toMatchObject({ local_audio_url: "t1.flac", removed: "old.mp3" });
    expect(exists("old.mp3")).toBe(false);
    expect(exists("t1.flac")).toBe(true);
    expect(sentBody()).not.toHaveProperty("alternate_audio_url");
  });

  it("keeps an old file another track still uses", async () => {
    m.isReferenced.mockResolvedValue(true);
    const result = await audioAttachService.attach(input({ policy: "replace" }));
    expect(result).toMatchObject({ status: "attached", removed: null });
    expect(exists("old.mp3")).toBe(true);
  });

  it("does not delete anything when the old file is already gone", async () => {
    fs.rmSync(path.join(library, "old.mp3"));
    const result = await audioAttachService.attach(input({ policy: "replace" }));
    expect(result).toMatchObject({ status: "attached", removed: null });
  });

  it("warns, and still succeeds, when the old file cannot be checked or removed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.isReferenced.mockRejectedValue(new Error("db"));
    expect(await audioAttachService.attach(input({ policy: "replace" }))).toMatchObject({
      status: "attached",
      removed: null,
    });
    expect(warn).toHaveBeenCalledWith(
      "Could not remove the replaced audio file:",
      expect.any(Error),
    );
  });

  it("warns about a removal failure other than a missing file", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(fs.promises, "unlink").mockRejectedValueOnce(
      Object.assign(new Error("busy"), { code: "EBUSY" }),
    );
    await audioAttachService.attach(input({ policy: "replace" }));
    expect(warn).toHaveBeenCalledWith("Cleanup warning:", expect.any(Error));
  });

  it("never overwrites the file the track uses: a same-name replacement gets a new name", async () => {
    m.findTrack.mockResolvedValue(track({ local_audio_url: "t1.flac" }));
    put("t1.flac", "old");

    const result = await audioAttachService.attach(input({ policy: "replace" }));

    expect(result).toMatchObject({ status: "attached", primary_changed: true, removed: "t1.flac" });
    if (result.status !== "attached") throw new Error("unreachable");
    expect(result.local_audio_url).toMatch(/^t1-[0-9a-f]{8}\.flac$/);
    expect(exists("t1.flac")).toBe(false);
  });

  it("uses a name of its own for naming: unique, and skips the FLAC rule", async () => {
    put("t1.flac", "lossless");
    vi.mocked(trackAudioMetadataService.runFfprobe).mockResolvedValue(MP3);

    const result = await audioAttachService.attach(
      input({ policy: "replace", naming: "unique", source: "upload" }),
    );

    expect(result).toMatchObject({ status: "attached", primary_changed: true });
    if (result.status !== "attached") throw new Error("unreachable");
    expect(result.local_audio_url).toMatch(/^audio_\d+_[0-9a-f-]{36}\.mp3$/);
    expect(exists("t1.flac")).toBe(true);
  });
});

describe("keep_both_prefer_new", () => {
  it("makes the new file primary and links the old one as the alternate", async () => {
    m.findTrack.mockResolvedValue(track({ local_audio_url: "old.mp3" }));
    put("old.mp3");

    const result = await audioAttachService.attach(input({ policy: "keep_both_prefer_new" }));

    expect(result).toMatchObject({
      local_audio_url: "t1.flac",
      alternate_audio_url: "old.mp3",
      removed: null,
    });
    expect(sentBody()).toMatchObject({
      local_audio_url: "t1.flac",
      alternate_audio_url: "old.mp3",
    });
    expect(exists("old.mp3")).toBe(true);
  });

  it("stores a same-named new file beside the old one", async () => {
    m.findTrack.mockResolvedValue(track({ local_audio_url: "t1.flac" }));
    put("t1.flac", "old");

    const result = await audioAttachService.attach(input({ policy: "keep_both_prefer_new" }));

    if (result.status !== "attached") throw new Error("unreachable");
    expect(result.local_audio_url).toMatch(/^t1-[0-9a-f]{8}\.flac$/);
    expect(result.alternate_audio_url).toBe("t1.flac");
    expect(fs.readFileSync(path.join(library, "t1.flac"), "utf8")).toBe("old");
  });

  it("never displaces a FLAC with lossy audio: the FLAC stays and no analysis is queued", async () => {
    vi.mocked(trackAudioMetadataService.runFfprobe).mockResolvedValue(MP3);
    m.findTrack.mockResolvedValue(track({ local_audio_url: "t1.flac" }));
    put("t1.flac", "lossless");

    const result = await audioAttachService.attach(input({ policy: "keep_both_prefer_new" }));

    expect(result).toMatchObject({
      local_audio_url: "t1.flac",
      alternate_audio_url: "t1.mp3",
      primary_changed: false,
    });
    expect(sentBody()).toEqual({
      track_id: "t1",
      friend_id: 1,
      audio_source: "youtube",
      alternate_audio_url: "t1.mp3",
    });
    expect(m.createAnalyzeLocalJob).not.toHaveBeenCalled();
    expect(m.createCoverArtJob).not.toHaveBeenCalled();
    expect(fs.readFileSync(path.join(library, "t1.flac"), "utf8")).toBe("lossless");
  });
});

describe("rejections leave the track untouched", () => {
  it("an unknown track", async () => {
    m.findTrack.mockResolvedValue(null);
    expect(await audioAttachService.attach(input())).toEqual({
      status: "rejected",
      code: "track_not_found",
      message: "Track not found",
    });
    expect(m.applyTrackUpdate).not.toHaveBeenCalled();
  });

  it("a file that does not probe", async () => {
    vi.mocked(trackAudioMetadataService.runFfprobe).mockRejectedValue(new Error("Invalid data"));
    const file = incomingFile();

    expect(await audioAttachService.attach(input({ file }))).toMatchObject({
      status: "rejected",
      code: "not_readable",
    });
    expect(fs.readdirSync(library)).toEqual([]);
    expect(fs.existsSync(file)).toBe(true);
    expect(m.applyTrackUpdate).not.toHaveBeenCalled();
    expect(m.createAnalyzeLocalJob).not.toHaveBeenCalled();
  });

  it("audio in a container the app does not serve", async () => {
    vi.mocked(trackAudioMetadataService.runFfprobe).mockResolvedValue(probe("wmav2", "asf"));
    expect(await audioAttachService.attach(input())).toMatchObject({
      code: "unsupported_format",
      message: "Unsupported audio format",
    });
    expect(fs.readdirSync(library)).toEqual([]);
  });

  it("a file that cannot be stored", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await audioAttachService.attach(input({ file: path.join(incoming, "missing") }));

    expect(result).toMatchObject({ status: "rejected", code: "store_failed" });
    expect(fs.readdirSync(library)).toEqual([]);
    expect(m.applyTrackUpdate).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
  });

  it("a row update that fails removes the file it placed and keeps the old one", async () => {
    m.findTrack.mockResolvedValue(track({ local_audio_url: "old.mp3" }));
    put("old.mp3");
    m.applyTrackUpdate.mockResolvedValue({ status: 400, body: { error: "bad alternate" } });

    const result = await audioAttachService.attach(input({ policy: "replace" }));

    expect(result).toEqual({
      status: "rejected",
      code: "update_failed",
      message: "Updating the track failed: bad alternate",
    });
    expect(fs.readdirSync(library)).toEqual(["old.mp3"]);
    expect(m.createAnalyzeLocalJob).not.toHaveBeenCalled();
  });

  it("a row update that throws, or fails without a message", async () => {
    m.applyTrackUpdate.mockRejectedValueOnce(new Error("db down"));
    expect(await audioAttachService.attach(input())).toMatchObject({
      message: "Updating the track failed: db down",
    });
    m.applyTrackUpdate.mockRejectedValueOnce("odd");
    expect(await audioAttachService.attach(input())).toMatchObject({
      message: "Updating the track failed: odd",
    });
    m.applyTrackUpdate.mockResolvedValueOnce({ status: 404, body: {} });
    expect(await audioAttachService.attach(input())).toMatchObject({
      message: "Updating the track failed: 404",
    });
    expect(fs.readdirSync(library)).toEqual([]);
  });
});
