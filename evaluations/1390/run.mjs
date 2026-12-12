#!/usr/bin/env node
/**
 * #1390: runs both arms against a running app with OPENAI_API_KEY set.
 *
 *   node evaluations/1390/run.mjs --base-url http://localhost:3000 --friend-id 6 \
 *     --albums evaluations/1390/albums.json --out evaluations/1390/results.json
 *
 * albums.json is a list of Discogs release ids. Per track calls run one after
 * another, as the wizard makes them; the wall time is their sum.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { buildTrackMetadataPrompt } from "../../my-collection-search/src/lib/prompts.ts";
import { addUsage, DEFAULT_PRICES, emptyUsage, renderSummary, summarise } from "./lib.mjs";

const { values } = parseArgs({
  options: {
    "base-url": { type: "string", default: "http://localhost:3000" },
    "friend-id": { type: "string" },
    albums: { type: "string", default: new URL("albums.json", import.meta.url).pathname },
    out: { type: "string", default: new URL("results.json", import.meta.url).pathname },
    "album-only": { type: "boolean", default: false },
    "price-input": { type: "string" },
    "price-output": { type: "string" },
    "price-search": { type: "string" },
  },
});
if (!values["friend-id"]) throw new Error("--friend-id is required");
const base = values["base-url"].replace(/\/$/, "");
const friendId = Number(values["friend-id"]);
const prices = {
  input_per_mtok: Number(values["price-input"] ?? DEFAULT_PRICES.input_per_mtok),
  output_per_mtok: Number(values["price-output"] ?? DEFAULT_PRICES.output_per_mtok),
  per_search_call: Number(values["price-search"] ?? DEFAULT_PRICES.per_search_call),
};

async function call(path, init) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path}: ${res.status} ${body.error ?? ""}`);
  return body;
}

const releaseIds = JSON.parse(readFileSync(values.albums, "utf8"));
const { prompt: basePrompt = "" } = await call(`/api/settings/ai-prompt?friend_id=${friendId}`);
const albums = [];
for (const releaseId of releaseIds) {
  const detail = await call(`/api/albums/${encodeURIComponent(releaseId)}?friend_id=${friendId}`);
  const tracks = detail.tracks ?? [];
  const album = detail.album ?? {};
  process.stderr.write(`${releaseId}: ${tracks.length} tracks\n`);

  let perTrackUsage = emptyUsage();
  const perTrack = {};
  const startTrack = performance.now();
  for (const track of values["album-only"] ? [] : tracks) {
    try {
      const out = await call("/api/providers/openai/track-metadata", {
        method: "POST",
        body: JSON.stringify({
          prompt: buildTrackMetadataPrompt(track, basePrompt),
          friend_id: friendId,
          track_id: track.track_id,
        }),
      });
      perTrackUsage = addUsage(perTrackUsage, out.usage);
      perTrack[track.track_id] = out;
    } catch (error) {
      process.stderr.write(`  per-track ${track.track_id}: ${error.message}\n`);
    }
  }
  const perTrackMs = performance.now() - startTrack;

  const startAlbum = performance.now();
  let perAlbum = { tracks: {}, usage: emptyUsage() };
  try {
    perAlbum = await call("/api/providers/openai/album-metadata", {
      method: "POST",
      body: JSON.stringify({
        friend_id: friendId,
        track_ids: tracks.map((t) => t.track_id),
        prompt: basePrompt,
      }),
    });
  } catch (error) {
    process.stderr.write(`  per-album: ${error.message}\n`);
  }
  const perAlbumMs = performance.now() - startAlbum;

  albums.push({
    release_id: releaseId,
    title: album.title ?? tracks[0]?.album,
    artist: album.artist ?? tracks[0]?.artist,
    per_track: { usage: perTrackUsage, ms: perTrackMs },
    per_album: { usage: perAlbum.usage, ms: perAlbumMs },
    tracks: tracks.map((t) => ({
      track_id: t.track_id,
      title: t.title,
      position: t.position,
      per_track: perTrack[t.track_id] ?? null,
      per_album: perAlbum.tracks?.[t.track_id] ?? null,
    })),
  });
}

const results = { kind: "1390-results", schema_version: 1, prices, albums };
writeFileSync(values.out, `${JSON.stringify(results, null, 2)}\n`);
process.stdout.write(renderSummary(summarise(results, prices)));
