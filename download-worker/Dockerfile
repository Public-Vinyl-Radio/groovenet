# syntax=docker/dockerfile:1.7
# uv is pinned too (a tag and its digest); a FROM line so Dependabot can update it.
FROM ghcr.io/astral-sh/uv:0.13.14@sha256:c27ad011934a5ce853963fef628d402706dac38f6621bf9ccdae416e8fb225e8 AS uv

# Build context: project root (needed to access packages/groovenet-python)
# Keep on Python 3.13. gamdl's pywidevine/protobuf dependency crashes at import
# on 3.14 ("TypeError: Metaclasses with custom tp_new are not supported"), which
# fails every Apple Music download. Dependabot must NOT bump this: it is ignored
# in .github/dependabot.yml, and docker-publish.yml smoke-tests `gamdl --help`
# in the built image. Revisit once gamdl/pywidevine/protobuf support 3.14.
FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7 AS builder

# The compiler toolchain lives only here, so uv can build wheels without the
# compiler and the kernel headers (linux-libc-dev) reaching the final image.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    rm -f /var/lib/apt/lists/lock /var/cache/apt/archives/lock && \
    apt-get update && apt-get install -y \
    git \
    build-essential

COPY --from=uv /uv /bin/uv

ENV UV_PROJECT_ENVIRONMENT=/opt/venv

# Copy only the client build inputs, keeping tests/docs out of the image. The
# venv installs the client editable from this path, so the final stage must
# have it at the same place.
COPY packages/groovenet-python/pyproject.toml packages/groovenet-python/README.md /app/packages/groovenet-python/
COPY packages/groovenet-python/groovenet_client /app/packages/groovenet-python/groovenet_client

COPY download-worker/pyproject.toml download-worker/uv.lock /app/download-worker/

WORKDIR /app/download-worker

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# Same pinned digest as the builder: the venv's interpreter paths and ABI must match.
FROM python:3.13-slim@sha256:168d3a5d10f2152f8e8d77b6843ac82c22a846cfefeef7afdf9aa630404e82a7

# `upgrade` pulls in Debian security fixes released after the pinned base image
# (the image scan fails on a CRITICAL that has a fix), and changing this line
# also invalidates a stale cached apt layer. Only the runtime tools are
# installed: nothing in worker/ calls curl, git or a compiler.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    rm -f /var/lib/apt/lists/lock /var/cache/apt/archives/lock && \
    apt-get update && apt-get upgrade -y && apt-get install -y \
    ffmpeg \
    mediainfo \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/venv/bin:$PATH"

COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /app/packages/groovenet-python /app/packages/groovenet-python

WORKDIR /app/download-worker

COPY download-worker/ /app/download-worker/

# Not root (#1074). uid/gid 1001 is shared by every Groovenet image, so the
# volumes the worker shares with the app (audio, covers, cookies, essentia-data)
# are writable without group tricks. Existing volumes are re-owned on upgrade by
# the `volume-perms` service. HOME holds the gamdl and yt-dlp caches.
RUN groupadd --gid 1001 groovenet && \
    useradd --uid 1001 --gid 1001 --create-home --shell /usr/sbin/nologin groovenet && \
    mkdir -p /app/audio /app/downloads /app/cookies /app/essentia-data /app/public/uploads/album-covers && \
    chown groovenet:groovenet /app/audio /app/downloads /app/cookies /app/essentia-data /app/public/uploads/album-covers
USER groovenet

# The worker has no HTTP server; liveness is a recent heartbeat key in Redis
# refreshed by the main loop (worker.healthcheck reads it).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -m worker.healthcheck

CMD ["python", "-m", "worker.main"]
