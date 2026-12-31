# API contract inventory

Every operation the OpenAPI document publishes, and where its contract lives.
`my-collection-search/src/api-contract/__tests__/contractInventory.test.ts`
checks this table against the generated document, so a new route fails CI
until it has a row here, and a removed route fails until its row is removed.

Statuses:

- **contracts** — request/response shapes are defined in `@groovenet/contracts`
  and the OpenAPI operation references the shared components.
- **#550** / **#551** — the playlist and track/album slices of #259. Both have
  merged (#581, #594); `#551` rows are the track/album operations #594 left on
  hand-written OpenAPI, listed in its "Deferred, deliberately" section.
- **#552** — the remaining families, migrated by #552 a family per PR.
- **exception** — the operation has no JSON contract to share. The note says
  why; the owner is #552 unless the note names another issue.

## Remaining families (#552)

Migrated a family per PR, smallest and least entangled first. Operation
counts are as of this inventory; the table below is authoritative.

| Order | Family | Ops | Why this order |
| --- | --- | --- | --- |
| done | friends & library settings | 4 | Flat shapes, no enums; established the inventory. |
| done | record care | 10 | Self-contained, enum-heavy (sleeve, action, cleaning method, care status). |
| done | spins | 6 | Client and CLI already declared `SpinSession` and friends by hand. |
| done | settings (AI prompt, appearance, recommendations, gamdl) | 10 | Flat settings documents. |
| done | backups | 10 | Settings + status payloads; one binary download stays an exception. |
| done | background jobs | 5 | Job entity also shapes the SSE events. |
| done | genres | 7 | Recursive `GenreTreeNode` moves out of `routes.ts`. |
| done | genre reconciliation | 9 | Builds on genres; proposal action/method/status enums. |
| done | recommendations, embeddings | 9 | Similarity and backfill payloads; client types already exist. |
| done | providers & Discogs | 9 | External-provider passthroughs; least shared shape. |
| done | vinyl ingest & fingerprints, set derivation | 17 | Shared with `fingerprint-service`'s Python client; its payloads validate unchanged. |
| done | system (`health`, `status`, `version`, `update-check`) | 4 | Auto-discovered only; contract entries added. |

The remaining `#551` rows are track operations outside this issue's scope. #551
is closed; #606 owns them (its album half is migrated).

## Operations

| Method | Path | Family | Status | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/albums` | albums | contracts |  |
| PATCH | `/api/albums` | albums | contracts |  |
| DELETE | `/api/albums/{releaseId}` | albums | contracts |  |
| GET | `/api/albums/{releaseId}` | albums | contracts |  |
| GET | `/api/albums/{releaseId}/about` | albumAbout | contracts |  |
| GET | `/api/albums/{releaseId}/market` | albumMarket | contracts |  |
| POST | `/api/albums/{releaseId}/market` | albumMarket | contracts |  |
| POST | `/api/albums/{releaseId}/bandcamp` | albumMarket | contracts | Unofficial Bandcamp lookup now (#1397). |
| PATCH | `/api/albums/{releaseId}/bandcamp` | albumMarket | contracts | Owner only; confirm or reject the Bandcamp match (#1397). |
| POST | `/api/wantlist` | wantlist | contracts | Owner only; PUT on Discogs, then ingest (#1416). |
| DELETE | `/api/wantlist/{releaseId}` | wantlist | contracts | Owner only; DELETE on Discogs, then passed (#1416). |
| GET | `/api/notifications/preferences` | notifications | contracts | Which banner categories the caller's profile receives (#1579). |
| PUT | `/api/notifications/preferences` | notifications | contracts | Switches banner categories on or off for the caller's profile (#1579). |
| GET | `/api/notifications/status` | notifications | contracts | Banner delivery state: push on or off, provider token health, counts, latest errors (owner only, #1616). |
| GET | `/api/albums/of-the-day` | albumOfTheDay | contracts | The caller's recent album-of-the-day picks and outcomes (#1627). |
| POST | `/api/albums/of-the-day/open` | albumOfTheDay | contracts | Records that a pick's card was opened on iOS or the web; the first open sticks (#1644). |
| GET | `/api/albums/of-the-day/stats` | albumOfTheDay | contracts | Per-engine album-of-the-day hit rates, the random baseline and the vinyl-day rate (#1628). |
| POST | `/api/notifications/test` | notifications | contracts | Owner only; queues a test banner for the caller's profile (#1577). |
| GET | `/api/discogs/artists/{id}/discography` | discogsExplore | contracts | Owner only; cached Discogs reads, library status (#1418). |
| GET | `/api/discogs/labels/{id}/releases` | discogsExplore | contracts | Owner only; cached Discogs reads, library status (#1418). |
| GET | `/api/discogs/search` | discogsExplore | contracts | Owner only; cached Discogs reads, library status (#1418). |
| GET | `/api/discogs/masters/{id}` | discogsExplore | contracts | Owner only; cached Discogs reads, library status (#1418). |
| POST | `/api/explorations/events` | explorations | contracts | Owner only; append-only exploration log (#1437). |
| GET | `/api/explorations` | explorations | contracts | The current profile's events, newest first (#1437). |
| GET | `/api/explorations/topics` | explorations | contracts | Per-topic counts by kind (#1437). |
| GET | `/api/explorations/subjects` | explorations | contracts | Latest state per Discogs subject (#1437). |
| GET | `/api/artists/{slug}/bandcamp` | bandcampDiscography | contracts | Owner only; paced, cached Bandcamp read (#1430). |
| GET | `/api/explore` | exploreGenre | contracts | Owner only; cached Explore picks re-ranked, never fetches (#1438). |
| POST | `/api/explore` | exploreGenre | contracts | Owner only; build Explore picks, capped Discogs requests (#1438). |
| POST | `/api/explore/want` | exploreGenre | contracts | Owner only; wantlist add for a pick, logged under its topic (#1438). |
| GET | `/api/albums/{releaseId}/your-copy` | albumYourCopy | contracts |  |
| GET | `/api/albums/promotions` | albumPromotions | contracts |  |
| GET | `/api/albums/promotions/{id}` | albumPromotions | contracts |  |
| POST | `/api/albums/promotions/{id}/keep` | albumPromotions | contracts |  |
| POST | `/api/albums/promotions/{id}/promote` | albumPromotions | contracts |  |
| GET | `/api/albums/{releaseId}/artwork` | albums | contracts |  |
| PUT | `/api/albums/{releaseId}/artwork` | albums | contracts |  |
| POST | `/api/albums/{releaseId}/artwork/match` | albums | contracts |  |
| POST | `/api/albums/{releaseId}/artwork/preview` | albums | contracts |  |
| POST | `/api/albums/{releaseId}/artwork/upload` | albums | contracts |  |
| GET | `/api/albums/{releaseId}/discogs-raw` | albums | contracts |  |
| POST | `/api/albums/{releaseId}/download` | albums | contracts |  |
| GET | `/api/albums/{releaseId}/playable-structure` | albums | contracts |  |
| POST | `/api/albums/about/backfill` | albumAbout | contracts |  |
| GET | `/api/albums/about/backfill/{runId}` | albumAbout | contracts |  |
| POST | `/api/albums/artwork/backfill` | albums | contracts |  |
| GET | `/api/albums/artwork/review` | albums | contracts |  |
| POST | `/api/albums/create` | albums | contracts |  |
| POST | `/api/albums/upsert` | albums | contracts |  |
| GET | `/api/artists` | artists | contracts | `artists.ts`; search by name or alias, with counts (#710). |
| GET | `/api/artists/letters` | artists | contracts | `artists.ts`; artists per A to Z index letter (#1116). |
| POST | `/api/artists/reconcile` | artists | contracts | `artists.ts`; links albums and tracks to artists, dry run (#705). |
| GET | `/api/artists/review` | artists | contracts | Review queue and source evidence (#706). |
| GET | `/api/artists/review/{id}/split-proposal` | artists | contracts | Proposed review credits (#1088). |
| POST | `/api/artists/review` | artists | contracts | Manual decisions, dry runs, and reversible merges (#706). |
| GET | `/api/audio` | audio streaming | exception | Byte-range audio stream; no JSON body. |
| POST | `/api/audio/ingest` | vinyl ingest & fingerprints | contracts | Multipart request from the Pi listener stays inline; the response and rejection codes are shared. |
| POST | `/api/audio/ingest/{ingestId}/claim` | vinyl ingest & fingerprints | contracts |  |
| POST | `/api/audio/ingest/{ingestId}/result` | vinyl ingest & fingerprints | contracts |  |
| GET | `/api/audio/ingest/recent` | vinyl ingest & fingerprints | contracts |  |
| GET | `/api/audio/ingest/retention` | vinyl ingest & fingerprints | contracts |  |
| GET | `/api/audio/ingest/stats` | vinyl ingest & fingerprints | contracts |  |
| POST | `/api/backup` | backups | contracts |  |
| POST | `/api/backup-custom` | backups | contracts |  |
| GET | `/api/backups` | backups | contracts |  |
| DELETE | `/api/backups/{filename}` | backups | contracts |  |
| GET | `/api/backups/{filename}` | backups | exception | Binary dump download; no JSON body. |
| GET | `/api/detections/recent` | vinyl ingest & fingerprints | contracts |  |
| GET | `/api/discogs` | providers & Discogs | exception | Progress stream (`text/event-stream`) of an import job's log, not JSON. |
| POST | `/api/discogs/delete-releases` | providers & Discogs | contracts |  |
| GET | `/api/discogs/imports` | providers & Discogs | contracts |  |
| POST | `/api/discogs/imports` | providers & Discogs | contracts |  |
| GET | `/api/discogs/imports/{id}` | providers & Discogs | contracts |  |
| GET | `/api/discogs/imports/{id}/log` | providers & Discogs | contracts |  |
| GET | `/api/discogs/users/{username}` | providers & Discogs | contracts |  |
| GET | `/api/discogs/verify-manifests` | providers & Discogs | contracts |  |
| POST | `/api/discogs/verify-manifests` | providers & Discogs | contracts |  |
| GET | `/api/docs` | API docs | exception | Swagger UI HTML page, not a resource. |
| POST | `/api/embeddings/backfill` | embeddings | contracts |  |
| GET | `/api/embeddings/backfill/{runId}` | embeddings | contracts |  |
| GET | `/api/embeddings/queue` | embeddings | contracts |  |
| POST | `/api/embeddings/queue/retry` | embeddings | contracts |  |
| GET | `/api/embeddings/status` | embeddings | contracts |  |
| GET | `/api/fingerprints` | vinyl ingest & fingerprints | contracts |  |
| PATCH | `/api/fingerprints` | vinyl ingest & fingerprints | contracts |  |
| POST | `/api/fingerprints` | vinyl ingest & fingerprints | contracts |  |
| POST | `/api/fingerprints/index` | vinyl ingest & fingerprints | contracts |  |
| GET | `/api/fingerprints/index/{runId}` | vinyl ingest & fingerprints | contracts |  |
| DELETE | `/api/friends` | friends & library settings | exception | Plain-text progress stream; the `username` query is validated in the app. |
| GET | `/api/friends` | friends & library settings | contracts |  |
| POST | `/api/friends` | friends & library settings | contracts |  |
| GET | `/api/friends/libraries` | friends & library settings | contracts |  |
| PATCH | `/api/friends/libraries/{friendId}` | friends & library settings | contracts |  |
| GET | `/api/genres` | genres | contracts |  |
| POST | `/api/genres` | genres | contracts |  |
| GET | `/api/artists/{slug}` | artists | contracts | `artists.ts`; the artist page (#707). |
| GET | `/api/genres/{id}` | genres | contracts |  |
| PATCH | `/api/genres/{id}` | genres | contracts |  |
| POST | `/api/genres/{id}/aliases` | genres | contracts |  |
| POST | `/api/genres/{id}/merge` | genres | contracts |  |
| GET | `/api/genres/{id}/similar` | genres | contracts |  |
| GET | `/api/genres/proposals` | genre reconciliation | contracts | #1019 |
| PATCH | `/api/genres/proposals/{id}` | genre reconciliation | contracts | #1019 |
| GET | `/api/genres/proposals/{id}/tracks` | genre reconciliation | contracts | #1019 |
| POST | `/api/genres/proposals/apply` | genre reconciliation | contracts | #1019 |
| POST | `/api/genres/proposals/decisions` | genre reconciliation | contracts | #1019 |
| POST | `/api/genres/proposals/restore` | genre reconciliation | contracts | #1019 |
| GET | `/api/genres/reconciliation/coverage` | genre reconciliation | contracts | #1019 |
| POST | `/api/genres/reconciliation/runs` | genre reconciliation | contracts | #1019 |
| GET | `/api/genres/reconciliation/runs/{id}` | genre reconciliation | contracts | #1019 |
| GET | `/api/health` | system | contracts |  |
| GET | `/api/health/backup` | backups | contracts |  |
| GET | `/api/health/wrapper` | system | contracts |  |
| DELETE | `/api/jobs` | background jobs | contracts |  |
| GET | `/api/jobs` | background jobs | contracts |  |
| GET | `/api/jobs/aac-fallbacks` | background jobs | contracts | #1392 |
| GET | `/api/jobs/{jobId}` | background jobs | contracts |  |
| GET | `/api/jobs/{jobId}/logs` | background jobs | contracts | Contract entry added with the migration. |
| POST | `/api/jobs/{jobId}/outcome` | background jobs | contracts | Bodyless; response shared with `download-worker`'s Python client. |
| GET | `/api/jobs/events` | background jobs | exception | Server-sent event stream; event payloads are the shared `JobEvent` schema. |
| GET | `/api/openapi.json` | API docs | exception | Serves the generated spec itself. |
| GET | `/api/openapi.mobile.json` | API docs | exception | Serves the generated spec itself. |
| DELETE | `/api/playlists` | playlists | contracts |  |
| GET | `/api/playlists` | playlists | contracts |  |
| PATCH | `/api/playlists` | playlists | contracts |  |
| POST | `/api/playlists` | playlists | contracts |  |
| DELETE | `/api/playlists/{id}/set` | live sets | contracts |  |
| GET | `/api/playlists/{id}/set` | live sets | contracts |  |
| POST | `/api/playlists/{id}/set` | live sets | contracts |  |
| PUT | `/api/playlists/{id}/set` | live sets | contracts |  |
| POST | `/api/playlists/{id}/spins` | playlists | contracts |  |
| GET | `/api/playlists/{id}/tracks` | playlists | contracts |  |
| POST | `/api/playlists/genetic` | playlists | contracts | Orders by the active `playlists` ranking profile; `ranking` overrides it (#1193). |
| GET | `/api/providers` | download providers | contracts | `downloadProviders.ts`; the registry with health and queue depth (#1676). |
| PUT | `/api/providers/{id}` | download providers | contracts | `downloadProviders.ts`; a provider's heartbeat and manifest; a `provider` token may call it (#1676). |
| GET | `/api/providers/{id}/settings` | download providers | contracts | `downloadProviders.ts`; the settings form for a library (#1724). |
| PUT | `/api/providers/{id}/settings` | download providers | contracts | `downloadProviders.ts`; saves a library's values (#1724). |
| GET | `/api/providers/{id}/files/{key}` | download providers | exception | Raw bytes of a provider's secret file, not JSON (#1724). |
| PUT | `/api/providers/{id}/files/{key}` | download providers | contracts | `downloadProviders.ts`; the owner uploads a secret file (#1724). |
| DELETE | `/api/providers/{id}/files/{key}` | download providers | contracts | `downloadProviders.ts`; removes a secret file (#1724). |
| POST | `/api/providers/{id}/jobs/next` | download providers | contracts | `downloadProviders.ts`; claims a leased job, 204 when none (#1677). |
| POST | `/api/providers/{id}/offers` | download providers | contracts | `downloadProviders.ts`; an import provider's offer of files; the app matches them (#1679). |
| POST | `/api/providers/{id}/offers/next` | download providers | contracts | `downloadProviders.ts`; accepted offers to copy, and a scan request (#1679). |
| POST | `/api/providers/{id}/offers/{offerId}/result` | download providers | contracts | `downloadProviders.ts`; the copied file, which the app attaches (#1679). |
| GET | `/api/imports` | download providers | contracts | `downloadProviders.ts`; the Imports review list (#1679). |
| POST | `/api/imports/{id}` | download providers | contracts | `downloadProviders.ts`; attach a file in review to a track, or skip it (#1679). |
| POST | `/api/imports/scan` | download providers | contracts | `downloadProviders.ts`; "Scan now" for the import providers (#1679). |
| POST | `/api/provider-jobs/{jobId}/progress` | download providers | contracts | `downloadProviders.ts`; progress, and the lease renewal (#1677). |
| POST | `/api/provider-jobs/{jobId}/result` | download providers | contracts | `downloadProviders.ts`; the result; the app attaches the files and records the outcome (#1677). |
| POST | `/api/providers/apple-music/album-match` | providers & Discogs | contracts |  |
| POST | `/api/providers/apple-music/search` | providers & Discogs | contracts |  |
| GET | `/api/providers/discogs/release-lookup` | providers & Discogs | contracts |  |
| POST | `/api/providers/openai/album-metadata` | providers & Discogs | contracts |  |
| POST | `/api/providers/openai/track-metadata` | providers & Discogs | contracts |  |
| POST | `/api/providers/youtube/music-search` | providers & Discogs | contracts |  |
| GET | `/api/recommendations/candidates` | recommendations | contracts |  |
| POST | `/api/recommendations/candidates` | recommendations | contracts |  |
| GET | `/api/ranking/profiles` | ranking | contracts |  |
| POST | `/api/ranking/profiles` | ranking | contracts |  |
| GET | `/api/ranking/profiles/{id}` | ranking | contracts |  |
| PUT | `/api/ranking/profiles/{id}` | ranking | contracts |  |
| DELETE | `/api/ranking/profiles/{id}` | ranking | contracts |  |
| POST | `/api/ranking/profiles/{id}/copy` | ranking | contracts |  |
| GET | `/api/ranking/profiles/{id}/export` | ranking | contracts | Portable file, no collection data (#1195). |
| POST | `/api/ranking/profiles/import` | ranking | contracts | Bounded, strict import with signal warnings (#1195). |
| POST | `/api/ranking/profiles/{id}/use-friend` | ranking | contracts | Independent copy from a registered friend (#1195). |
| PUT | `/api/ranking/active` | ranking | contracts |  |
| POST | `/api/record-actions` | record care | contracts |  |
| DELETE | `/api/record-actions/{id}` | record care | contracts |  |
| GET | `/api/record-care/sessions` | record care | contracts |  |
| POST | `/api/record-care/sessions` | record care | contracts |  |
| POST | `/api/record-care/sessions/{id}/void` | record care | contracts |  |
| GET | `/api/record-care/stacks` | record care | contracts |  |
| POST | `/api/record-care/stacks` | record care | contracts |  |
| POST | `/api/record-care/stacks/{id}/items/{itemId}/replace` | record care | contracts |  |
| POST | `/api/record-care/stacks/{id}/replace` | record care | contracts |  |
| DELETE | `/api/record-care/stacks/{id}` | record care | contracts |  |
| GET | `/api/record-care/stacks/{id}` | record care | contracts |  |
| GET | `/api/record-copies` | record care | contracts |  |
| POST | `/api/record-copies` | record care | contracts |  |
| DELETE | `/api/record-copies/{id}` | record care | contracts |  |
| PATCH | `/api/record-copies/{id}` | record care | contracts |  |
| GET | `/api/record-copies/{id}/actions` | record care | contracts |  |
| GET | `/api/record-copies/care` | record care | contracts |  |
| GET | `/api/record-copies/care/summary` | record care | contracts |  |
| GET | `/api/record-care/queue` | Record Care | contracts | Prioritized never-cleaned queue (`recordCareQueue.ts`) |
| GET | `/api/record-care/progress` | Record Care | contracts | Ever-cleaned progress and pace (`recordCareQueue.ts`) |
| PATCH | `/api/record-copies/default` | record care | contracts |  |
| POST | `/api/restore` | backups | contracts |  |
| POST | `/api/set-derivations` | set derivation | contracts |  |
| GET | `/api/set-derivations/{id}` | set derivation | contracts |  |
| POST | `/api/set-derivations/{id}/claim` | set derivation | contracts |  |
| POST | `/api/set-derivations/{id}/result` | set derivation | contracts |  |
| GET | `/api/set-recordings/{sha256}` | set derivation | exception | Streams the stored recording; no JSON body. |
| HEAD | `/api/set-recordings/{sha256}` | set derivation | exception | Existence probe; headers only. |
| PUT | `/api/set-recordings/{sha256}` | set derivation | contracts | The request body is raw `application/octet-stream`; the response is shared. |
| GET | `/api/settings/ai-prompt` | settings | contracts |  |
| PUT | `/api/settings/ai-prompt` | settings | contracts |  |
| GET | `/api/settings/appearance` | settings | contracts |  |
| PUT | `/api/settings/appearance` | settings | contracts |  |
| GET | `/api/settings/backup` | backups | contracts |  |
| PUT | `/api/settings/backup` | backups | contracts |  |
| POST | `/api/settings/backup/run` | backups | contracts |  |
| GET | `/api/settings/backup/status` | backups | contracts |  |
| GET | `/api/settings/default-library` | friends & library settings | contracts |  |
| PUT | `/api/settings/default-library` | friends & library settings | contracts |  |
| GET | `/api/settings/embedding-model` | embeddings | contracts |  |
| PATCH | `/api/settings/embedding-model` | embeddings | contracts |  |
| GET | `/api/settings/integrations` | settings | #552 | App-local Zod schema in `src/api-contract/integrations.ts` (#1279); owner only, key presence never values; no machine consumer yet. |
| GET | `/api/settings/gamdl` | settings | contracts |  |
| PUT | `/api/settings/gamdl` | settings | contracts |  |
| PUT | `/api/settings/gamdl-cookies` | settings | contracts |  |
| POST | `/api/settings/gamdl/actions` | settings | contracts |  |
| GET | `/api/settings/recommendations` | settings | contracts |  |
| PUT | `/api/settings/recommendations` | settings | contracts |  |
| GET | `/api/spins` | spins | contracts |  |
| POST | `/api/spins` | spins | contracts |  |
| DELETE | `/api/spins/{id}` | spins | contracts |  |
| PATCH | `/api/spins/{id}` | spins | contracts |  |
| POST | `/api/spins/aggregate` | spins | contracts |  |
| GET | `/api/spins/top-tracks` | spins | contracts |  |
| GET | `/api/home` | home | contracts | `home.ts`; playlists scoped by track membership. |
| GET | `/api/spins/recap` | Spins | contracts | Monthly recap (#862) |
| GET | `/api/spins/track-stats` | Spins | contracts | One track's plays, both media (#864) |
| GET | `/api/status` | system | contracts |  |
| GET | `/api/system/storage` | system | contracts | Stored `audio_size_bytes` aggregate plus `statfs` of the audio volume (#1051). |
| GET | `/api/system/storage/orphans` | system | contracts | `storage.ts`; latest orphan scan, paged (#1052). |
| POST | `/api/system/storage/orphans/scan` | system | contracts | `storage.ts`; starts a background scan (#1052). |
| POST | `/api/system/storage/orphans/trash` | system | contracts | `storage.ts`; moves orphan files or passed albums' audio to the trash folder (#1719). |
| GET | `/api/system/storage/trash` | system | contracts | `storage.ts`; what waits in the audio trash (#1719). |
| POST | `/api/system/storage/trash` | system | contracts | `storage.ts`; restore trashed audio or empty the trash (#1719). |
| GET | `/api/system/storage/apple-upgrade` | system | contracts | `storage.ts`; YouTube/SoundCloud files with an Apple Music link (#1053). |
| POST | `/api/system/storage/apple-upgrade` | system | contracts | `storage.ts`; queues at most `limit` Apple upgrades (#1053). |
| GET | `/api/telemetry/usage` | system | contracts | `usage.ts`; Postgres rollup totals by provider, op or source, hourly or daily (#1519). |
| POST | `/api/telemetry/usage` | system | contracts | `usage.ts`; a worker's batch of counters, added to the hourly rows (#1519/#1520). |
| PATCH | `/api/tracks` | tracks | contracts |  |
| DELETE | `/api/tracks/{id}` | tracks | contracts |  |
| GET | `/api/tracks/{id}` | tracks | contracts |  |
| POST | `/api/tracks/apple-upgrade` | tracks | contracts | `storage.ts`; queues one Apple upgrade (#1053). |
| POST | `/api/tracks/audio-files/backfill` | tracks | contracts |  |
| POST | `/api/tracks/audio-metadata/backfill` | tracks | contracts |  |
| GET | `/api/tracks/audio-metadata/backfill/{runId}` | tracks | contracts |  |
| POST | `/api/tracks/embedded-tags/backfill` | tracks | contracts |  |
| GET | `/api/tracks/embedded-tags/backfill/{runId}` | tracks | contracts |  |
| POST | `/api/tracks/isrc/backfill` | tracks | contracts |  |
| GET | `/api/tracks/isrc/backfill/{runId}` | tracks | contracts |  |
| GET | `/api/tracks/{id}/audio-metadata` | tracks | contracts |  |
| POST | `/api/tracks/{id}/audio-metadata` | tracks | contracts |  |
| DELETE | `/api/tracks/{id}/lyrics` | tracks | contracts |  |
| GET | `/api/tracks/{id}/lyrics` | tracks | contracts | Owner only: a friend's track is a 403 (#1171). |
| PUT | `/api/tracks/{id}/lyrics` | tracks | contracts |  |
| GET | `/api/tracks/{id}/embedding-preview` | tracks | contracts | `type` enum shared; preview `data` is documented, not parsed at runtime (#606). |
| GET | `/api/tracks/{id}/essentia` | tracks | contracts |  |
| GET | `/api/tracks/{id}/playlists` | tracks | contracts |  |
| POST | `/api/tracks/{id}/restore` | tracks | contracts | `TrackRestoreResponse`; entity parsed after `toWireRow` (#606). |
| POST | `/api/tracks/analyze-async` | tracks | contracts | Body is `friend_id` + at least one URL; the URL rule is checked in the route (#606). |
| POST | `/api/tracks/batch` | tracks | contracts |  |
| PATCH | `/api/tracks/bulk` | tracks | contracts |  |
| GET | `/api/tracks/deleted` | tracks | contracts |  |
| POST | `/api/tracks/fix-duration` | tracks | contracts | Body and job id response shared (#606). |
| POST | `/api/tracks/playlist_counts` | tracks | contracts |  |
| GET | `/api/tracks/search` | tracks | contracts |  |
| GET | `/api/tracks/search/facets` | tracks | contracts |  |
| POST | `/api/tracks/upload` | tracks | exception | `multipart/form-data` request (a binary `file` part), which has no Zod or JSON Schema form; the route reads `formData()`. The inline OpenAPI documents the form fields and response (#606). |
| GET | `/api/update-check` | system | contracts |  |
| GET | `/api/version` | system | contracts |  |

## Server players (#693)

| Method | Path | Family | Status | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/players` | players | contracts | Independent named player snapshots. |
| POST | `/api/players` | players | contracts | Configured engine IDs only. |
| GET | `/api/players/engines` | players | contracts | Connection credentials never exposed. |
| GET | `/api/players/{playerId}` | players | contracts | Revision and checkpoint semantics. |
| POST | `/api/players/{playerId}/commands` | players | contracts | Explicit transfer and conflicting-edit rejection. |
| GET | `/api/players/{playerId}/devices` | players | contracts | Observations separate from assignments. |
| GET | `/api/players/{playerId}/events` | players | exception | SSE full snapshots use ServerPlayerEvent; not a JSON response. |
| GET | `/api/players/events` | players | exception | SSE initial players list and changed-player snapshots, validated by shared player event schemas |
| GET | `/api/players/browser/session` | players | exception | App-only household browser session status; no worker credential in responses. |
| POST | `/api/push/now-playing-tokens` | players | #552 | iOS lock-screen push token, household token auth (#1550); app-local Zod in `src/api-contract/pushTokens.ts`. |
| DELETE | `/api/push/now-playing-tokens` | players | #552 | This iPhone's push tokens, all or matching (#1550); app-local Zod in `src/api-contract/pushTokens.ts`. |
| POST | `/api/push/alert-tokens` | notifications | #552 | iOS banner notification token, household token auth (#1577); app-local Zod in `src/api-contract/pushTokens.ts`. |
| DELETE | `/api/push/alert-tokens` | notifications | #552 | This iPhone's banner tokens, all or one (#1577); app-local Zod in `src/api-contract/pushTokens.ts`. |
| POST | `/api/players/browser/session` | players | exception | App-only web passphrase unlock; scoped Secure HttpOnly cookie. |
| DELETE | `/api/players/browser/session` | players | exception | App-only session logout; leaves server playback running. |

## Household identity (#1282)

| Method | Path | Family | Status | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/profiles` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |
| POST | `/api/profiles` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |
| PUT | `/api/profiles` | profiles | #552 | Save the current viewer’s suggestion preference. |
| PATCH | `/api/profiles` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |
| GET | `/api/profiles/me` | profiles | #552 | Who a bearer token is; 401 for a missing or unknown one. Used by the iOS app to check a pairing. |
| POST | `/api/profiles/select` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |
| GET | `/api/profiles/tokens` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |
| POST | `/api/profiles/tokens` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |
| DELETE | `/api/profiles/tokens` | profiles | #552 | App-local Zod schemas in `src/api-contract/profiles.ts`; no machine consumer yet. |

| PATCH | `/api/artists/{slug}/about` | artists | contracts | Manual bio, independent source (#1066). |
| POST | `/api/artists/{slug}/image` | artists | contracts | Multipart upload; shared JSON response (#1066). |
| POST | `/api/artists/about/backfill` | artists | contracts | Scoped, missing-only Discogs backfill (#1066). |
| GET | `/api/artists/about/backfill/{runId}` | artists | contracts | Run counters (#1066). |
| PUT | `/api/artists/{slug}/image/choice` | artists | contracts | Pick the shown image: Discogs, Commons, manual or none (#1333). |
| PATCH | `/api/artists/{slug}/wikipedia` | artists | contracts | Hide or show the Wikipedia summary; kept across re-fetches (#1333). |
| POST | `/api/artists/context/backfill` | artists | contracts | Opt-in open-data backfill: Wikipedia, Wikidata, MusicBrainz, Commons (#1333). |
| GET | `/api/artists/context/backfill/{runId}` | artists | contracts | Run counters (#1333). |
| GET | `/api/settings/open-data` | settings | contracts | Whether open sources may be contacted, and which sites (#1333). |
| PUT | `/api/settings/open-data` | settings | contracts | Owner only; off by default (#1333). |
| GET | `/api/albums/{releaseId}/context` | albumContext | contracts | Wikipedia summary, Wikidata/MusicBrainz IDs, artists' Bandcamp links (#1371). |
| PATCH | `/api/albums/{releaseId}/wikipedia` | albumContext | contracts | Owner only; hide or show the album's Wikipedia summary, kept across re-fetches (#1371). |
| POST | `/api/albums/context/backfill` | albumContext | contracts | Opt-in album matching through the artist's Wikidata discography (#1371). |
| GET | `/api/albums/context/backfill/{runId}` | albumContext | contracts | Run counters (#1371). |
| GET | `/api/settings/local-model` | settings | contracts | Whether album text may go to the local model, and why not (#1334). |
| PUT | `/api/settings/local-model` | settings | contracts | Owner only; off by default (#1334). |
| GET | `/api/albums/{releaseId}/extracted-facts` | albumExtractedFacts | contracts | Local-model facts with source passages (#1334). |
| PATCH | `/api/albums/{releaseId}/extracted-facts/{factId}` | albumExtractedFacts | contracts | Owner edit, reset or hide; survives re-extraction (#1334). |
| GET | `/api/albums/extracted-facts/backfill/estimate` | albumExtractedFacts | contracts | Pending albums and time estimate; calls no model (#1334). |
| POST | `/api/albums/extracted-facts/backfill` | albumExtractedFacts | contracts | Opt-in local-model extraction (#1334). |
| GET | `/api/albums/extracted-facts/backfill/{runId}` | albumExtractedFacts | contracts | Run counters (#1334). |
