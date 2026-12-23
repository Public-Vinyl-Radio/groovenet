# Throwaway-container integration recipes (migrations, queries and Redis against real
# services). Imported by the root justfile, so recipe names are unchanged. CI runs none
# of these, which is why a change here needs only lint and a parse check (#1046).

# Verify all migrations apply + roll back + re-apply on a throwaway pgvector db.
migrate-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-migtest-$$"
  port="${MIGRATE_TEST_PORT:-55432}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  # Probe over TCP. On first start the image runs initdb against a temporary
  # server that listens on the socket only, then restarts; a socket probe can
  # pass in that window and the first client gets "Connection terminated
  # unexpectedly". The same applies to every *-test recipe below.
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist" \
    {{mise_exec}} bash ./{{app_dir}}/scripts/migrate-test.sh

# Verify migrate-preflight.sh's pgmigrations backfill against a throwaway postgres.
migrate-preflight-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-preflighttest-$$"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway postgres ($name)"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    pgvector/pgvector:pg15 >/dev/null
  # TCP probe, for the initdb restart window described in migrate-test.
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  # Run inside the db container (it has psql); the host may not.
  docker exec "$name" mkdir -p /work/scripts
  docker cp ./{{app_dir}}/scripts/. "$name:/work/scripts"
  docker cp ./{{app_dir}}/migrations "$name:/work/migrations"
  docker exec -e DATABASE_URL="postgres://djplaylist:test@127.0.0.1:5432/djplaylist" \
    "$name" bash /work/scripts/migrate-preflight-test.sh

# Verify genre seed replay and taxonomy admin mutations against real Postgres.
genres-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-genrestest-$$"
  port="${GENRES_TEST_PORT:-55439}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  RUN_DB_TESTS=1 {{mise_exec}} npm test --prefix {{app_dir}} -- --no-file-parallelism src/server/services/__tests__/genreAdminService.integration.test.ts src/server/repositories/__tests__/trackGenreRepository.integration.test.ts src/server/services/__tests__/genreReconciliation.integration.test.ts src/server/genres/genreFilter.integration.test.ts src/server/services/__tests__/genreSimilarity.integration.test.ts src/server/services/__tests__/genrePage.integration.test.ts src/server/genres/albumOverrides.integration.test.ts src/server/services/__tests__/discogsDateAdded.integration.test.ts

# Run the fingerprint schema integration tests against a throwaway pgvector db.
fingerprint-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-fptest-$$"
  port="${FINGERPRINT_TEST_PORT:-55433}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:fingerprints --prefix {{app_dir}}

# Browser tests for the floating player (Playwright, #484) against this worktree's running dev stack.
# Needs `just worktree-up` first; set E2E_BASE_URL to target another app. Installs Chromium on first use.
player-e2e *args:
  #!/usr/bin/env bash
  set -euo pipefail
  if [[ -z "${E2E_BASE_URL:-}" ]]; then
    env_file="$(ls .worktree/*.env 2>/dev/null | head -n1 || true)"
    port="$( [[ -n "$env_file" ]] && sed -n 's/^APP_PORT=//p' "$env_file" || true )"
    export E2E_BASE_URL="http://127.0.0.1:${port:-3000}"
  fi
  echo "→ player e2e against $E2E_BASE_URL"
  curl -fsS -o /dev/null "$E2E_BASE_URL/settings" || { echo "app not reachable at $E2E_BASE_URL (is the dev stack up?)"; exit 1; }
  {{mise_exec}} npx --prefix {{app_dir}} playwright install chromium
  RUN_E2E_TESTS=1 {{mise_exec}} npm run test:e2e --prefix {{app_dir}} -- {{args}}

# Run the audio ingest schema integration tests against a throwaway pgvector db.
ingest-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-ingesttest-$$"
  port="${INGEST_TEST_PORT:-55434}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:ingest --prefix {{app_dir}}

# Run the set derivation queries (#282) against a throwaway pgvector db.
set-derivation-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-settest-$$"
  port="${SET_DERIVATION_TEST_PORT:-55436}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:set-derivations --prefix {{app_dir}}

# Run the debug read queries against a throwaway pgvector db.
debug-reads-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-debugtest-$$"
  port="${DEBUG_TEST_PORT:-55435}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:debug-reads --prefix {{app_dir}}

# Run the audio-metadata backfill (#1049) against a throwaway pgvector db and real ffmpeg-generated files.
backfill-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-backfilltest-$$"
  port="${BACKFILL_TEST_PORT:-55441}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:audio-backfill --prefix {{app_dir}}

