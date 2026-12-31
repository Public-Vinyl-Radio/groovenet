---
title: "Design: download providers as plugins"
description: Design for epic #1665, audio sources as provider containers behind a versioned contract, with vinyl masters first.
draft: true
---

# Design: download providers as plugins

Epic [#1665](https://github.com/Public-Vinyl-Radio/groovenet/issues/1665). Status: **proposed, for owner review.**
Fits with epic [#1664](https://github.com/Public-Vinyl-Radio/groovenet/issues/1664) (vinyl masters, phases #1661–#1663).

> `draft: true` keeps this page out of the production docs site (the site loads every
> Markdown file under `docs/`). It is a design note for the repository, not user documentation.

File references are to `main` at `23f96de7`. Line numbers will drift; the function names won't.

## 1. Goals and non-goals

### Goals

1. **The core is a library manager and player.** Audio sources are _providers_: containers
   that implement a versioned contract and are installed on their own.
2. **A stable seam that is the REST API plus `@groovenet/contracts`**, not the Redis key layout
   or the download-worker's internals, so a provider can live in another repository, even a
   private one, and keep working across core releases.
3. **First-party providers for legitimate sources:** vinyl masters (#1664) and a watch folder for
   files you already have. Providers for other services (Bandcamp purchases, Spotify, others) are
   left to the community: making that possible is the point of the contract (owner, Q6).
4. **Post-fetch work stays in one place, in the core.** Probing, placing the file in the library,
   primary/alternate audio, analysis, fingerprinting and cover art get the same treatment
   whichever source supplied the file.
5. **The owner's downloads keep working at every step,** including during blue/green deploys
   where the previous release runs against the new schema (#1477).

### Owner constraints (from the #1665 comments)

- **Apple Music _links_ and enrichment matching stay in the core:** `apple_music_url`, the
  enrichment wizard, `search_apple_music`, Apple Music album matching and the links in the UI.
  Only _downloading_ moves out. Keep links provider-neutral where that's cheap, but don't remove
  them.
- **MusicKit streaming playlists are a possible future** (sync a Groovenet playlist into the
  user's Apple Music library, or play catalogue tracks in iOS with the user's subscription).
  This design must not block it. It is not a download provider (see §5.4).
- **Steps 1–3 proceed:** this design, the generic provider runner with vinyl masters and a watch
  folder, and the owner's private provider.
- **Step 4 is gated:** removing gamdl, yt-dlp and the wrapper from the public repo, the public
  image, the docs, `.env.example`, the installer and the site waits on the owner's decision
  about the project's direction. It's required before an App Store listing, a public TestFlight
  link or a push for wider adoption. Git history stays public; that's accepted.

### Non-goals

- Rewriting gamdl or yt-dlp integration logic. It moves, mostly unchanged.
- A plugin marketplace, dynamic code loading or providers running inside the app process.
  Providers are containers, and the core talks to them over HTTP.
- Changing public download docs now. That's step 4.
- Removing `apple_music_url`, `youtube_url` or `soundcloud_url`. They stay as columns.
- A generic, provider-driven "search the catalogue" UI. Matching stays in the core (owner
  decision); a provider's `match` is optional (§3.3).

## 2. The current architecture

### 2.1 Diagram

```
                     ┌──────────────────────────────────────────┐
                     │  Next.js app                             │
  enrichment wizard ─┤  /api/providers/apple-music/search       │──▶ Apple Music API (MusicKit keys)
  (core: links)      │  /api/providers/youtube/music-search     │──▶ YouTube Data API
                     │  PATCH /api/tracks  (apple_music_url...) │
                     │                                          │
  album page / CLI ──┤  POST /api/albums/{id}/download          │
  MCP download_album │  POST /api/tracks/analyze-async          │
                     │  POST /api/tracks/apple-upgrade          │
                     │  redisJobService.create*Job ─────────────┼──┐
                     │                                          │  │ LPUSH, gamdl settings
                     │  POST /api/jobs/{id}/outcome ◀───────────┼──┼─────────────┐
                     │  /api/status  (wrapper:session) ◀────────┼──┼──────────┐  │
                     └───────┬──────────────────────────────────┘  │          │  │
                             │ PATCH local_audio_url               ▼          │  │
                             │ → trackFingerprintTrigger   ┌────────────────┐ │  │
                             ▼                             │ download_queue │ │  │
                    fingerprint_index_queue                │ (one list, all │ │  │
                                                           │  job types)    │ │  │
                                                           └───────┬────────┘ │  │
                                                                   │ BRPOP    │  │
                     ┌─────────────────────────────────────────────▼────────┐ │  │
                     │ download-worker (one image, public on GHCR)          │ │  │
                     │  download      gamdl ─▶ gamdl-wrapper (lossless)     │─┘  │
                     │                yt-dlp (YouTube, SoundCloud)          │    │
                     │  apple-upgrade gamdl, replace file                   │    │
                     │  analyze-local ─▶ essentia-api (via /api/audio)      │    │
                     │  extract-cover-art(-album), fix-duration             │    │
                     │  writes /app/audio, PATCH /api/tracks, HSET job:*  ──┼────┘
                     └──────────────────────────────────────────────────────┘
```

Three things the diagram shows that the design has to change:

1. **One list carries everything.** `download_queue` holds downloads, upgrades and the core
   media jobs (analysis, cover art, duration), consumed by one process that also holds gamdl.
2. **Provider-specific knowledge leaks into the core:** gamdl settings are merged into every
   job by the app, the outcome route hard-codes `gamdl` and `yt-dlp`, the status route knows
   about the wrapper, the Jobs page knows about AAC fallbacks.
3. **Post-fetch logic lives in the downloader.** The primary/alternate rule, the rename into
   the library and the analysis enqueue are Python inside `download_audio`, so a second
   source (vinyl masters, a watch folder) would have to copy them.

### 2.2 Touchpoint inventory

Legend: **core** = stays in core (link or matching), **provider** = moves to a provider,
**neutral** = stays in core but becomes provider-neutral.

#### download-worker

| Touchpoint                                                               | Where                                                                                                                                                            | Verdict                                                                             |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Queue key `download_queue`, `JOB_HANDLERS`, content routing              | [`main.py` L19–61](../../download-worker/worker/main.py#L19-L61)                                                                                                 | neutral: core media jobs only; downloads move to per-provider queues                |
| `download_audio`: source ladder apple → youtube → soundcloud             | [`jobs/download.py` L619–770](../../download-worker/worker/jobs/download.py#L619-L770), sources at L638–642                                                      | provider (ladder) + neutral (the rename/attach half, L682–756)                      |
| gamdl in-process API, cookie lookup, error mapping, URL mismatch guard   | `run_gamdl` L203, `resolve_gamdl_cookie_file` L40, `describe_gamdl_error` L141, `check_url_mismatch` L270 in `jobs/download.py`                                  | provider (Apple Music)                                                              |
| yt-dlp four-strategy ladder                                              | `download_with_ytdlp`, [`jobs/download.py` L496](../../download-worker/worker/jobs/download.py#L496)                                                             | provider (yt-dlp)                                                                   |
| `plan_audio_links` (FLAC primary, lossy alternate, #1310)                | [`jobs/download.py` L337](../../download-worker/worker/jobs/download.py#L337)                                                                                    | neutral: moves into the core attach service                                         |
| Move into `/app/audio` as `<track_id>.<ext>`, `make_library_readable`    | `jobs/download.py` L684–690                                                                                                                                      | neutral: core attach                                                                |
| `audio_source` from the URL key (`apple_music`, `youtube`, `soundcloud`) | `jobs/download.py` L705                                                                                                                                          | neutral: attach records the provider id                                             |
| `enqueue_analyze_job` after download                                     | [`redis_utils.py` L63–102](../../download-worker/worker/redis_utils.py#L63-L102), called at `jobs/download.py` L721                                              | neutral: core attach queues it                                                      |
| `apple-upgrade`: replace a lossy file, keep the old one until accepted   | [`jobs/apple_upgrade.py` L61–191](../../download-worker/worker/jobs/apple_upgrade.py#L61)                                                                        | provider (the fetch) + neutral (the "replace safely" half becomes an attach policy) |
| ALAC → FLAC conversion                                                   | [`lossless.py` L45](../../download-worker/worker/lossless.py#L45)                                                                                                | provider (Apple Music)                                                              |
| Wrapper v2 client, session probe, `wrapper:session` key                  | [`wrapper.py`](../../download-worker/worker/wrapper.py), `main.py` L128–150, `redis_utils.py` L105, `config.py` L26–30                                           | provider; the status becomes a provider health check                                |
| `analyze-local` → Essentia via `/api/audio?filename=`                    | [`jobs/analyze.py`](../../download-worker/worker/jobs/analyze.py), `analyze_audio_file` in [`track_api.py` L190](../../download-worker/worker/track_api.py#L190) | core (media worker)                                                                 |
| `extract-cover-art`, `extract-cover-art-album`, `fix-duration`           | [`jobs/cover_art.py`](../../download-worker/worker/jobs/cover_art.py), [`jobs/duration.py`](../../download-worker/worker/jobs/duration.py)                       | core (media worker)                                                                 |
| Job hash writes, logs, terminal TTLs                                     | `update_job_status`, `append_job_logs`, [`redis_utils.py` L16–60](../../download-worker/worker/redis_utils.py#L16-L60)                                           | neutral: providers report over REST; the app writes the hash                        |
| `report_job_outcome` → `/api/jobs/{id}/outcome`                          | [`track_api.py` L25](../../download-worker/worker/track_api.py#L25)                                                                                              | neutral: folded into the result call                                                |
| Usage counters `apple_music`, `youtube`, `soundcloud`                    | `usage.record_call` in `jobs/download.py` L425, L581–595; [`usage.py`](../../download-worker/worker/usage.py)                                                    | provider (each reports its own label via `post_usage`, already generic)             |
| `JobData` gamdl fields, `JobResult.fallback`                             | [`types.py` L23–67](../../download-worker/worker/types.py#L23-L67)                                                                                               | provider (options) + neutral (`quality_fallback`)                                   |
| `gamdl[widevine]` dependency, image smoke test `gamdl --help`            | `download-worker/pyproject.toml`, `download-worker/Dockerfile`                                                                                                   | provider                                                                            |
| Owner runbook                                                            | [`download-worker/docs/lossless-alac.md`](../../download-worker/docs/lossless-alac.md)                                                                           | provider repo (step 3 copies it; step 4 removes it here)                            |

#### App, contracts and clients

| Touchpoint                                                                                                       | Where                                                                                                                                                                                                                             | Verdict                                                                        |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `apple_music_url`, `youtube_url`, `soundcloud_url` columns and Track fields                                      | `tracks` table; [`contracts/src/tracks.ts` L242–243, L504–505](../../packages/groovenet-contracts/src/tracks.ts#L242); `processedTrackSchema` in [`providers.ts` L24–26](../../packages/groovenet-contracts/src/providers.ts#L24) | core (links). Mirrored into `track_links` (§8.1, Q4)                           |
| Apple Music catalogue search and album match (MusicKit developer keys)                                           | `/api/providers/apple-music/search`, `/api/providers/apple-music/album-match`, `appleMusicCatalogService.ts`, `appleMusicAlbumService.ts`; `APPLE_MUSIC_*` in [`.env.example` L61–64](../../.env.example#L61-L64)                 | core (matching). These are official API calls, not downloads                   |
| YouTube music search                                                                                             | `/api/providers/youtube/music-search`; `YOUTUBE_API_KEY`                                                                                                                                                                          | core (matching)                                                                |
| Enrichment wizard link picking                                                                                   | [`EnrichmentTrackStep.tsx` L60, L68](../../my-collection-search/src/components/enrichment/EnrichmentTrackStep.tsx#L60), `EnrichmentAlbumView.tsx`                                                                                 | core                                                                           |
| MCP `search_apple_music`, `get_missing_apple_music`; client `searchAppleMusic`                                   | [`mcp-server/src/index.ts` L225, L500](../../mcp-server/src/index.ts#L500); [`groovenet-client/src/client.ts` L1470–1474](../../packages/groovenet-client/src/client.ts#L1470)                                                    | core                                                                           |
| `DownloadJobData` with gamdl fields, `getGamdlSettings` merged into every job                                    | [`redisJobService.ts` L5–35, L132–181](../../my-collection-search/src/server/services/redisJobService.ts#L5-L35)                                                                                                                  | provider (options), via provider settings (§3.6)                               |
| `createDownloadJob` → `LPUSH download_queue`                                                                     | `redisJobService.ts` L184–219                                                                                                                                                                                                     | neutral: route to `download_queue:<provider>`                                  |
| `createAppleUpgradeJob`, `appleUpgradeService`, `/api/tracks/apple-upgrade`, `/api/system/storage/apple-upgrade` | `redisJobService.ts` L226–261; `appleUpgradeService.ts`                                                                                                                                                                           | neutral: "upgrade to a better source", a fetch with `replace`                  |
| `createAnalyzeLocalJob`, `createDurationJob`, `createCoverArt(Album)Job`                                         | `redisJobService.ts` L263–395; caller `trackOpsService.ts` L118                                                                                                                                                                   | core (stay on `download_queue`, renamed later at most)                         |
| Album download enqueue (tracks missing audio with any link)                                                      | [`/api/albums/[releaseId]/download` L23–47](../../my-collection-search/src/app/api/albums/%5BreleaseId%5D/download/route.ts#L23-L47); `albumRepository.getTracksForAlbumDownloadQueue`                                            | neutral: pick a provider per track by link kind                                |
| Single-track enqueue requires a URL                                                                              | [`/api/tracks/analyze-async` L15–32](../../my-collection-search/src/app/api/tracks/analyze-async/route.ts#L15-L32)                                                                                                                | neutral                                                                        |
| Outcome route: `DOWNLOADERS = ["gamdl", "yt-dlp"]`, URL kinds                                                    | [`/api/jobs/[jobId]/outcome` L7–52](../../my-collection-search/src/app/api/jobs/%5BjobId%5D/outcome/route.ts#L7-L52)                                                                                                              | neutral: read `result.provider`; keep legacy keys during expand                |
| `download_failed` banner                                                                                         | `notifyDownloadEnded` in `src/server/notifications/triggers.ts`                                                                                                                                                                   | core                                                                           |
| AAC fallback list, "Completed: AAC fallback"                                                                     | `/api/jobs/aac-fallbacks`; Jobs page                                                                                                                                                                                              | neutral: `quality_fallback` on any provider's result                           |
| Wrapper session on `/api/status`, `/api/health/wrapper`, System page                                             | [`status/route.ts` L127–132](../../my-collection-search/src/app/api/status/route.ts#L127-L132); `wrapperSessionService.ts`; [`contracts/src/system.ts` L33–66](../../packages/groovenet-contracts/src/system.ts#L33-L66)          | neutral: provider health; `wrapper` derived during expand, removed at contract |
| Gamdl settings API and UI                                                                                        | `/api/settings/gamdl`, `/api/settings/gamdl/actions`, `GamdlDownloadSettings.tsx`, `AppleMusicSettingsSection`; table `gamdl_settings` (migration `1795700000000`)                                                                | provider (settings move to provider settings); table dropped after step 4      |
| `local_audio_url` write path, `alternate_audio_url`, `audio_source`                                              | `applyTrackUpdate`, [`trackUpdateService.ts` L67–72](../../my-collection-search/src/server/services/trackUpdateService.ts#L67-L72); CHECK in migration `1793923200000` L5                                                         | neutral: attach writes it; widen `audio_source`, add `audio_provider`          |
| Fingerprint trigger on `local_audio_url` change                                                                  | [`lib/trackFingerprintTrigger.ts`](../../my-collection-search/src/lib/trackFingerprintTrigger.ts), used at `trackUpdateService.ts` L9                                                                                             | core, unchanged (attach goes through the same update)                          |
| Manual upload (`audio_source: "upload"`)                                                                         | [`/api/tracks/upload` L55](../../my-collection-search/src/app/api/tracks/upload/route.ts#L55)                                                                                                                                     | neutral: shares attach                                                         |
| `audioSourceSchema` strict enum                                                                                  | [`contracts/src/tracks.ts` L39](../../packages/groovenet-contracts/src/tracks.ts#L39); Python `TrackUpdate.audio_source` Literal, [`types.py` L11](../../packages/groovenet-python/groovenet_client/types.py#L11)                 | neutral: widen with a lenient parse first (§8)                                 |
| CLI `albums download`, client `downloadAlbum`, MCP `download_album`                                              | [`groovenet-cli/src/commands/albums.ts` L363](../../packages/groovenet-cli/src/commands/albums.ts#L363); `client.ts` L1052; `mcp-server/src/index.ts` L317                                                                        | neutral: optional `--provider`; new `providers list`                           |

#### Compose, install, CI and docs

| Touchpoint                                                                                                                           | Where                                                                                                                     | Verdict                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `download-worker` service, profile `downloads`, `cookie_data` shared with app                                                        | [`docker-compose.yml` L296–334](../../docker-compose.yml#L296-L334)                                                       | split: core media worker stays; download providers become their own services |
| `gamdl-wrapper` service, profile `lossless`, `pull_policy: never`                                                                    | `docker-compose.yml` L336–359                                                                                             | provider (private overlay)                                                   |
| `essentia` in profile `downloads`                                                                                                    | `docker-compose.yml` L257                                                                                                 | core (`analysis`), unchanged                                                 |
| `GAMDL_WRAPPER_*`, cookie paths                                                                                                      | [`.env.example` L110–118](../../.env.example#L110-L118)                                                                   | provider (gated removal, step 4)                                             |
| `.env.host` read by `deploy-prod.sh` (`COMPOSE_PROFILES`, `GAMDL_WRAPPER_IMAGE`)                                                     | [`deploy-prod.sh` L42–86](../../my-collection-search/scripts/deploy-prod.sh#L42-L86); `RELEASING.md` "host-local" section | neutral: add overlay files (§6.2)                                            |
| Public `download-worker` image build and promote                                                                                     | [`docker-publish.yml` L150–164, L240](../../.github/workflows/docker-publish.yml#L150-L164)                               | gated: stop publishing gamdl/yt-dlp (step 4)                                 |
| Installer service list and `downloads` profile help                                                                                  | `site/public/install.sh` L37, L62                                                                                         | gated (step 4)                                                               |
| Public docs: `docs/using/downloads.md`, `enrichment.md`, `configuration/*`, `cli.md`, `mcp.md`, `how-it-works.md`, `README.md`, site | `docs/`, `site/`                                                                                                          | gated (step 4); untouched by this PR                                         |

## 3. The provider contract

### 3.1 Shape of the decision

A provider is a long-running container that:

1. **registers** a manifest with the app and keeps a heartbeat with health;
2. **claims** jobs addressed to it, over HTTP;
3. **writes files** only into its own incoming directory;
4. **reports** progress and a result; the **core attaches** the files.

Everything a provider needs is `APP_URL`, a Groovenet token and one mounted directory. It never
touches Postgres, never needs Redis, and never writes into the library proper.

The contract lives in `@groovenet/contracts` as `downloadProviders.ts` (Zod), with
`PROVIDER_CONTRACT_VERSION = 1`, generated into OpenAPI like every other route and mirrored in
`packages/groovenet-python` as TypedDicts plus a thin provider kit (§3.8).

### 3.2 Queues: one per provider, owned by the app, claimed over REST

**Decision: one Redis list per provider, `download_queue:<provider_id>`, which only the app
reads and writes. Providers claim jobs through `POST /api/providers/{id}/jobs/next`.**

Why per provider rather than one shared queue with routing:

- **`BRPOP` can't filter.** With a shared list, a provider that pops a job for another source
  has to push it back, which reorders the queue and spins when that other provider is down.
  The alternative, a router process that fans out, is a per-provider queue with extra steps.
- **No head-of-line blocking.** A lossless album through the wrapper can take minutes per track
  (gamdl's bound is 600 s); a watch-folder import takes a second. Separate lists keep them apart.
- **Per-provider depth, pause and drain for free:** `LLEN download_queue:<id>` is the System
  page's queue depth; deleting the key or not routing to it pauses one provider.
- **It's the house pattern already:** `fingerprint_queue`, `fingerprint_index_queue` and
  `fingerprint_set_queue` are one list per consumer.

The cost is that the core must know which provider a job is for. That's the registry's job
(§3.5): the app routes by the link kinds a provider's manifest accepts.

Why claim over REST rather than letting providers `BRPOP` (as `fingerprint-service` does):

- **The contract is the API, not the key layout.** A private provider written against v1 keeps
  working when the core changes its Redis layout, TTLs or job hash fields.
- **Leases fix a real gap.** Today `BRPOP` removes the job, so a worker killed mid-download loses
  it silently. `jobs/next` moves the job atomically (`LMOVE`) into a processing set with a lease
  (`download_leases:<id>`, a sorted set by expiry); progress calls renew it; a reaper requeues an
  expired one, up to `max_attempts` (3), then fails it with `lease_expired`. Both app colours can
  serve `next` during a deploy, since `LMOVE` delivers once, and the reaper is idempotent, so it
  is safe to run twice (#1477).
- **No Redis credentials or network for third parties.** A provider on another host (a Mac
  running the wrapper, for example) needs only the app URL.

`jobs/next` long-polls for at most 15 s and returns `204` when there is nothing, which keeps it
well under the proxy's drain window during a colour swap.

The **core media jobs** (`analyze-local`, `extract-cover-art(-album)`, `fix-duration`) stay on
`download_queue` and stay in-repo (§3.7). Renaming that list is not worth a compatibility step.

### 3.3 Operations

| Op      | Required | What it does                                                                                                                                          |
| ------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch` | yes      | Given a target (a track, or an album's tracks) and usually a source URL, write audio files into `output.dir` and return them in the result.           |
| `match` | no       | Given a target, return candidate sources (URL, confidence, quality). Only for sources whose catalogue the core can't search, like Bandcamp purchases. |
| `offer` | import   | An import provider tells the core about files it found, without a job (watch folder, §5.1).                                                           |

`match` is optional on purpose. The owner decided that link matching stays in the core: the
enrichment wizard and `search_apple_music` find `apple_music_url`, and a fetch provider just
fetches that URL. The core never asks a provider to search Apple's catalogue.

### 3.4 Schemas (v1)

Sketches. Zod in `downloadProviders.ts` is the source of truth once written; `strict()` on what
the core reads, `passthrough()` on `options` and provider-reported `details`.

```ts
// Registration and heartbeat: PUT /api/providers/{id}
ProviderManifest = {
  contract: 1,
  id: string,               // /^[a-z][a-z0-9-]{1,31}$/, e.g. "apple-music", "watch-folder"
  name: string,             // "Apple Music (private)"
  version: string,          // the provider's own semver
  kind: "fetch" | "import",
  accepts: Array<{ link_kind: LinkKind } | { url_host: string }>, // routing (fetch)
  scopes: Array<"track" | "album">,
  capabilities: {
    match: boolean,
    lossless: boolean,
    formats: Array<"flac" | "alac" | "m4a" | "mp3" | "opus" | "wav">,
    needs_credentials: boolean,
    max_concurrency: number,          // jobs the provider claims at once
    rate_limit?: { requests: number, per_seconds: number }, // advisory, shown on System
  },
  settings_schema?: ProviderSettingsSchema, // optional, see 3.6
}
ProviderHeartbeat = ProviderManifest & {
  health: {
    state: "ok" | "degraded" | "down",
    detail?: string,                  // short, shown on System
    checks?: Array<{ id: string, label: string, state: string, checked_at: string }>,
  },
}
LinkKind = "apple_music" | "youtube" | "soundcloud" | "bandcamp" | "file" | (string & {})

// Claimed job: POST /api/providers/{id}/jobs/next  -> 200 ProviderJob | 204
ProviderJob = {
  contract: 1,
  job_id: string,
  provider: string,
  op: "fetch" | "match",
  scope: "track" | "album",
  attempt: number,
  lease_seconds: number,
  target: {
    friend_id: number,
    release_id: string | null,
    album?: { title: string, artist: string, year: string | null },
    tracks: Array<{
      track_id: string, position: string | null, title: string, artist: string,
      duration_seconds: number | null, isrc: string | null,
      links: Partial<Record<LinkKind, string>>,
    }>,
  },
  source: { url: string, link_kind: LinkKind } | null,
  replace?: { local_audio_url: string },    // an upgrade; the provider just fetches
  options: Record<string, unknown>,         // provider settings (3.6), opaque to the core
  output: { dir: string },                  // relative to the provider's incoming mount
}

// POST /api/provider-jobs/{jobId}/progress   (renews the lease)
ProviderProgress = { progress: number /*0-100*/, stage?: string, log?: string[] }

// POST /api/provider-jobs/{jobId}/result
FetchResult = {
  status: "completed" | "failed",
  error?: { code: ProviderErrorCode, message: string, retryable: boolean },
  files: Array<{
    path: string,                     // relative to output.dir, no "..", no absolute
    track_id?: string, position?: string, // which track; album fetches may give position only
    format: string, codec?: string, sample_rate?: number, bit_depth?: number,
    bytes: number, sha256?: string,
  }>,
  source?: { url: string, provider_ref?: string }, // what was actually fetched
  quality_fallback?: { requested: string, delivered: string, reason: string }, // was AAC fallback
  usage?: never, // usage goes through POST /api/telemetry/usage as today
}
MatchResult = {
  status: "completed" | "failed",
  error?: { ... },
  candidates: Array<{
    track_id: string, url: string, link_kind: LinkKind, confidence: number,
    title?: string, artist?: string, duration_seconds?: number,
    quality?: { lossless: boolean, format?: string },
  }>,
}
ProviderErrorCode =
  | "auth_required" | "subscription_required" | "not_found" | "region_unavailable"
  | "rate_limited" | "timeout" | "invalid_job" | "source_changed" | "internal"
```

The error codes are today's `describe_gamdl_error` categories made provider-neutral, so the Jobs
page and the `download_failed` banner can say the same things for any source.

**Versioning.** A manifest names the `contract` it speaks. The app serves a supported range
(v1 only, to begin with). An unsupported version registers as `incompatible`: shown on the
System page, never routed to. Additive fields are allowed within a version; anything a v1
provider would misread is v2. Jobs carry `contract` so a provider can refuse what it doesn't know.

### 3.5 Registry and health

- **Registration is the heartbeat.** The provider `PUT`s its heartbeat at start and every 30 s.
  The app stores it in Redis (`provider:<id>`, TTL 5 minutes) and a row in a small
  `download_providers` table (id, name, version, kind, first/last seen, enabled), so a
  provider that went away is still listed as down rather than vanishing. The table also holds
  the owner's per-provider enable switch.
- **Routable** means: enabled, contract supported, heartbeat younger than 90 s, health not `down`.
- **`GET /api/providers`** lists every provider with its manifest, health, last heartbeat, queue
  depth, leased jobs and 24 h outcome counts. The System page, `groovenet providers list` and an
  MCP `list_providers` tool read it.
- **`/api/status`** gains `providers: ProviderStatus[]` (expand). The existing `wrapper` field
  stays for the old release and the iOS app, derived from the Apple Music provider's `session`
  check when one reports it, then is removed in the contract phase (§8).
- **System page:** one row per provider (name, version, state, heartbeat age, queue depth, its
  checks such as "Session: signed in"). Today's wrapper row becomes the Apple Music provider's
  check, with no Apple-specific code in the core.
- **Enqueue never queues into the void.** If no routable provider accepts a track's links, the
  album download route says so per track (`no_provider`), instead of queueing jobs nothing will
  read. A provider that is registered but stale still gets jobs, with a warning, so a restart
  doesn't drop a queued album.

### 3.6 Provider settings

Today the app merges `gamdl_settings` into every job (`getGamdlSettings`). Under the contract the
core keeps no provider-specific settings:

- A manifest may carry a small `settings_schema`: a flat list of fields, each
  `enum | boolean | integer` with a label, default and bounds. No free text, no secrets.
- The core stores values per provider and library in `provider_settings (provider_id,
friend_id, values jsonb)`, validates them against the latest schema, renders one generic
  form in Settings → Downloads, and passes them as `options` on each job.
- Credentials are never settings. They belong to the provider's own volume or env (§6.4).
  The one exception is a **`secret_file`** field (#1724): a credential the owner has to upload from
  a browser, such as a cookie export. The app keeps it (`provider_secret_files`), never sends it to a
  browser, and serves it only to the provider's own `provider` or `write` token
  (`GET /api/providers/{id}/files/{key}`), so the provider still needs only the app URL, a token and
  its own directory. Whether the file works is the provider's to report, as a health check named for
  the field. Settings → Downloads is built from the schemas of the registered providers, and
  `capabilities.upgrade` gates the upgrade prompts: with no provider registered the app shows no
  download feature at all.

The existing gamdl settings (quality, sample-rate cap, lossless fallback, cover, lyrics…) become
the Apple Music provider's schema, and a one-off migration copies `gamdl_settings` rows into
`provider_settings` for `apple-music` so the owner's choices survive.

### 3.7 Post-fetch steps: the core owns them

| Step                                                                       | Owner                 | Why                                                                                                                       |
| -------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Download, decrypt, convert (ALAC → FLAC), tag, embed cover                 | provider              | Source-specific. The provider knows the metadata the source returned.                                                     |
| Validate the file (ffprobe: real audio, codec, duration close to target)   | **core**              | Never trust a provider's claim, the same rule as audio ingest.                                                            |
| Place into the library (`<track_id>.<ext>`), primary vs alternate (#1310)  | **core**              | One naming and one FLAC-first rule for every source. `plan_audio_links` moves to TypeScript.                              |
| Replace policy (upgrade, or vinyl master vs existing download)             | **core**              | Keep the old file until the track row has accepted the new one; never delete silently (#1053, #1663).                     |
| Write `local_audio_url`, `alternate_audio_url`, `audio_source`, provenance | **core**              | Through `applyTrackUpdate`, so the fingerprint trigger and embedding queues fire exactly as for a PATCH.                  |
| Fingerprint indexing                                                       | **core**              | Already automatic on `local_audio_url` change (`trackFingerprintTrigger`).                                                |
| Essentia analysis                                                          | **core** media worker | Attach queues `analyze-local` on `download_queue`, as `download_audio` does today.                                        |
| Cover art from embedded art                                                | **core** media worker | Attach queues `extract-cover-art` when the track has no art of its own.                                                   |
| Usage counters                                                             | provider              | `POST /api/telemetry/usage` with its own provider label, as the worker does now.                                          |
| Outcome analytics, `download_failed` banner                                | **core**              | From the result call; the separate `/outcome` call is folded in.                                                          |
| Clean the incoming directory                                               | **core**              | After attach, success or failure, so a provider bug can't fill the disk. A reaper removes orphaned dirs older than a day. |

**The attach service** (`audioAttachService.attach({ friend_id, track_id, file, source,
provider, provenance, policy })`) is the one entry point. Provider results call it, the watch
folder calls it, vinyl masters (#1663) calls it in-process, and `/api/tracks/upload` moves onto
it. `policy` is `fill` (only if the track has no audio), `replace` (upgrade: new primary, old
file deleted only after the row is updated), or `keep_both_prefer_new` (new primary, old kept as
alternate, #1663's default).

**Where files land.** Each provider mounts only `<library>/.incoming/<provider_id>/`, a
subdirectory of the audio volume. Attach is then a same-filesystem `rename` into the library,
atomic and instant even for a 200 MB FLAC, and a provider can't read or overwrite the library.
`volume-perms` creates and chowns the directory to 1001. Named volumes use the Compose long
syntax `volume.subpath`; bind mounts (`WORKER_AUDIO_MOUNT` on beelink) mount the host
subdirectory. See risk R3 for the Compose version this needs.

### 3.8 The provider kit

A provider can be written in any language against the OpenAPI spec, but the in-repo ones and the
owner's private one are Python. `packages/groovenet-python` gains, following its rule of adding
only consumed endpoints:

- `GroovenetClient.register_provider`, `next_provider_job`, `report_provider_progress`,
  `report_provider_result`, `offer_files`, each with an exact-request test and the OpenAPI
  path/verb check;
- `groovenet_client.provider.run(manifest, fetch, match=None, health=None)`: the loop (heartbeat
  thread, long-poll, lease renewal on progress, graceful drain on SIGTERM that releases the
  claimed job), so a provider is a manifest plus a `fetch` function.

A contract test suite (`groovenet_client.provider.testing`) runs a provider against a stub app
and checks the rules a provider must keep: paths inside `output.dir`, a result for every claimed
job, renewals within the lease. The private provider runs it in its own CI.

The kit is installable on its own, from git at a release tag, and carries what the in-repo providers
share (`fetching`, `files`, `usage`, `observability`, `subprocess_utils`, `log`), so a provider in another
repo copies nothing. See [the provider guide](../../packages/groovenet-python/PROVIDER_GUIDE.md) (#1709).

## 4. Vinyl masters and the contract

**Recording is a different kind of source.** It doesn't fit `match` or `fetch`, and the design
doesn't pretend it does:

| #1661–#1663 needs                                              | Contract `fetch` assumes                        |
| -------------------------------------------------------------- | ----------------------------------------------- |
| Push: the Pi listener uploads segments while the side plays    | Pull: a provider claims a job and goes and gets |
| Real time and interactive: arm, record, stop, review cuts      | Unattended, retryable                           |
| Produces one side file, then N tracks only after a human edit  | Produces track files directly                   |
| Runs in the app (sessions, editor, `vinyl_masters` volume)     | Runs in a separate container                    |
| Can't be retried: a missed side means playing the record again | `max_attempts`, re-fetch on failure             |

Forcing it through the queue would add a fake job and a fake container around what is really a
recording session and an editor. So:

- **Vinyl masters is a built-in source, not a queue provider.** It shares exactly one thing with
  providers: **the attach path** (§3.7). #1663's "write FLACs per track, then attach, then
  fingerprint and analyse" is `audioAttachService.attach` with `source = vinyl_master`,
  `provider = null`, provenance `{ recording_id, cut_start, cut_end }` and the owner's per-side
  choice as the policy (`keep_both_prefer_new` by default, `replace`, or `fill`).
- **It still shows up in the same places** as providers: the System page lists it under
  "Sources" with the listener's state, `audio_source = vinyl_master` is a first-class value, and
  the track page's File section shows the provenance like any other source.
- **#1661 and #1662 don't depend on this epic at all.** Capture, the side file and the editor
  touch none of the provider machinery.
- **#1663 needs only the attach service, not the runner.** Phase P1 below builds attach first. If
  #1663 is ready before P1, it writes its attach in the shape of §3.7 inside its own service
  (`policy`, provenance, analysis enqueue) and P1 extracts it rather than the other way round.
  Either way #1663 never waits for queues, the registry or a provider container.

What _would_ fit the contract is a future **remote** capture device (a second listener that
records sides on its own and offers finished track files). That's an `import` provider using
`offer`, and nothing in #1661–#1663 blocks it.

## 5. Other first-party providers

### 5.1 Watch folder (import)

Files you already have: a rip, a purchase, a folder from an old library.

- **A small container `provider-watch-folder`** in this repo (profile `imports`), `kind:
"import"`. It mounts `IMPORT_DIR` read-only and its own incoming directory. A container rather
  than an app timer because the app shouldn't mount arbitrary host folders, and because it
  exercises the contract the way a third party would.
- **Scan, not inotify:** a periodic scan (`IMPORT_SCAN_SECONDS`, default 300) plus a "Scan now"
  button. inotify is unreliable on Docker Desktop bind mounts and network shares. A file is
  considered once its size and mtime are stable across two scans.
- **Offer, don't decide:** it reads tags (ffprobe/mutagen) and calls `POST
/api/providers/watch-folder/offers` with the file's tags, duration and hash. **Matching is the
  core's** (consistent with the owner's rule): Discogs release id tag, then ISRC (tracks have
  `isrc`), then album artist + album + track number within an owned release, then artist +
  title with duration within 3 s. A confident match is accepted; anything else goes to an
  Imports review list (one outlined list, as house style requires) to pick or skip.
- **Accepted means copy, then attach:** the core tells the provider which offers were accepted
  (in the offer response, or on the next scan); it copies the file into its incoming directory and
  reports it like a fetch result. **The original is never moved or deleted** (owner, Q8: no move
  option). A file's hash is remembered so it is offered once.
- Defaults to `fill`: a track that has audio isn't touched unless the owner picks replace in
  review.

### 5.2 Community providers (not built here)

**Decided (Q6):** the owner won't build Bandcamp purchases, Spotify or other services. The
product leans on Apple Music. Any community member can build a provider in their own repository
against the contract, and the contract has to make that practical. Bandcamp purchases are the
worked example the contract is checked against:

- **Album scope:** one purchase gives one zip of many files. That is why `target.tracks` is a list
  and results carry `position`. The core maps positions to tracks with the rules album promotion
  already uses (`lib/albumPromotion/trackMapping.ts`) and sends anything uncertain to review.
- **`match` for catalogues the core can't search:** a buyer's collection is visible only with
  their session, so the provider has to propose candidates. The core decides what to accept.
- **Its own link kind and credential:** a `bandcamp` link kind declared in the manifest (see §8.1),
  plus a session cookie held only in the provider's overlay volume (§6.4).
- **Unofficial sources:** a provider that scrapes pages, like the #1397 lookup, ships as its own
  opt-in image, labelled as such by its author.

A Spotify provider would follow the same shape. The contract doesn't need anything specific to
Spotify.

### 5.3 Upload

`/api/tracks/upload` stays as it is for the user, and moves onto attach internally
(`source = upload`), so a manual upload gets the same validation, naming and analysis.

### 5.4 Not a provider: MusicKit streaming

Streaming catalogue tracks through MusicKit, or syncing a playlist into the user's Apple Music
library, never writes a file into the library, so it isn't a download provider. It belongs with
the core's Apple Music _link_ side (it needs `apple_music_url` and the catalogue IDs the
enrichment wizard already finds) and with the players. Keeping links in the core, as the owner
decided, is what keeps this open.

## 6. Packaging and install

### 6.1 Images and compose

| Component                  | Repo           | Image                                                      | Compose                                              |
| -------------------------- | -------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| Core media worker          | this           | `download-worker` (until step 4), then `media-worker`      | `docker-compose.yml`, profile `analysis`/`downloads` |
| Watch folder               | this           | `ghcr.io/public-vinyl-radio/provider-watch-folder`         | `docker-compose.yml`, profile `imports`              |
| Apple Music + wrapper      | owner, private | `ghcr.io/<owner>/groovenet-provider-apple-music` (private) | private overlay from `.env.host`                     |
| yt-dlp (Q2: own provider)  | this, step 4   | `…/provider-ytdlp`, its own image from P7                  | profile `downloads`                                  |
| Community providers (§5.2) | their own      | their own                                                  | their own overlay                                    |

In-repo providers live under `providers/<id>/` with their own `CLAUDE.md`, Dockerfile and tests,
and build through the reusable `docker-image.yml`.

### 6.2 Overlays and `.env.host`

A provider that doesn't ship with the core arrives as a compose overlay file kept outside the
stack directory. The host lists overlays in `.env.host`:

```bash
# .env.host on beelink (untracked, never written by a deploy)
COMPOSE_PROFILES=all
COMPOSE_OVERLAYS=/srv/docker/groovenet-private/docker-compose.apple-music.yml
APPLE_MUSIC_PROVIDER_TAG=1.0.0
```

`deploy-prod.sh` reads `COMPOSE_OVERLAYS` the way it reads `COMPOSE_PROFILES`: line by line,
never sourcing the file (L42–86), and appends each path as `-f` after the core files **in every
compose call.** That last part matters: deploys use `--remove-orphans`, and a call without the
overlay would remove the provider as an orphan. The script prints the overlays it uses, and fails
before pulling or recreating anything if an overlay file is missing. `run-set-worker.sh` and the
worktree tooling get the same treatment. This should share code with the compose overlay rework
in #1639 rather than add a second mechanism.

An overlay contains only the provider's service(s), their volumes and its incoming mount:

```yaml
# docker-compose.apple-music.yml (in the private repo)
services:
  provider-apple-music:
    image: ghcr.io/<owner>/groovenet-provider-apple-music:${APPLE_MUSIC_PROVIDER_TAG}
    user: "1001:1001"
    read_only: true
    environment:
      APP_URL: http://app:3000
      GROOVENET_TOKEN: ${APPLE_MUSIC_PROVIDER_TOKEN}
      GAMDL_WRAPPER_URL: http://gamdl-wrapper:...
    volumes:
      - apple_music_cookies:/app/cookies
      - ${MUSIC_INCOMING_ROOT}/apple-music:/incoming # or volume.subpath on music_data
  gamdl-wrapper: # moved from docker-compose.yml, unchanged
    image: ${GAMDL_WRAPPER_IMAGE:-wrapper-v2:1.0.0-local-amd64}
    pull_policy: never
volumes:
  apple_music_cookies:
```

Worktrees and the installer accept overlays the same way (`just worktree-up --overlay PATH`,
`install.sh --overlay PATH`) in a later phase; the installer change is part of step 4's scope.

### 6.3 Private images

- The image lives in a **private GHCR package** under the owner's account, built by the private
  repo's own workflow. The host runs `docker login ghcr.io` once with a fine-grained, read-only
  `read:packages` token; that credential lives in the host's Docker config, never in either repo.
- `deploy-prod.sh` pulls overlay images with the rest and, like the wrapper image check today,
  fails before recreating anything if an overlay image can't be pulled.
- Nothing in the public repo names the private repo or image. The public docs describe "a
  provider overlay", not Apple Music.

### 6.4 Credentials

- **The core never holds provider credentials.** Apple Music cookies, the wrapper session and a
  Bandcamp cookie live in volumes owned by the provider's overlay. `cookie_data`, shared between
  the app and the worker today, stops being mounted into the app for downloads (the app still
  uses it only if something else needs it; check before removing).
- Provider env secrets go in `.env.host` or a host-only `.env.provider-<id>` (the `.env.players`
  pattern), rendered from 1Password on the host if the owner wants, never in `.env.example`.
- **Each provider gets its own Groovenet token**, so one can be revoked alone. v1 uses a `write`
  token, because the token scopes are only `read` and `write` today (`auth/enforce.ts`). P2 adds
  a `provider` scope limited to the provider routes (owner, Q5), and provider tokens use it from then on.
- MusicKit developer keys (`APPLE_MUSIC_TEAM_ID` and friends) are **core**: they power catalogue
  search for links, not downloads.

### 6.5 Multi-arch (#1668)

- In-repo provider images build on `docker-image.yml`, so they're linux/amd64 + linux/arm64,
  native, like every other image. A base pinned by digest must be a multi-arch index.
- The private provider follows the same pattern in its own workflow; amd64-only is acceptable to
  start since beelink is amd64, but the manifest list should still be an index so a Mac can run it.
- The wrapper stays a per-architecture local build (`just wrapper-build --arch`); moving it into
  the private overlay doesn't change that. The overlay keeps `GAMDL_WRAPPER_PLATFORM`.
- The manifest has no architecture field: what a provider can do doesn't depend on where it runs.

## 7. Migration plan

Each phase is a candidate issue. **The owner's downloads work after every phase**, and each
phase is safe for blue/green: the previous release keeps working against it (§8). Not filed yet;
the owner approves them after reviewing this doc.

### P1. Contract and the attach service

- `downloadProviders.ts` in `@groovenet/contracts` (manifest, heartbeat, job, results, errors),
  with tests; Python TypedDicts.
- `audioAttachService` in the app, with `plan_audio_links` ported (FLAC primary, lossy
  alternate), the three policies, ffprobe validation and the analysis and cover-art enqueue.
  `/api/tracks/upload` moves onto it.
- Migration: widen the `audio_source` CHECK (`vinyl_master`, `import`, `provider`),
  add nullable `audio_provider text` and `audio_provenance jsonb`. Additive only.
- Contracts first: `audioSourceSchema` parses unknown values as `"unknown"` (a lenient parse)
  one release before the server writes any new value.
- `track_links` and `album_links`, the backfill from the three columns, the column-mirroring
  trigger, and `source_links` on track responses (§8.1, step 1 only).

**Acceptance:** unit tests for the primary/alternate rule matching the Python tests case for case;
an integration test (glob suite) that attaches a fixture FLAC, sees the row updated, a fingerprint
job and an `analyze-local` job queued; a failed probe leaves the track untouched; download-worker
unchanged; coverage on the patch.

### P2. Registry, health and status

- `download_providers` table, `PUT /api/providers/{id}`, `GET /api/providers`, `providers` on
  `/api/status`, the System page rows, `groovenet providers list`, MCP `list_providers`.
- A `provider` token scope that allows only the provider routes (Q5). `write` tokens keep working
  for providers registered before it.
- The download-worker registers itself as two built-in providers, `apple-music` and `yt-dlp`,
  with the wrapper session as the `apple-music` provider's check. `wrapper` on `/api/status` and
  `/api/health/wrapper` keep working, now derived from that check, falling back to the
  `wrapper:session` key while an older worker runs.

**Acceptance:** a stale heartbeat shows down within 90 s; an incompatible contract is listed and
not routed; the old release's System page still shows the wrapper; iOS unaffected.

### P3. Per-provider queues and the REST claim

- `jobs/next` with leases and the reaper (an `instrumentation.ts` timer, idempotent), `progress`,
  `result` (which calls attach and records the outcome).
- The app routes downloads to `download_queue:<provider>` when a routable provider accepts the
  link, else falls back to `download_queue` exactly as today.
- download-worker claims from its two provider queues through REST **and** still `BRPOP`s
  `download_queue` for download jobs the previous release queued, and for its core media jobs.
- The outcome route reads `result.provider` and still understands `downloader`/`source_url_key`.
- Gamdl settings become the `apple-music` settings schema; `provider_settings` and the one-off
  copy from `gamdl_settings`. `gamdl_settings` stays (the old release reads it).

**Acceptance:** owner downloads an album end to end through the new path in a worktree with the
`downloads` profile; killing the worker mid-download requeues the job after the lease; a
blue/green swap mid-album loses no job (`just bluegreen-test` extended); AAC fallback still shows.

### P4. Split the download-worker

- The kit (§3.8) in `groovenet-python`.
- `download-worker` becomes the **core media worker** (analysis, cover art, duration) plus, in the
  same image for now, two provider entrypoints (`python -m providers.apple_music`,
  `python -m providers.ytdlp`) built on the kit, run as separate compose services in the
  `downloads` profile. Download code no longer imports anything from the media worker.
- `plan_audio_links`, the move into `/app/audio` and `enqueue_analyze_job` are deleted from the
  download path (attach does them).

**Acceptance:** the download providers mount only their incoming directory; the media worker
handles `analyze-local` from the old release's queue; coverage holds at the current ~96 %.

### P5. Watch folder

As §5.1. **Acceptance:** an import of a tagged album attaches all tracks with no review; an
untagged file lands in review; originals untouched; a second scan offers nothing.

### Vinyl masters (#1661–#1663, in parallel)

#1661 and #1662 proceed now. #1663 uses P1's attach (or writes it, see §4). No dependency on P2–P5.

### P6. The owner's private provider (step 3)

- A private repo with the Apple Music provider (gamdl, the lossless runbook, the wrapper build
  scripts) on the kit, its own CI running the contract tests, a private multi-arch image.
- `COMPOSE_OVERLAYS` support in `deploy-prod.sh` (and worktrees), §6.2.
- On beelink: `.env.host` adds the overlay; the in-repo `apple-music` provider service is turned
  off there (`DOWNLOAD_PROVIDERS_DISABLED=apple-music` or profile), so only one consumer claims
  `download_queue:apple-music`. Two consumers wouldn't corrupt anything (leases), but would split
  jobs between two code versions.
- `lossless-alac.md` copied to the private repo.

**Acceptance:** a week of the owner's real downloads, including lossless and an upgrade, through
the private image; rollback is removing the overlay line and re-enabling the in-repo provider.

### P7. yt-dlp as its own provider (step 3, Q2)

- Move the yt-dlp ladder out of the download-worker image into `providers/yt-dlp/`, which gets its
  own Dockerfile, `CLAUDE.md`, tests and image (`provider-ytdlp`), built with the reusable
  `docker-image.yml`. It needs no wrapper and no Apple credentials.
- The `downloads` profile runs it next to the in-repo `apple-music` provider. It claims only
  `download_queue:yt-dlp`.
- Its fate in step 4 (keep it public, make it private, or delete it) is part of the gated decision.

**Acceptance:** a YouTube and a SoundCloud link download through the new image. The
download-worker image no longer contains yt-dlp. Killing the container mid-download requeues the job.

### P8. Remove third-party download code from the public repo (step 4) — **GATED**

**Gated on the owner's decision about the project's direction** (#1665). Required before an App
Store listing, a public TestFlight link or a push for wider adoption; optional if Groovenet stays
personal. Not to be started until the owner lifts the gate.

- Delete the in-repo `apple-music` provider and decide yt-dlp's fate (P7), `gamdl[widevine]`, yt-dlp, `lossless.py`,
  `wrapper.py`, the wrapper scripts and `just wrapper-*` recipes, `gamdl-wrapper` and the `lossless`
  profile, `download-worker/docs/lossless-alac.md`.
- Publish `media-worker` instead of `download-worker`; stop building and promoting an image with
  gamdl or yt-dlp (`docker-publish.yml` L150–164, L240). Old tags stay; they can't be unpublished
  usefully and history is public anyway.
- Scrub `.env.example` (`GAMDL_*`), `README.md`, the docs listed in the #1665 comment, the
  installer's service list and profile help, and the site. Docs describe providers and overlays
  generically, plus vinyl masters, the watch folder and upload.
- Contract the compatibility shims (§8): `wrapper` on `/api/status`, `/api/health/wrapper`,
  `/api/settings/gamdl`, the AAC-fallback route, the `download_queue` download fallback, and later
  drop `gamdl_settings`.

**Acceptance:** `rg -i 'gamdl|yt-dlp|yt_dlp|widevine|wrapper-v2'` finds nothing outside
`CHANGELOG.md` and migrations; a clean install with no overlays has working analysis, upload,
watch folder and vinyl masters and no download UI that can't work; the owner's beelink still
downloads through the private overlay.

## 8. API compatibility (expand, then contract)

During a deploy the previous release runs against the new schema and next to the new colour, and
a rollback runs it for good (#1477). Every change below is additive in one release and removed
at least one release after nothing uses it.

| Change                                       | Expand (this epic)                                                                                                   | Contract (later)                                                     |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Download jobs on `download_queue`            | New app routes to `download_queue:<id>`; the worker keeps consuming `download_queue` downloads from the old app      | Stop consuming them one release after P3 ships                       |
| Job hash `job:<id>`                          | Same hash and fields; the app writes it for provider jobs; `result.provider` added beside `downloader`               | Drop `downloader`/`source_url_key` reads after step 4                |
| `audio_source`                               | CHECK widened; `audio_provider`, `audio_provenance` added; contracts parse unknown as `unknown` a release before use | None needed                                                          |
| Source links                                 | `track_links` table, backfilled and kept in step with the three columns; track responses gain `source_links` (§8.1)  | Writers move to the table; columns replaced by a view, dropped later |
| `PATCH /api/tracks` link fields              | Unchanged: `apple_music_url`, `youtube_url`, `soundcloud_url` remain writable                                        | Unchanged                                                            |
| `/api/status.wrapper`, `/api/health/wrapper` | Kept, derived from the provider check; `providers` added                                                             | Removed in P8 (the iOS app reads `providers` before that)            |
| `/api/settings/gamdl`, `gamdl_settings`      | Kept and still read by the old release; new UI writes `provider_settings`; values copied once                        | Route removed in P8, table dropped a release later                   |
| `/api/jobs/aac-fallbacks`                    | Kept, also reading `quality_fallback`                                                                                | Replaced by a `quality_fallback` filter on `/api/jobs` in P8         |
| `POST /api/albums/{id}/download`             | Same request; response gains per-track `provider` and `no_provider`                                                  | —                                                                    |
| `/api/tracks/analyze-async`                  | Same request; routes by link kind                                                                                    | —                                                                    |
| `/api/jobs/{id}/outcome`                     | Kept for the old worker; new providers' results record the outcome                                                   | Removed after P8                                                     |

### 8.1 Source links: `track_links` and `album_links` tables (Q4, decided)

**Decided (2026-12-24):** tables, for flexibility, in place of the derived array the first draft
recommended. One primary link per kind plus any number of alternates; album links as well as
track links; the legacy columns end as a view, to save rework. Links stay in the core either way: a link is what enrichment found, not
something a provider owns.

```sql
CREATE TABLE track_links (
  id          bigserial PRIMARY KEY,
  track_id    text    NOT NULL,
  friend_id   integer NOT NULL,
  kind        text    NOT NULL,   -- apple_music | youtube | soundcloud | a kind a provider declares
  url         text    NOT NULL,   -- normalised
  external_id text,               -- catalogue id when known (Apple song id, video id)
  is_primary  boolean NOT NULL DEFAULT true,
  origin      text    NOT NULL,   -- manual | enrichment | provider:<id> | column
  confidence  real,               -- enrichment's match score, when it has one
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (track_id, friend_id) REFERENCES tracks (track_id, friend_id) ON DELETE CASCADE,
  UNIQUE (track_id, friend_id, kind, url)
);
CREATE UNIQUE INDEX ON track_links (track_id, friend_id, kind) WHERE is_primary;

-- Same shape, keyed by album: Bandcamp purchases, Apple Music albums for album-scope jobs.
CREATE TABLE album_links (
  -- id, kind, url, external_id, is_primary, origin, confidence, timestamps as above
  release_id  integer NOT NULL,
  friend_id   integer NOT NULL,
  FOREIGN KEY (release_id, friend_id) REFERENCES albums (release_id, friend_id) ON DELETE CASCADE,
  UNIQUE (release_id, friend_id, kind, url)
);
```

An album-scope job prefers an album link the provider accepts. Otherwise it falls back to the
tracks' own links. `album_bandcamp` (#1397, wantlist lookups) stays as it is; it can move into
`album_links` later, as a separate change.

**What a table gives you that a derived array doesn't:**

- **New kinds without a migration.** A community provider declares `bandcamp`, `spotify` or
  `beatport` in its manifest, and the core stores links of that kind. A derived array is fixed to
  columns, so every new service would need a new column.
- **More than one link per kind:** an alternate version, another storefront, a fallback video. The
  primary is the one the download router uses.
- **Where each link came from, and how sure we are:** `origin` and `confidence` let the enrichment
  wizard show and re-check weak matches, and stop an enrichment run from overwriting a manual edit.
  `external_id` keeps the catalogue id that is currently thrown away after parsing the URL.
- **Routing becomes a lookup:** for each link, find a healthy provider that accepts its kind.

**The cost** is reach: `apple_music_url` is in 114 files (`youtube_url` in 93, `soundcloud_url`
in 69), counting the repositories, the enrichment wizard, the player, contracts, the CLI and MCP.
So the move has to be expand, then contract (#1477):

1. **Expand (P1):** create the table and backfill it from the three columns (`origin = 'column'`).
   A trigger on `tracks` mirrors any write to a column into the table, so the previous release,
   which writes only columns, stays consistent. Track responses gain
   `source_links: [{ kind, url, primary, origin }]` read from the table. The columns are still
   returned.
2. **Move the writers:** add `PUT/DELETE /api/tracks/{id}/links`. Move the enrichment wizard, track
   edit, MCP and CLI onto it one at a time. While both exist, a table write for one of the three
   legacy kinds also updates its column, using a guard so the two triggers don't loop. Other kinds
   exist only in the table.
3. **Move the readers:** the player, the router and the UI read `source_links`.
4. **Contract (a release after nothing writes the columns):** a view, `track_legacy_links`,
   pivots each track's primary `apple_music`, `youtube` and `soundcloud` links into columns with
   the old names. The shared track queries join it in place of the columns, so code that reads
   `apple_music_url` from a row, and the API fields of the same name, keep working unchanged. The
   columns are dropped a release after nothing reads them directly. `PATCH /api/tracks` link
   fields stay as aliases that write to `track_links`.

Only step 1 blocks the provider work. Steps 2–4 can run alongside the providers, or after them.

**CLI and MCP follow the API:**

- `groovenet albums download <id> [--provider <id>]`; the output says which tracks had no provider.
- New `groovenet providers list` (status, queue depth, checks) and MCP `list_providers`.
- MCP `download_album` gains an optional `provider`; its description stops naming the worker's
  downloaders.
- `search_apple_music`, `get_missing_apple_music` and link updates are unchanged (core).
- Contracts and client first (client → player → cli → mcp-server build order), published to npm
  before the server writes any new `audio_source` value, so an older CLI doesn't fail to parse a
  track (see P1).

## 9. Risks and open questions

### Risks

- **R1. Two code paths during the transition.** P3–P6 run old and new queues side by side.
  Mitigation: the fallback is the existing path, unchanged, and each phase's acceptance includes
  a blue/green swap mid-album.
- **R2. Strict client enums.** `audioSourceSchema` is a strict `z.enum`; a published CLI on old
  contracts fails to parse a track with a new value. Mitigation: lenient parse a release earlier,
  as P1 says.
- **R3. `volume.subpath` needs a recent Docker Engine and Compose** (Docker Engine 26 or later, and a Compose release that supports `subpath`).
  Beelink uses a bind mount and is fine; the installer may need a version check, or providers
  mount the whole audio volume on older engines (weaker isolation). Check before P4.
- **R4. `--remove-orphans` and overlays.** A compose call without the overlay deletes the provider.
  Mitigation: one place builds `COMPOSE_CMD`, and a test asserts every call carries the overlays.
- **R5. Long-poll and drain.** `jobs/next` holds a request open up to 15 s; the colour swap waits
  for open responses. Mitigation: keep the wait short and end long-polls early on `isDraining()`.
- **R6. Community providers break.** A third-party provider, especially one built on page
  structure, can break or misbehave without notice. Mitigation: contract version checks at
  registration, the provider token scope, paths limited to `.incoming/<id>/`, and the core
  validating every file before it attaches it.
- **R7. Public history.** gamdl and wrapper code stays in public git history after step 4. The
  owner accepted this.
- **R8. Settings schema creep.** A generic settings form is a small UI framework. Mitigation: three
  field types, no nesting, no free text; anything richer stays in the provider's env.

### Owner decisions (2026-12-24)

Every open question is answered.

- **Q1. Claim over REST** with leases, not direct `BRPOP`.
- **Q2. yt-dlp becomes its own provider** (P7). Step 4 decides whether it stays public.
- **Q3. A generic provider settings form** (§3.6).
- **Q4. Link tables:** `track_links` and `album_links`. One primary link per kind plus
  alternates. The legacy columns end as a view (§8.1).
- **Q5. A `provider` token scope** in P2.
- **Q6. Don't build Bandcamp purchases.** Bandcamp, Spotify and other services are left to
  community providers (§5.2).
- **Q7. Keep the name `download_queue`** for the core media jobs.
- **Q8. The watch folder always keeps the originals.** There is no move option.
- **Q9. The in-repo `apple-music` provider stays runnable for other installs** (opt-in `downloads`
  profile, as today) until the step 4 decision. Only the owner's host turns it off in P6.
- **Q10. Remote capture is deferred.** It can be added to #1664 later. It wouldn't make
  identification easier: a record with no digital copy has no fingerprints to match, so a capture
  device would still need the owner to name the album and side, just as the timeline editor does.
