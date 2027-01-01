import assert from "node:assert/strict";
import { test } from "node:test";
import { bundleInfo, bundleProblems } from "../lib/bundle.mjs";

const manifest = { albums: [{ tracks: [1, 2, 3] }, { tracks: [1, 2] }] };

test("bundle.json records the counts and which manifest it was built from", () => {
  const info = bundleInfo(manifest, "{}", {
    audioFiles: 5,
    coverFiles: 2,
    bytes: 10,
    imageTag: "v1",
    now: "2027-01-01T00:00:00Z",
  });
  assert.equal(info.albums, 2);
  assert.equal(info.tracks, 5);
  assert.equal(info.manifest_sha256.length, 64);
  assert.deepEqual(bundleProblems(info), []);
});

test("a bundle missing audio or covers is refused", () => {
  const info = bundleInfo(manifest, "{}", {
    audioFiles: 4,
    coverFiles: 1,
    bytes: 0,
    imageTag: "v1",
    now: "x",
  });
  assert.equal(bundleProblems(info).length, 2);
});