# Run the artist identity, import and reconcile tests (#703-#705) against a throwaway pgvector db.
artists-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-artiststest-$$"
  port="${ARTISTS_TEST_PORT:-55446}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:artists --prefix {{app_dir}}

# Run the template-versioned embedding queries (#407) and context retrieval (#408) against a throwaway pgvector db.
embedding-versions-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-embverstest-$$"
  port="${EMBEDDING_VERSIONS_TEST_PORT:-55440}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:embedding-versions --prefix {{app_dir}}

# Run the play detection schema and retention tests against a throwaway pgvector db.
play-detections-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-detecttest-$$"
  port="${PLAY_DETECTIONS_TEST_PORT:-55438}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:play-detections --prefix {{app_dir}}

# Run spin, recap and Home summary queries against a throwaway pgvector db.
spin-sessions-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-spintest-$$"
  port="${SPIN_SESSIONS_TEST_PORT:-55437}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:spin-sessions --prefix {{app_dir}}

# Run the record copy, care, stack and batch-log queries against a throwaway pgvector db.
record-care-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-recordcaretest-$$"
  port="${RECORD_CARE_TEST_PORT:-55439}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:record-care --prefix {{app_dir}}

# Run the ranking profile repository against a throwaway pgvector db (#1192).
ranking-profiles-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-rankingtest-$$"
  port="${RANKING_PROFILES_TEST_PORT:-55449}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:ranking-profiles --prefix {{app_dir}}

# Per-profile ratings (#1283): the track_ratings backfill (down, seed, up, compare) and repository SQL against a throwaway pgvector db.
track-ratings-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-ratingstest-$$"
  port="${TRACK_RATINGS_TEST_PORT:-55463}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:track-ratings --prefix {{app_dir}}

# Run the playlist owners migration (backfill to the owner, rollback) and cross-profile privacy queries against a throwaway pgvector db (#1284).
playlist-owners-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-playlistownerstest-$$"
  port="${PLAYLIST_OWNERS_TEST_PORT:-55464}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:playlist-owners --prefix {{app_dir}}

# "About this record" facts (#1331): the facts tables, idempotent writes, the master-year queue and artist links against a throwaway pgvector db.
album-facts-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albumfactstest-$$"
  port="${ALBUM_FACTS_TEST_PORT:-55465}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-facts --prefix {{app_dir}}

# "Your copy" (#1332): the playlists a record is in per profile (private ones hidden and uncounted), spin and care summaries against a throwaway pgvector db.
your-copy-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-yourcopytest-$$"
  port="${YOUR_COPY_TEST_PORT:-55468}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:your-copy --prefix {{app_dir}}

# The original year (#1338): the migration fill vs the reissue rule, the stored-year refresh, manual years, and the year sort and filters against a throwaway pgvector db.
album-years-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albumyearstest-$$"
  port="${ALBUM_YEARS_TEST_PORT:-55466}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-years --prefix {{app_dir}}

# Discogs marketplace prices (#1396): snapshot retention, the refresh claim, the due list and list summaries against a throwaway pgvector db.
album-market-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albummarkettest-$$"
  port="${ALBUM_MARKET_TEST_PORT:-55472}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-market --prefix {{app_dir}}

# Bandcamp lookup (#1397): the refresh claim, the due list, a saved result, confirm and reject, the badge query and the cascade against a throwaway pgvector db.
album-bandcamp-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albumbandcamptest-$$"
  port="${ALBUM_BANDCAMP_TEST_PORT:-55473}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-bandcamp --prefix {{app_dir}}

# Wanted-album promotions (#1387): detection by master, a full promotion across every table in the inventory, removal, keep both and a repeat, against a throwaway pgvector db.
album-promotions-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albumpromotionstest-$$"
  port="${ALBUM_PROMOTIONS_TEST_PORT:-55473}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-promotions --prefix {{app_dir}}

# Add to and remove from the Discogs wantlist (#1416): add then remove then a wantlist sync reaches the same state, with the Discogs calls mocked, against a throwaway pgvector db.
wantlist-write-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-wantlistwritetest-$$"
  port="${WANTLIST_WRITE_TEST_PORT:-55474}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:wantlist-write --prefix {{app_dir}}

# Discogs exploration cache (#1418): the three cache tables, listed masters beside the year backfill, and library-status reads, with Discogs faked, against a throwaway pgvector db.
discogs-explore-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-discogsexploretest-$$"
  port="${DISCOGS_EXPLORE_TEST_PORT:-55475}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:discogs-explore --prefix {{app_dir}}

# Exploration log (#1437): the events table's checks, batch insert, the three reads, the dismissed lookup and the row size, against a throwaway pgvector db.
explorations-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-explorationstest-$$"
  port="${EXPLORATIONS_TEST_PORT:-55476}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:explorations --prefix {{app_dir}}

