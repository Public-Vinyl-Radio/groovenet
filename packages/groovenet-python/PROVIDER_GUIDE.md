# Write a download provider

A provider is a small process that claims download jobs from a Groovenet app, fetches audio, and
hands the files back. It needs `APP_URL`, a Groovenet token and **one** mounted directory. No
Postgres, no Redis, no access to the library. The contract is in
[docs/design/download-providers.md](../../docs/design/download-providers.md); this guide is the
Python kit's side of it, `groovenet_client.provider`.

## Install the kit, pinned to a release

```bash
pip install "groovenet-python-client @ git+https://github.com/Public-Vinyl-Radio/groovenet.git@vX.Y.Z#subdirectory=packages/groovenet-python"
# with optional exception reporting:
pip install "groovenet-python-client[sentry] @ git+https://github.com/Public-Vinyl-Radio/groovenet.git@vX.Y.Z#subdirectory=packages/groovenet-python"
```

Pin the **release tag** of the app you run against: the tag is the version that goes with that
app's provider contract. The package's own `version` (in `pyproject.toml`) is the kit's API
version: it gains a minor when the public API grows and a major when it breaks, independent of
the app's release number. Needs Python 3.12+. The only hard dependency is `requests`; `sentry-sdk`
(extra `sentry`) is optional, and `provider.observability` does nothing without a `SENTRY_DSN`.

## A provider is a manifest and a `fetch`

[`examples/minimal_provider.py`](examples/minimal_provider.py) is the whole thing, and the kit's
tests run it. In outline:

```python
from groovenet_client.provider import run
from groovenet_client.provider.fetching import make_fetch

run(manifest(), make_fetch(download), health, tick=maybe_flush, on_stop=flush, on_error=capture_exception)
```

### The manifest

A `ProviderManifest` (`groovenet_client.providers`) says who the provider is: a stable `id`, a
`name`, a `version`, `kind` (`fetch` provides audio for a link; `import` offers files it
already has), the link kinds it `accepts`, the `scopes` it can serve (`track`, `album`), and
`capabilities` (`lossless`, `formats`, `needs_credentials`, `max_concurrency`). An optional
`settings_schema` adds per-provider options to the app's **Settings → Downloads** section, which
the app builds from it: no schema, no section. `contract` must be
`PROVIDER_CONTRACT_VERSION`; a job of another contract is refused for you.

**Credentials.** A `secret_file` field (a cookie export, say) puts an upload button on that page.
The app stores the file and hands it out only to your own token:
`download_secret_file(client, "<id>", "<key>", "<path in your own directory>")` from
`groovenet_client.provider.files` fetches it (0600, replaced atomically, `False` until the owner
uploads one). Do it from `tick` every minute or so, and keep the file in a dot-directory of
`PROVIDER_INCOMING_DIR` (names starting with `.` are never swept). The app does not inspect the file:
say whether it works as a health check whose `id` is the field's `key`, and Settings shows it beside
the upload. `capabilities.upgrade: true` tells the app you can replace a file it already has with a
better one (a job with `replace`); the "get the better version" prompts appear only while a routable
provider says so.

### Heartbeat, claim, progress, result

`run` does the protocol so a provider doesn't have to:

- **Heartbeat.** It registers the manifest and heartbeats every 30 s from a thread (a download
  blocks the main loop for minutes; the app calls a provider down after 90 s of silence). The
  `health()` you pass is called for each heartbeat (see below).
- **Claim.** It long-polls `jobs/next` and runs one job at a time through your `fetch(job, ctx)`.
- **Progress.** While `fetch` runs, a thread renews the job's lease with a progress report every
  third of `lease_seconds`. Add lines to the job's log with `ctx.log(...)` (or append to
  `ctx.logs`); set `ctx.progress`. If the lease is lost (a 409), `ctx.lost` is set: stop work.
- **Result.** Your `fetch` returns a `FetchResult` (`status: "completed"`, `files`, `source`) or
  raises `FetchFailed(code, message, retryable)` with one of the contract's error codes
  (`not_found`, `auth_required`, `rate_limited`, ...). Anything else it raises becomes a failed
  result. Every claimed job gets exactly one result.
- **Drain.** On SIGTERM it finishes the job in hand and exits; `on_stop` runs on the way out.

### The incoming directory

`PROVIDER_INCOMING_DIR` (default `/app/incoming`) is the provider's one mount. A job names its own
subdirectory, `ctx.output_dir`. **Write files only there**, and name them in the result by a
path relative to it, never absolute and never with `..`: the kit replaces a result that breaks this
with a failure. The app validates the files, moves them into the library and queues analysis.

`make_fetch(download)` does the usual work for a downloader that writes into a scratch directory
(`PROVIDER_DOWNLOAD_DIR`, default `/app/downloads`): it picks the job's track, calls
`download(url, scratch_dir, track_id, settings, log, fallback_info)`, classifies its errors into
contract codes, moves the file into `ctx.output_dir`, makes it readable by the app and builds the
result. `fallback_info` and `reports_fallback=True` let a lossless provider report a quality
fallback.

### Health checks

`health()` returns a `ProviderHealth`: `state` (`ok`, `degraded`, `down`), an optional `detail`
shown on the System page, and optional named `checks` (for example a credentials check with a
timestamp). Make it cheap and never raise; it runs on the heartbeat thread. The container
`HEALTHCHECK` is `python -m groovenet_client.provider.healthcheck`: it passes while the alive file
(`PROVIDER_ALIVE_FILE`) the heartbeat thread touches is recent.

## The helper modules

Small, public, and the same ones the in-repo providers use:

| Module                      | What it gives a provider                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `provider.fetching`         | `make_fetch`, `classify_error` (message to contract code), `safe_name`                                          |
| `provider.files`            | `make_library_readable`, `cleanup_download_directory`, `audio_files_since`, `non_empty_audio_file`, `file_size` |
| `provider.usage`            | `record_call`, `error_outcome`, `stderr_outcome`, `flush`, `maybe_flush`: outbound call counters (below)        |
| `provider.observability`    | `init_sentry(default_service)`, `capture_exception`: optional, exception-only, scrubbed                         |
| `provider.subprocess_utils` | `run_subprocess(cmd, timeout=, log_sink=)`: no stdin, tolerant decoding, truncated output into the job log      |
| `provider.log`              | `configure_logging(name)` once at start-up; the helpers above log under that name                               |

**Usage events.** Record each call your provider makes to an outside service with
`record_call(provider, op, outcome, ms, host=...)`. It prints one JSON line (`evt: "outbound"`) and
adds to counters that `flush()` posts to the app (call `maybe_flush` from `run`'s `tick` and
`flush` from `on_stop`). Keep `op` a named operation and log only a host, never a URL.

## Test it without the full stack

`groovenet_client.provider.testing` runs your `fetch` against a stub app:

```python
from groovenet_client.provider.testing import check_fetch

def test_my_provider_keeps_the_contract(tmp_path):
    stub = check_fetch(make_fetch(download), job, str(tmp_path))
    (job_id, result), = stub.results
    assert result["status"] == "completed"
```

`check_fetch` fails when the provider doesn't produce exactly one result for the claimed job, doesn't
renew the lease, or returns a failed result without an error; the kit's path rule applies on
the way. `StubApp` (the stand-in for `GroovenetClient`) records the heartbeats, progress reports and
results for assertions, and can simulate a lost lease. The kit's own tests do the same for the
example provider (`tests/test_example_provider.py`), and
[`scripts/check-outside-install.sh`](scripts/check-outside-install.sh) shows the setup from a clean
virtualenv outside this repository, which CI runs on every change.
