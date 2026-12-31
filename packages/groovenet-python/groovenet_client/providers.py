"""Download provider contract v1 (epic #1665), mirrored from `@groovenet/contracts`.

The Zod schemas in `packages/groovenet-contracts/src/downloadProviders.ts` are the
source of truth; these TypedDicts are their wire shapes for a provider written in
Python. They carry no behaviour. Add fields here only after the contract has them.
"""

from typing import Any, Literal, NotRequired, TypedDict

PROVIDER_CONTRACT_VERSION = 1

ProviderKind = Literal["fetch", "import"]
ProviderScope = Literal["track", "album"]
ProviderOp = Literal["fetch", "match"]
ProviderFormat = Literal["flac", "alac", "m4a", "mp3", "opus", "wav"]
ProviderHealthState = Literal["ok", "degraded", "down"]
ProviderErrorCode = Literal[
    "auth_required",
    "subscription_required",
    "not_found",
    "region_unavailable",
    "rate_limited",
    "timeout",
    "invalid_job",
    "source_changed",
    "internal",
]

# A short lowercase token: `apple_music`, `youtube`, or one a provider declares.
LinkKind = str


class ProviderAcceptsLinkKind(TypedDict):
    link_kind: LinkKind


class ProviderAcceptsUrlHost(TypedDict):
    url_host: str


ProviderAccepts = ProviderAcceptsLinkKind | ProviderAcceptsUrlHost


class ProviderRateLimit(TypedDict):
    requests: int
    per_seconds: int


class ProviderCapabilities(TypedDict):
    match: bool
    lossless: bool
    formats: list[ProviderFormat]
    needs_credentials: bool
    #: Can replace a file the library already has with a better one (a job with `replace`).
    #: The app offers "upgrade" prompts only while a routable provider says so.
    upgrade: NotRequired[bool]
    max_concurrency: int
    rate_limit: NotRequired[ProviderRateLimit]


class ProviderSettingsOption(TypedDict):
    value: str
    label: str


class ProviderSettingsField(TypedDict):
    """One flat field: `enum` (with `options`), `boolean`, `integer` (with `min`/`max`) or `secret_file`.

    A `secret_file` is a credential the owner uploads in Settings (a cookie export, say). It has
    no `default`: fetch it with `GroovenetClient.fetch_provider_file`, or let
    `groovenet_client.provider.files.download_secret_file` write it to your own directory. Report
    whether it works as a health check whose `id` is the field's `key`.
    """

    type: Literal["enum", "boolean", "integer", "secret_file"]
    key: str
    label: str
    help: NotRequired[str]
    default: NotRequired[str | bool | int]
    options: NotRequired[list[ProviderSettingsOption]]
    min: NotRequired[int]
    max: NotRequired[int]
    accept: NotRequired[list[str]]
    max_bytes: NotRequired[int]


class ProviderSettingsSchema(TypedDict):
    fields: list[ProviderSettingsField]


class ProviderManifest(TypedDict):
    contract: int
    id: str
    name: str
    version: str
    kind: ProviderKind
    accepts: list[ProviderAccepts]
    scopes: list[ProviderScope]
    capabilities: ProviderCapabilities
    settings_schema: NotRequired[ProviderSettingsSchema]


class ProviderHealthCheck(TypedDict):
    id: str
    label: str
    state: str
    checked_at: str


class ProviderHealth(TypedDict):
    state: ProviderHealthState
    detail: NotRequired[str]
    checks: NotRequired[list[ProviderHealthCheck]]


class ProviderHeartbeat(ProviderManifest):
    health: ProviderHealth


class ProviderJobTrack(TypedDict):
    track_id: str
    position: str | None
    title: str
    artist: str
    duration_seconds: float | None
    isrc: str | None
    links: dict[LinkKind, str]


class ProviderJobAlbum(TypedDict):
    title: str
    artist: str
    year: str | None


