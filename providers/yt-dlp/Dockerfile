# syntax=docker/dockerfile:1.7
# The yt-dlp download provider (#1681, epic #1665): YouTube and SoundCloud links. It needs no
# wrapper, no Apple credentials, no Redis and no Postgres, only APP_URL, a token and its own
# incoming directory. Built from the project root for packages/groovenet-python.
# uv is pinned too (a tag and its digest); a FROM line so Dependabot can update it.
FROM ghcr.io/astral-sh/uv:0.14.0@sha256:63f073253f2826c7776cfd6072c08003422c4ada0ed87c7edc734ad2358f2c7f AS uv

# Same Python and digest as download-worker, ga-service and fingerprint-service.
FROM python:3.15-slim@sha256:614f36057c9e5cc2d5e0f537d9e6986170e27bc010d05aefe969ab3e11da9f5f AS builder

COPY --from=uv /uv /bin/uv

ENV UV_PROJECT_ENVIRONMENT=/opt/venv

# Only the client's build inputs; the venv installs it editable from this path, so the
# final stage must have it at the same place.
COPY packages/groovenet-python/pyproject.toml packages/groovenet-python/README.md /app/packages/groovenet-python/
COPY packages/groovenet-python/groovenet_client /app/packages/groovenet-python/groovenet_client

COPY providers/yt-dlp/pyproject.toml providers/yt-dlp/uv.lock /app/providers/yt-dlp/

WORKDIR /app/providers/yt-dlp

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

# Same pinned digest as the builder: the venv's interpreter paths and ABI must match.
FROM python:3.15-slim@sha256:614f36057c9e5cc2d5e0f537d9e6986170e27bc010d05aefe969ab3e11da9f5f

# `upgrade` pulls in Debian security fixes released after the pinned base image (the image
# scan fails on a CRITICAL that has a fix). yt-dlp extracts audio with ffmpeg; nothing else
# is installed, and there is no curl, git or compiler at runtime.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt/lists,sharing=locked \
    rm -f /var/lib/apt/lists/lock /var/cache/apt/archives/lock && \
    apt-get update && apt-get upgrade -y && apt-get install -y \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/opt/venv/bin:$PATH"

COPY --from=builder /opt/venv /opt/venv
COPY --from=builder /app/packages/groovenet-python /app/packages/groovenet-python

WORKDIR /app/providers/yt-dlp

COPY providers/yt-dlp/provider_ytdlp/ /app/providers/yt-dlp/provider_ytdlp/

# Not root (#1074). uid/gid 1001 is shared by every Groovenet image so the incoming volume
# is writable without group tricks (the `volume-perms` service re-owns it). HOME holds the
# yt-dlp cache.
RUN groupadd --gid 1001 groovenet && \
    useradd --uid 1001 --gid 1001 --create-home --shell /usr/sbin/nologin groovenet && \
    mkdir -p /app/incoming /app/downloads && \
    chown groovenet:groovenet /app/incoming /app/downloads
USER groovenet

# A provider has no HTTP server and no Redis: its liveness is an "alive" file its heartbeat
# thread touches (groovenet_client.provider.healthcheck).
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -m groovenet_client.provider.healthcheck

CMD ["python", "-m", "provider_ytdlp"]
