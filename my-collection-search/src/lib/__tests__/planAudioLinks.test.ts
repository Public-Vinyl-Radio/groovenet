import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planAudioLinks } from "../planAudioLinks";

// Case for case with TestPlanAudioLinks in download-worker/tests/test_jobs_download.py:
// the same four fixtures against real files, an empty file standing in for "not a copy".
describe("planAudioLinks (#1310, ported from plan_audio_links)", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "plan-audio-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const put = (name: string, size = 10) => fs.writeFileSync(path.join(dir, name), "x".repeat(size));
  const hasFile = (name: string) => {
    try {
      const stat = fs.statSync(path.join(dir, name));
      return stat.isFile() && stat.size > 0;
    } catch {
      return false;
    }
  };

  it("keeps an existing AAC beside a lossless download", () => {
    put("t.m4a");
    expect(planAudioLinks("t", "t.flac", hasFile)).toEqual({
      primary: "t.flac",
      alternate: "t.m4a",
    });
  });

  it("gives a lossless download with no AAC no alternate (an empty file is not a copy)", () => {
    put("t.m4a", 0);
    expect(planAudioLinks("t", "t.flac", hasFile)).toEqual({ primary: "t.flac", alternate: null });
  });

  it("never lets an AAC download replace an existing FLAC", () => {
    put("t.flac");
    expect(planAudioLinks("t", "t.m4a", hasFile)).toEqual({
      primary: "t.flac",
      alternate: "t.m4a",
    });
  });

  it("makes a lone download its own primary", () => {
    expect(planAudioLinks("t", "t.m4a", hasFile)).toEqual({ primary: "t.m4a", alternate: null });
  });

  it("finds an mp3 or aac sibling too, in m4a, mp3, aac order", () => {
    put("t.aac");
    put("t.mp3");
    expect(planAudioLinks("t", "t.flac", hasFile).alternate).toBe("t.mp3");
    expect(planAudioLinks("t", "T.FLAC", (n) => n === "t.m4a").alternate).toBe("t.m4a");
  });

  it("treats a name with no extension as lossy", () => {
    expect(planAudioLinks("t", "t", () => false)).toEqual({ primary: "t", alternate: null });
    expect(planAudioLinks("t", ".flac", () => false)).toEqual({
      primary: ".flac",
      alternate: null,
    });
  });
});
