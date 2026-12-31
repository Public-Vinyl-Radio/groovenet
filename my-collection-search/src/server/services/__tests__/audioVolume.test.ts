import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  audioDir,
  checkMovable,
  excludedDirs,
  trashDir,
  walk,
  type DiskFile,
} from "../audioVolume";

let base: string;
let root: string;
const OLD = new Date("2026-01-01T00:00:00Z");

function put(rel: string, mtime: Date = OLD, dir = root) {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "x");
  fs.utimesSync(full, mtime, mtime);
  return full;
}

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "volume-"));
  root = path.join(base, "audio");
  fs.mkdirSync(root);
  vi.stubEnv("AUDIO_DIR", root);
  vi.stubEnv("AUDIO_INGEST_DIR", path.join(root, "ingest"));
  vi.stubEnv("SET_RECORDINGS_DIR", path.join(root, "sets"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(base, { recursive: true, force: true });
});

describe("the audio volume", () => {
  it("excludes the trash and other services' folders, and defaults to /app/audio", () => {
    expect(excludedDirs()).toContain(trashDir());
    expect(trashDir()).toBe(path.join(root, ".trash"));
    vi.stubEnv("AUDIO_DIR", "");
    expect(audioDir()).toBe("/app/audio");
  });

  it("walks audio files, skipping the trash, fresh files and non-audio", async () => {
    put("a.mp3");
    put("sub/b.flac");
    put(".trash/20260101T000000Z-aaaa/files/c.mp3");
    put("cover.jpg");
    put("fresh.mp3", new Date());
    const out: DiskFile[] = [];
    await walk(root, excludedDirs(), Date.now(), out);
    expect(out.map((f) => path.relative(root, f.full)).sort()).toEqual(["a.mp3", "sub/b.flac"]);
  });
});

describe("checkMovable", () => {
  const now = () => Date.now();

  it("accepts an old audio file, by relative or absolute path", async () => {
    const full = put("sub/a.mp3");
    const rel = await checkMovable("sub/a.mp3", now());
    expect(rel).toMatchObject({ ok: true, rel: path.join("sub", "a.mp3"), size: 1 });
    expect(await checkMovable(full)).toMatchObject({ ok: true });
  });

  it("refuses traversal, the trash and the other services' folders", async () => {
    put("../outside.mp3", OLD, root);
    put("ingest/chunk.wav");
    put(".trash/b/files/x.mp3");
    for (const bad of [
      "../outside.mp3",
      "/etc/passwd",
      "ingest/chunk.wav",
      ".trash/b/files/x.mp3",
    ]) {
      expect(await checkMovable(bad, now())).toEqual({ ok: false, reason: "outside_audio_dir" });
    }
  });

  it("refuses a symlinked file and a file inside a symlinked directory", async () => {
    const target = put("real.mp3", OLD, base);
    fs.symlinkSync(target, path.join(root, "link.mp3"));
    fs.mkdirSync(path.join(base, "elsewhere"));
    put("in.mp3", OLD, path.join(base, "elsewhere"));
    fs.symlinkSync(path.join(base, "elsewhere"), path.join(root, "dirlink"));
    expect(await checkMovable("link.mp3", now())).toEqual({
      ok: false,
      reason: "outside_audio_dir",
    });
    expect(await checkMovable("dirlink/in.mp3", now())).toEqual({
      ok: false,
      reason: "outside_audio_dir",
    });
  });

  it("reports missing files, directories, non-audio and recent writes", async () => {
    fs.mkdirSync(path.join(root, "dir"));
    put("note.txt");
    put("fresh.mp3", new Date());
    expect(await checkMovable("nope.mp3", now())).toEqual({ ok: false, reason: "not_found" });
    expect(await checkMovable("dir", now())).toEqual({ ok: false, reason: "not_found" });
    expect(await checkMovable("note.txt", now())).toEqual({
      ok: false,
      reason: "not_an_audio_file",
    });
    expect(await checkMovable("fresh.mp3", now())).toEqual({
      ok: false,
      reason: "recently_modified",
    });
  });

  it("uses the real clock when none is given", async () => {
    put("a.mp3");
    expect(await checkMovable("a.mp3")).toMatchObject({ ok: true });
  });

  it("treats an unreadable volume as not found", async () => {
    put("a.mp3");
    const realpath = vi.spyOn(fs.promises, "realpath").mockRejectedValue(new Error("gone"));
    expect(await checkMovable("a.mp3", now())).toEqual({ ok: false, reason: "not_found" });
    realpath.mockRestore();
  });
});
