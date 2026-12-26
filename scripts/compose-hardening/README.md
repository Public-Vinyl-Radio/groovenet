# Container hardening (#1074)

What every Compose service gets, why, and how CI keeps it that way. Part of the
self-host epic (#926): hardening, with auth (#569), gates any public mode.

## Rules

`scripts/compose-hardening/check.py` renders `docker compose config` for each
overlay combination we ship (base, bluegreen, local, installer, prod, dev,
prod + players) and fails when a service:

| Rule                | Meaning                                               |
| ------------------- | ----------------------------------------------------- |
| published port      | any service other than `app` or `proxy` publishes one |
| Docker socket       | anything mounts `docker.sock` (root on the host)      |
| privileged          | `privileged: true`                                    |
| `no-new-privileges` | `security_opt` lacks `no-new-privileges:true`         |
| `cap_drop`          | `cap_drop` lacks `ALL`                                |
| `mem_limit`         | no memory limit                                       |

Run it with `just compose-hardening-check`. Services in the `players` profile
(`docker-compose.players.yml`, the opt-in OwnTone/AirPlay overlay) are exempt from
the port and hardening rules: AirPlay and mDNS need `network_mode: host`. They are
still checked for the Docker socket and `privileged`.

## Capabilities

Every service drops all capabilities. Once every image is non-root (below), the
only service that adds any back is `volume-perms`:

| Service         | `cap_add`                                   | Why                                                                                                               |
| --------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `volume-perms`  | CHOWN, DAC_OVERRIDE, FOWNER                 | Re-owns volumes that older root containers (or a host) left with other owners. Runs, then exits.                  |
| `app` (dev)     | CHOWN, DAC_OVERRIDE, FOWNER, SETUID, SETGID | The `next dev` target still starts as root to adopt the checkout's uid, then drops with `gosu`. Dev overlay only. |
| everything else | none                                        | Verified by running every workload with none.                                                                     |

While the images were still root, each add-back was checked by removing it: Postgres
needed CHOWN, DAC_OVERRIDE, FOWNER, SETUID and SETGID (without FOWNER or DAC_OVERRIDE
its entrypoint logs `chmod ... Operation not permitted`), Redis SETUID and SETGID
(plus CHOWN for restored volumes), the download worker DAC_OVERRIDE to write the
volumes the app owned. Running as the stock `postgres` and `redis` users skips those
entrypoints, so none of them are needed now.

## Users

One scheme: **uid/gid 1001** in every Groovenet image (`nextjs:nodejs` in the web image,
`groovenet:groovenet` in the Python and Essentia ones), and the stock `postgres` and
`redis` users through `user:` for the two official images. Why 1001:

- It is what `entrypoint.sh` has always chowned the app's volumes to, so existing
  volumes already match and need almost no migration.
- One uid across services means shared volumes (audio, cookies, essentia-data, covers,
  the ingest volume) work without group permissions or ACLs.

The `volume-perms` one-shot service (see `RELEASING.md`) fixes ownership of existing
volumes on every `up`.

## Read-only root filesystems

Every service sets `read_only: true`. What a service writes outside its volumes, found
with `docker diff` after a full workload (download, analysis, fingerprint index and
ingest, optimise, backup with restic, a page sweep):

| Service              | Writable paths                                                                                     | Why                                                                                                                                                                             |
| -------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app`                | tmpfs `/tmp` (256m), `.next/cache` (128m)                                                          | Next's image cache; `RESTIC_CACHE_DIR=/tmp/restic-cache`. The links to the volumes are made at image build (`link-volumes.sh`).                                                 |
| `db`                 | tmpfs `/tmp`, `/var/run/postgresql`                                                                | the Unix socket and its lock file                                                                                                                                               |
| `redis`              | none                                                                                               | `/data` is a volume                                                                                                                                                             |
| `essentia`           | tmpfs `/tmp` (`ESSENTIA_TMP_SIZE`, 1g)                                                             | each track is downloaded there before analysis, so this caps the file size; counts toward the memory limit                                                                      |
| `ga-service`         | tmpfs `/tmp` (32m)                                                                                 | nothing in practice                                                                                                                                                             |
| `download-worker`    | volume `worker_tmp` (`/tmp`), tmpfs `$HOME`                                                        | the media worker fetches each track there for analysis; `$HOME` holds caches                                                                                                    |
| `provider-*`         | own volumes `<provider>_downloads` (`/app/downloads`) and `<provider>_tmp` (`/tmp`), tmpfs `$HOME` | downloads are staged on disk (gigabytes for lossless albums), `$HOME` holds yt-dlp and gamdl caches (the yt-dlp provider is its own image, #1681); each provider clears its own |
| `fingerprint-*`      | tmpfs `/tmp` (64m)                                                                                 | ffmpeg's buffered stderr                                                                                                                                                        |
| `migrate`, `scripts` | tmpfs `/tmp`, `$HOME`                                                                              | npm's logs and update check                                                                                                                                                     |
| `volume-perms`       | none                                                                                               |                                                                                                                                                                                 |

tmpfs memory counts toward the service's `mem_limit`. Left writable: only the `app` in
the dev overlay (`next dev` writes all over its bind-mounted checkout).

## Memory limits

`mem_limit` is what plain `docker compose` enforces. Each reads an env var
(`.env.example`) so a small VPS can lower them. Measured on this branch, arm64 Docker
Desktop, all services, `docker stats` peak while running a 7-minute essentia
analysis, a fingerprint index job, an ingest chunk, a 300-track playlist optimise and a
`pg_dump` backup at the same time (the library is about 4,100 tracks):

| Service                | Idle                     | Peak under load | Default limit |
| ---------------------- | ------------------------ | --------------- | ------------- |
| app (production image) | 250 MiB                  | 309 MiB         | 1536m         |
| app (`next dev`)       | 520 MiB                  | 927 MiB         | 4g (dev only) |
| db                     | 38 MiB (empty) / 148 MiB | 153 MiB         | 1g            |
| redis                  | 6 MiB                    | 6 MiB           | 256m          |
| essentia, 7-min WAV    | 43 MiB                   | 376 MiB         | 2g            |
| essentia, 30-min WAV   |                          | 975 MiB         | 2g            |
| ga-service             | 50 MiB                   | 58 MiB          | 512m          |
| download-worker        | 28 MiB                   | 61 MiB          | 1536m         |
| fingerprint-service    | 47 MiB                   | 189 MiB         | 768m          |
| fingerprint-set-worker | 45 MiB                   | 171 MiB         | 768m          |

Essentia's peak grows with track length, about 1 GB for 30 minutes of WAV, so it has the
largest limit. A limit that is too low shows up as an OOM-killed container
(`docker inspect -f '{{.State.OOMKilled}}'`), and `restart: unless-stopped` brings it back.

## Pinned and scanned images

Every external base image carries a digest (`python:3.15-slim@sha256:...`), in the
Dockerfiles (`node`, `python`, the Essentia base, and `uv`, which is its own `FROM ... AS uv`
stage so Dependabot sees it) and for the stock images in compose (`pgvector`, `redis`,
`alpine`). `check.py` fails an unpinned one. The digests are the multi-arch index, so they
resolve on amd64 and arm64.

**Updates:** Dependabot's `docker` ecosystem (one entry for the web app, one shared by the four
Python services so a uv or base-image patch bump opens a single PR) and `docker-compose` ecosystem bump the tag and digest together, weekly. The `# syntax=` line of a Dockerfile is not pinned: Dependabot does not update it.

**Scanning:** `.github/workflows/image-scan.yml` builds each image (`webapp`, `webapp-migrate`,
`essentia-api`, `ga-service`, `download-worker`, `provider-ytdlp`, `fingerprint-service`) and runs Trivy with
`--severity CRITICAL --ignore-unfixed`, failing when a critical vulnerability has a fixed
version. It runs when an image's inputs change, on every push to main and weekly, because a new CVE
needs no change in this repo to turn a build red. Lower severities and unfixed findings do not fail.
The stock `db` and `redis` images are not scanned: they are upstream's to fix, and the digest
bump is how we pick up their rebuilds.

**To allowlist a finding**, add it to `.trivyignore.yaml` with its `id`, the `paths` it was found
at, a `statement` saying why it is safe and what removes it, and an `expired_at` date. The date
makes the entry stop working, so an exception cannot be forgotten. Prefer a fix (bump the
dependency, or `apk upgrade` / `apt-get upgrade` the package). To run the scan locally, see the
comment at the top of that file.

## Opt-in lossless wrapper

`gamdl-wrapper` is excluded from `all`: only the `lossless` profile starts it.
It uses the owner-built `wrapper-v2:1.0.0-local-amd64` or `wrapper-v2:1.0.0-local-arm64` image
with the matching platform with `pull_policy:
never`, no ports, uid 1000, a read-only root, memory limit, init and session volume.
The exact [1.0.0 Compose source](https://github.com/glomatico/wrapper-v2/blob/1.0.0/compose.yaml)
drops all capabilities and adds only `SYS_ADMIN` (PID/mount namespaces and mounts)
and `SYS_CHROOT` (Android chroot). `SYS_PTRACE` from the older spike is unnecessary.
AppArmor is unconfined for namespace/mount operations. `no-new-privileges` would
prevent the non-root launcher's file capabilities taking effect; that rule and
registry digest pinning have a narrowly validated exception for this exact local
image/service/profile. Other hardening rules remain enforced. Real runtime
validation is still an owner step; no real wrapper has been started here.