class ProviderJobTarget(TypedDict):
    friend_id: int
    release_id: str | None
    album: NotRequired[ProviderJobAlbum]
    tracks: list[ProviderJobTrack]


class ProviderJobSource(TypedDict):
    url: str
    link_kind: LinkKind


class ProviderJobReplace(TypedDict):
    local_audio_url: str


class ProviderJobOutput(TypedDict):
    dir: str


class ProviderJob(TypedDict):
    contract: int
    job_id: str
    provider: str
    op: ProviderOp
    scope: ProviderScope
    attempt: int
    lease_seconds: int
    target: ProviderJobTarget
    source: ProviderJobSource | None
    replace: NotRequired[ProviderJobReplace]
    options: dict[str, Any]
    output: ProviderJobOutput


class ProviderProgress(TypedDict):
    progress: float
    stage: NotRequired[str]
    log: NotRequired[list[str]]


class ProviderError(TypedDict):
    code: ProviderErrorCode
    message: str
    retryable: bool


class ProviderFile(TypedDict):
    """A file the provider wrote, `path` relative to `output.dir` (no `..`, not absolute)."""

    path: str
    track_id: NotRequired[str]
    position: NotRequired[str]
    format: str
    codec: NotRequired[str]
    sample_rate: NotRequired[int]
    bit_depth: NotRequired[int]
    bytes: int
    sha256: NotRequired[str]


class ProviderFetchedSource(TypedDict):
    url: str
    provider_ref: NotRequired[str]


class ProviderQualityFallback(TypedDict):
    requested: str
    delivered: str
    reason: str


class FetchResult(TypedDict):
    status: Literal["completed", "failed"]
    error: NotRequired[ProviderError]
    files: list[ProviderFile]
    source: NotRequired[ProviderFetchedSource]
    quality_fallback: NotRequired[ProviderQualityFallback]
    details: NotRequired[dict[str, Any]]


class MatchCandidateQuality(TypedDict):
    lossless: bool
    format: NotRequired[str]


class MatchCandidate(TypedDict):
    track_id: str
    url: str
    link_kind: LinkKind
    confidence: float
    title: NotRequired[str]
    artist: NotRequired[str]
    duration_seconds: NotRequired[float]
    quality: NotRequired[MatchCandidateQuality]


class MatchResult(TypedDict):
    status: Literal["completed", "failed"]
    error: NotRequired[ProviderError]
    candidates: list[MatchCandidate]


class ProviderHeartbeatResponse(TypedDict):
    """`PUT /api/providers/{id}`: how the app took the heartbeat."""

    id: str
    state: Literal["ok", "degraded", "down", "incompatible"]
    routable: bool
    contract_supported: bool
    supported_contract: int


class ProviderProgressResponse(TypedDict):
    lease_expires_at: str


class ProviderResultResponse(TypedDict):
    """`requeued` means the job goes back to a queue: a retry, or the track's next source."""

    outcome: Literal["completed", "failed", "requeued"]


class ImportTags(TypedDict, total=False):
    """Tags read from an imported file; `track_number` is as tagged ("3", "3/12", "A2")."""

    title: str
    artist: str
    album: str
    album_artist: str
    track_number: str
    isrc: str
    discogs_release_id: str
    year: str


class ImportOfferFile(TypedDict):
    """A file an import provider found. `path` is relative to the folder it watches."""

    sha256: str
    path: str
    size_bytes: int
    duration_seconds: float | None
    format: str
    tags: ImportTags


class ImportOffersBody(TypedDict):
    contract: Literal[1]
    files: list[ImportOfferFile]


class ImportOfferDecision(TypedDict):
    sha256: str
    status: Literal["accepted", "review", "known", "skipped"]


class ImportOffersResponse(TypedDict):
    offers: list[ImportOfferDecision]


class ImportAcceptedOffer(TypedDict):
    offer_id: int
    sha256: str
    path: str
    output_dir: str


class ImportNextResponse(TypedDict):
    scan_requested: bool
    accepted: list[ImportAcceptedOffer]
