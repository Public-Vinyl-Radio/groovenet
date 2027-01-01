#!/usr/bin/env node
// Writes <bundle>/bundle.json after stack.sh export. Refuses a bundle that is missing audio or covers.
//   node demo/seed/bundle-info.mjs <bundle dir> [image tag]
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleInfo, bundleProblems } from "../lib/bundle.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = process.argv[2];
if (!dir) {
  console.error("usage: bundle-info.mjs <bundle dir> [image tag]");
  process.exit(2);
}
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)],
  );
const audio = walk(join(dir, "audio")).filter((f) => !f.includes("/.incoming/"));
const covers = walk(join(dir, "covers"));
const manifestText = readFileSync(join(root, "manifest.json"), "utf8");
const info = bundleInfo(JSON.parse(manifestText), manifestText, {
  audioFiles: audio.length,
  coverFiles: covers.length,
  bytes: [...audio, ...covers, join(dir, "db.dump")].reduce((n, f) => n + statSync(f).size, 0),
  imageTag: process.argv[3] ?? "unknown",
  now: new Date().toISOString(),
});
const problems = bundleProblems(info);
if (problems.length) {
  console.error(`bundle is incomplete: ${problems.join("; ")}`);
  process.exit(1);
}
writeFileSync(join(dir, "bundle.json"), `${JSON.stringify(info, null, 2)}\n`);
console.log(
  `bundle.json: ${info.albums} albums, ${info.tracks} tracks, ${(info.bytes / 1e9).toFixed(2)} GB`,
);
