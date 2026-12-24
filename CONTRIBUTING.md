# Contributing

Thanks for helping improve GrooveNet. For larger changes, open an issue first so we can agree on the approach.

## Development setup

Follow the [development setup guide](https://groovenet.publicvinylradio.com/docs/getting-started/running/#development-and-production) for prerequisites, bootstrap, and the local development stack.

## Toolchain and dependencies

The repository pins Node and npm in `.mise.toml` and package manifests. Use `mise` to select the versions, then install dependencies with `npm ci`. Keep lockfiles committed and up to date; dependency changes should leave a clean `npm ci` install.

The npm version is pinned exactly in eight places (`package.json`, `my-collection-search/package.json` and `site/package.json` `engines.npm`, `.mise.toml` and `mise.lock`, `.github/docker/ci-base.Dockerfile`, `site/netlify.toml` and the build example in `.github/docker/README.md`). Don't edit them by hand: `node scripts/bump-npm-toolchain.mjs X.Y.Z` rewrites all of them and refreshes `mise.lock`, and `scripts/check-npm-toolchain.mjs` fails if any one disagrees. The weekly `bump-npm-toolchain` workflow does this automatically for the newest npm in the current major that is at least 14 days old; a new major needs `--major` and a person.

## Before opening a pull request

- Use a Conventional Commit title, such as `fix: correct playlist ordering`. Release-please reads the PR title when preparing releases.
- Run `just lint-all` and fix any failures.
- Changed executable lines must meet Codecov's patch coverage requirement. Run coverage for the component you changed.
- Include a migration with database schema changes and verify it with `just migrate-test`.
- Run the database integration tests with `just db-test` (add a filter such as `just db-test spin` to narrow it) when changing code they cover; CI runs all of them. A new integration test is a file named `*.integration.test.ts`, gated on `RUN_DB_TESTS`, and nothing else needs registering. `just db-destructive-test`, `just migrate-test` and `just redis-test` cover the suites that cannot share the common run.

## PR screenshots

Show UI changes with screenshots in the PR body. Capture them with headless Playwright (from `my-collection-search/node_modules`) or a browser, then upload them to the Cloudflare R2 bucket:

```bash
just pr-screenshots <pr> a.png b.png [--dir <name>] [--force]
```

Each file goes to `pr/<pr>/[<dir>/]<basename>`, and the recipe prints one `![name](url)` Markdown line per file to paste into the PR. It refuses to overwrite an existing key unless you pass `--force`. Credentials are `PR_ASSETS_*` (see `.env.example`), read from the environment or from 1Password; without them the recipe stops with an error before uploading anything. The old `pr-assets/*` orphan branches are retired: don't create new ones.

## Formatting

Use `just format` to format tracked files and `just format-check` to check without writing. Prettier handles JavaScript, TypeScript, JSON, YAML, Markdown, and CSS; Ruff handles Python.

## Storybook

Run `just storybook` to start Storybook at <http://localhost:6006>. The repository's [agent guide](CLAUDE.md) has details on connecting it to the development app.

## Python API client

Python services share the hand-written client in `packages/groovenet-python`. Add only consumed endpoints, with exact-request and error tests, and update the OpenAPI contract with `just generate-spec`. See the [Python client guide](packages/groovenet-python/CLAUDE.md).

## Repository guidance

This guide is for human contributors. The [root `CLAUDE.md`](CLAUDE.md) documents agent and maintainer workflows; it links back here for contribution requirements.
