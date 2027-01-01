#!/usr/bin/env node
// Seeds a running, EMPTY Groovenet with the licensed demo library (#1657).
//
//   node demo/seed/build.mjs --app http://127.0.0.1:38500 [--cache demo/.cache] [--limit N] [--concurrency 2]
//
// What it does, in order: downloads every source file in demo/manifest.json (checked against the
// MD5 the source publishes), transcodes to AAC, creates a library "demo" with one vinyl-style album
// per manifest entry (A/B sides), uploads each track so Essentia analyses it, then adds a household
// profile named Demo with ratings, playlists and spins, all made with that profile's own token.
//
// Reproducible: the manifest is pinned, selection uses a fixed PRNG seed. Idempotent: progress is kept in
// <cache>/state.json, so a rerun only does what is missing, and it refuses a server whose library
// already holds albums it did not create (so it can never seed a real library).
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { albumNotes } from "../lib/licence.mjs";
import { mulberry32, pick, sides, shuffled } from "../lib/select.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback) =>
  argv.includes(`--${name}`) ? argv[argv.indexOf(`--${name}`) + 1] : fallback;
const APP = opt("app", "").replace(/\/$/, "");
const CACHE = resolve(opt("cache", join(root, ".cache")));
const LIMIT = Number(opt("limit", "0")) || Infinity;
const CONCURRENCY = Number(opt("concurrency", "2"));
const PROFILE_NAME = "Demo";
const LIBRARY = "demo";
const UA = "groovenet-demo-seed";
if (!APP) {
  console.error("usage: build.mjs --app <url of an empty Groovenet>");
  process.exit(2);
}

const manifest = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
const albums = manifest.albums.slice(0, LIMIT);
mkdirSync(join(CACHE, "src"), { recursive: true });
const MAX_UPLOAD_BYTES = 9 * 1024 * 1024;
mkdirSync(join(CACHE, "aac"), { recursive: true });
const statePath = join(CACHE, "state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { albums: {} };
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
    }),
  );
}

function run(cmd, args) {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", fail);
    p.on("close", (code) =>
      code === 0 ? ok() : fail(new Error(`${cmd} exited ${code}: ${err.slice(-400)}`)),
    );
  });
}

async function md5Of(file) {
  const h = createHash("md5");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}