# Usage rollup (#1519): concurrent flushes add up, compaction folds old hours into days and is idempotent, and reads span the line, against a throwaway pgvector db.
api-usage-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-apiusagetest-$$"
  port="${API_USAGE_TEST_PORT:-55478}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:api-usage --prefix {{app_dir}}

# Lock-screen push tokens (#1550): idempotent upserts, slot replacement, ended and revoked sessions, and the sender lease shared by two colours, against a throwaway pgvector db.
now-playing-push-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-nowplayingpushtest-$$"
  port="${NOW_PLAYING_PUSH_TEST_PORT:-55479}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:now-playing-push --prefix {{app_dir}}

# Banner notifications (#1577): target upserts, dedupe keys, retries and give-up, and two concurrent drainers sending each outbox row once (SKIP LOCKED), against a throwaway pgvector db.
notifications-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-notificationstest-$$"
  port="${NOTIFICATIONS_TEST_PORT:-55480}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:notifications --prefix {{app_dir}}

# Album of the day (#1627): the pool query, spin history, the listening-day window, a day written once by two racing writers, the push claimed once, outcomes, and a timer run leaving one outbox row, against a throwaway pgvector db.
album-of-the-day-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albumofthedaytest-$$"
  port="${ALBUM_OF_THE_DAY_TEST_PORT:-55481}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-of-the-day --prefix {{app_dir}}

# Explore on genre pages (#1438): the taste query, the explore_results upsert and topic_key, and passes per link, against a throwaway pgvector db.
explore-results-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-exploreresultstest-$$"
  port="${EXPLORE_RESULTS_TEST_PORT:-55477}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:explore-results --prefix {{app_dir}}

# Run the Discogs import job queries (one active per username, SKIP LOCKED, lease) against a throwaway pgvector db (#1274).
discogs-imports-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-discogsimportstest-$$"
  port="${DISCOGS_IMPORTS_TEST_PORT:-55451}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:discogs-imports --prefix {{app_dir}}

# Run the Redis integration tests against a throwaway redis container.
redis-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-redistest-$$"
  port="${REDIS_TEST_PORT:-63799}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway redis ($name) on :$port"
  docker run -d --name "$name" -p "$port:6379" redis:7-alpine >/dev/null
  for i in $(seq 1 30); do
    docker exec "$name" redis-cli ping >/dev/null 2>&1 && break
    sleep 1
  done
  REDIS_URL="redis://localhost:$port" \
    {{mise_exec}} npm run test:redis --prefix {{app_dir}}

# Artist profiles: storage, manual precedence, raw payload and resumable skip.
artist-profiles-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-artistprofilestest-$$"
  port="${ARTIST_PROFILES_TEST_PORT:-55467}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:artist-profiles --prefix {{app_dir}}

# Open-data storage, manual precedence and the backfill skip against real Postgres: artists (#1333), albums keyed by master (#1371).
artist-open-data-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-artistopendatatest-$$"
  port="${ARTIST_OPEN_DATA_TEST_PORT:-55469}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:artist-open-data --prefix {{app_dir}}

# Local-model album facts (#1334): storage, edit/hide precedence and the no-op rerun.
album-extracted-facts-test:
  #!/usr/bin/env bash
  set -euo pipefail
  name="groovenet-albumextractedfactstest-$$"
  port="${ALBUM_EXTRACTED_FACTS_TEST_PORT:-55470}"
  cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
  trap cleanup EXIT
  echo "→ starting throwaway pgvector ($name) on :$port"
  docker run -d --name "$name" --tmpfs /var/lib/postgresql/data \
    -e POSTGRES_USER=djplaylist -e POSTGRES_PASSWORD=test -e POSTGRES_DB=djplaylist \
    -p "$port:5432" pgvector/pgvector:pg15 >/dev/null
  for i in $(seq 1 60); do
    docker exec "$name" pg_isready -h 127.0.0.1 -U djplaylist -d djplaylist >/dev/null 2>&1 && break
    sleep 1
  done
  export DATABASE_URL="postgres://djplaylist:test@localhost:$port/djplaylist"
  {{mise_exec}} npm run migrate --prefix {{app_dir}} -- up
  {{mise_exec}} npm run test:album-extracted-facts --prefix {{app_dir}}

# Pulls the published images for TAG (default: newest release) into a throwaway
# Compose project and removes it afterwards (#1477).
# Blue/green swap: a download through the proxy survives two swaps, no request fails.
bluegreen-test tag="":
  RUN_BLUEGREEN_TESTS=1 ./scripts/bluegreen-swap-test.sh {{tag}}