async function download(url, dest, md5) {
  if (existsSync(dest) && (!md5 || (await md5Of(dest)) === md5)) return;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { "user-agent": UA }, redirect: "follow" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await writeFile(dest, Buffer.from(await res.arrayBuffer()));
      if (md5 && (await md5Of(dest)) !== md5) throw new Error("md5 mismatch");
      return;
    } catch (e) {
      if (attempt === 4) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

async function api(method, path, { json, form, token, cookie } = {}) {
  const headers = { "user-agent": UA };
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookie) headers.cookie = cookie;
  let body;
  if (json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form) body = form;
  // A multipart upload now and then arrives truncated ("expected boundary after body", a 500);
  // the request is safe to repeat, so retry server errors a few times.
  let res;
  let text;
  for (let attempt = 1; ; attempt++) {
    try {
      res = await fetch(`${APP}${path}`, { method, headers, body });
      text = await res.text();
      if (res.status < 500 || attempt >= 4) break;
    } catch (e) {
      if (attempt >= 4) throw e;
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok)
    throw new Error(
      `${method} ${path} -> ${res.status} ${typeof data === "string" ? data.slice(0, 200) : JSON.stringify(data).slice(0, 300)}`,
    );
  return data;
}

async function fileBlob(path, type) {
  return new Blob([await readFile(path)], { type });
}

// ---- 1. preflight, profile, library ---------------------------------------------------------
await api("GET", "/api/health");
const libs = await api("GET", "/api/friends/libraries");
const foreign = (libs.libraries ?? libs.results ?? libs ?? []).filter?.(
  (l) => (l.album_count ?? 0) > 0 && l.username !== LIBRARY,
);
if (foreign?.length)
  throw new Error(
    `refusing to seed: this server already has albums in ${foreign.map((l) => l.username).join(", ")}`,
  );

// Admin steps run as the owner profile of this throwaway stack (a browser-style profile cookie).
const profiles = await api("GET", "/api/profiles");
const owner = profiles.users.find((u) => u.is_owner);
const picked = await fetch(`${APP}/api/profiles/select`, {
  method: "POST",
  headers: { "content-type": "application/json", "user-agent": UA },
  body: JSON.stringify({ user_id: owner.id }),
});
if (!picked.ok) throw new Error(`could not select the owner profile: ${picked.status}`);
const COOKIE = picked.headers
  .getSetCookie()
  .map((c) => c.split(";")[0])
  .join("; ");
let demo = profiles.users.find((u) => u.name === PROFILE_NAME);
demo ??= await api("POST", "/api/profiles", {
  json: { name: PROFILE_NAME, tailscale_login: null },
  cookie: COOKIE,
});
const tokenRow = await api("POST", "/api/profiles/tokens", {
  json: { name: "demo seed build", user_id: demo.id, scope: "write" },
  cookie: COOKIE,
});
const TOKEN = tokenRow.token;
log(`profile ${PROFILE_NAME} ${demo.id}`);

try {
  await api("POST", "/api/friends", { json: { username: LIBRARY } });
  const friends = await api("GET", "/api/friends");
  const FRIEND = friends.results.find((f) => f.username === LIBRARY).id;
  state.friend_id = FRIEND;

  // ---- 2. albums --------------------------------------------------------------------------
  let done = 0;
  await pool(albums, 1, async (album) => {
    const st = (state.albums[album.id] ??= {});
    const dir = join(CACHE, "src", album.id);
    const aac = join(CACHE, "aac", album.id);
    mkdirSync(dir, { recursive: true });
    mkdirSync(aac, { recursive: true });

    await pool(album.tracks, 4, async (t) => {
      const src = join(
        dir,
        `${t.n}-${createHash("sha1").update(t.file).digest("hex").slice(0, 8)}`,
      );
      await download(t.url, src, t.md5);
      const out = join(aac, `${t.n}.m4a`);
      const encode = (kbps) =>
        run("ffmpeg", [
          "-nostdin",
          "-y",
          "-loglevel",
          "error",
          "-i",
          src,
          "-vn",
          "-map_metadata",
          "-1",
          "-c:a",
          "aac",
          "-b:a",
          `${kbps}k`,
          "-movflags",
          "+faststart",
          out,
        ]);
      if (!existsSync(out)) await encode(128);
      // The app's proxy buffers only the first 10 MB of a request body, so a larger upload
      // arrives truncated and fails. Re-encode a long track at a bitrate that fits.
      let kbps = 128;
      while (statSync(out).size > MAX_UPLOAD_BYTES && kbps > 48) {
        kbps = Math.max(48, Math.floor(kbps * 0.85));
        await encode(kbps);
      }
    });

    const cover = join(aac, "cover.jpg");
    if (!existsSync(cover)) {
      if (album.cover) {
        const raw = join(dir, "cover-source");
        await download(album.cover.url, raw, album.cover.md5);
        await run("ffmpeg", [
          "-nostdin",
          "-y",
          "-loglevel",
          "error",
          "-i",
          raw,
          "-vf",
          "scale='min(800,iw)':-2",
          "-frames:v",
          "1",
          "-q:v",
          "3",
          cover,
        ]);
      } else {
        // No artwork at the source (Musopen's Chopin set has none): a generated gradient, no text, no third-party image.
        const seed = [...album.id].reduce((n, c) => n + c.charCodeAt(0), 0);
        await run("ffmpeg", [
          "-nostdin",
          "-y",
          "-loglevel",
          "error",
          "-f",
          "lavfi",
          "-i",
          `gradients=s=800x800:c0=0x1b2a49:c1=0xc9a227:seed=${seed}:d=1`,
          "-frames:v",
          "1",
          "-q:v",
          "3",
          cover,
        ]);
      }
    }

    if (!st.release_id) {
      const perSide = sides(album.tracks.length);
      const form = new FormData();
      form.set(
        "album",
        JSON.stringify({
          title: album.title,
          artist: album.artist,
          year: album.year,
          genres: album.genres,
          styles: album.styles,
          format: "Vinyl",
          label: "Demo data",
        }),
      );
      form.set(
        "tracks",
        JSON.stringify(
          album.tracks.map((t, i) => ({
            title: t.title,
            artist: t.artist,
            position: perSide[i],
            duration_seconds: t.seconds || undefined,
          })),
        ),
      );
      form.set("friend_id", String(FRIEND));
      form.set("cover_art", await fileBlob(cover, "image/jpeg"), "cover.jpg");
      const created = await api("POST", "/api/albums/create", { form, token: TOKEN });
      st.release_id = created.album.release_id;
      st.tracks = created.tracks.map((t) => ({ track_id: t.track_id, position: t.position }));
      await api("PATCH", "/api/albums", {
        json: { release_id: st.release_id, friend_id: FRIEND, album_notes: albumNotes(album) },
        token: TOKEN,
      });
      save();
    }
    done++;
    log(`album ${done}/${albums.length} ${album.title}`);
  });

  // ---- 3. audio + analysis ----------------------------------------------------------------
  const jobs = albums.flatMap((album) =>
    album.tracks
      .map((t, i) => ({ album, t, i }))
      .filter(({ i }) => !state.albums[album.id].tracks[i].uploaded),
  );
  let uploaded = 0;
  await pool(jobs, CONCURRENCY, async ({ album, t, i }) => {
    const st = state.albums[album.id].tracks[i];
    const form = new FormData();
    form.set(
      "file",
      await fileBlob(join(CACHE, "aac", album.id, `${t.n}.m4a`), "audio/mp4"),
      `${t.n}.m4a`,
    );
    form.set("track_id", st.track_id);
    form.set("friend_id", String(FRIEND));
    const res = await api("POST", "/api/tracks/upload", { form, token: TOKEN });
    st.uploaded = true;
    st.bpm = res.analysis?.rhythm?.bpm ? Math.round(res.analysis.rhythm.bpm) : null;
    if (++uploaded % 10 === 0) save();
    if (uploaded % 25 === 0) log(`uploaded ${uploaded}/${jobs.length}`);
  });
  save();

  // ---- 4. Demo profile's ratings, playlists and spins --------------------------------------
  // Each step records itself in the state file, so an interrupted run resumes without duplicates.
  const full = albums.length === manifest.albums.length;
  const personal = (state.personal ??= { playlists: {} });
  const rand = mulberry32(1657);
  const all = albums.flatMap((album) =>
    album.tracks.map((t, i) => ({ album, t, ref: state.albums[album.id].tracks[i] })),
  );
  // Draw the random choices in a fixed order whatever was already done, so a resumed run matches a fresh one.
  const rated = shuffled(all, rand).slice(0, 70);
  const stars = rated.map(() => {
    const r = rand();
    return r < 0.08 ? 2 : r < 0.2 ? 3 : r < 0.6 ? 4 : 5;
  });
  if (!personal.ratings) {
    await pool(rated.entries(), 4, async ([i, { ref }]) => {
      await api("PATCH", "/api/tracks", {
        json: { track_id: ref.track_id, friend_id: FRIEND, star_rating: stars[i] },
        token: TOKEN,
      });
    });
    personal.ratings = rated.length;
    save();
  }

  const has = (x, ...words) =>
    words.some((w) =>
      [...x.album.genres, ...x.album.styles].some((g) => g.toLowerCase().includes(w)),
    );
  const bpmIn = (x, lo, hi) => x.ref.bpm >= lo && x.ref.bpm <= hi;
  const lists = [
    [
      "Warm-up, slow and deep",
      all.filter(
        (x) => has(x, "downtempo", "ambient", "dub", "trip hop") && x.ref.bpm && bpmIn(x, 70, 110),
      ),
      10,
    ],
    [
      "Peak time",
      all.filter(
        (x) =>
          has(x, "house", "techno", "breakbeat", "drum n bass", "electro") &&
          x.ref.bpm &&
          bpmIn(x, 122, 175),
      ),
      12,
    ],
    ["Chopin at midnight", all.filter((x) => x.album.id === "chopin-etudes-op10"), 8],
    ["Guitars and amps", all.filter((x) => has(x, "punk", "rock", "blues", "folk")), 10],
    [
      "Something different",
      all.filter((x) => has(x, "experimental", "field recording", "chant", "soundtrack")),
      9,
    ],
  ];
  for (const [name, candidates, size] of lists) {
    const chosen = pick(candidates, size, rand);
    if (personal.playlists[name]) continue;
    if (chosen.length < 4) {
      if (full) throw new Error(`playlist "${name}" has only ${chosen.length} candidate tracks`);
      log(`skipping playlist "${name}": only ${chosen.length} candidates in this partial run`);
      continue;
    }
    const tracks = chosen.map((x) => ({ track_id: x.ref.track_id, friend_id: FRIEND }));
    const pl = await api("POST", "/api/playlists", { json: { name, tracks }, token: TOKEN });
    personal.playlists[name] = { id: pl.id, tracks: tracks.length };
    save();
  }

  const day = 86_400_000;
  const spun = pick(albums, 24, rand);
  if (!personal.spins) {
    for (const [k, album] of spun.entries()) {
      const playedAt = new Date(Date.now() - (k * 1.3 + 0.2) * day).toISOString();
      await api("POST", "/api/spins", {
        json: {
          friend_id: FRIEND,
          release_id: state.albums[album.id].release_id,
          played_at: playedAt,
          medium: "vinyl",
          side_keys: ["A"],
        },
        token: TOKEN,
      });
    }
    personal.spins = spun.length;
    save();
  }
  log(
    `ratings ${personal.ratings}, playlists ${Object.keys(personal.playlists).length}, spins ${personal.spins}`,
  );
} finally {
  // The seed's own token must not outlive the build: it would end up in the dump.
  await api("DELETE", "/api/profiles/tokens", { json: { id: tokenRow.id }, cookie: COOKIE }).catch(
    (e) => console.error("could not revoke the build token:", e.message),
  );
}
log("done");
