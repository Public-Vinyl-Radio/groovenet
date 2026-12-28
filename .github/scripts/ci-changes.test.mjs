import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { changedFiles, classify, writeOutputs } from "./ci-changes.mjs";

const enabled = (files) =>
  Object.entries(classify(files))
    .filter(([, value]) => value)
    .map(([key]) => key)
    .sort();

test("web design changes skip services, SDKs and database jobs", () => {
  assert.deepEqual(
    enabled([
      "my-collection-search/src/components/AlbumResult.tsx",
      "my-collection-search/src/app/albums/page.tsx",
    ]),
    ["ci_image", "lint", "web", "webapp"],
  );
});

test("service edits select their own suite and image", () => {
  assert.deepEqual(enabled(["fingerprint-service/fingerprint_service/worker.py"]), [
    "ci_image",
    "fingerprint",
    "fingerprint_service",
  ]);
  assert.deepEqual(enabled(["download-worker/uv.lock"]), ["download", "download_worker"]);
  assert.deepEqual(enabled(["providers/yt-dlp/provider_ytdlp/download.py"]), [
    "provider_ytdlp",
    "ytdlp",
  ]);
  assert.deepEqual(enabled(["ga-service/main.py"]), ["ga", "ga_service"]);
  assert.deepEqual(enabled(["essentia-api/Dockerfile"]), ["essentia"]);
});

test("shared clients and contracts select downstream consumers", () => {
  for (const key of [
    "python",
    "download",
    "ytdlp",
    "fingerprint",
    "download_worker",
    "provider_ytdlp",
    "fingerprint_service",
  ]) {
    assert.equal(classify(["packages/groovenet-python/src/client.py"])[key], true, key);
  }
  for (const key of ["contracts", "client", "player", "cli", "web", "python", "migrate", "redis"]) {
    assert.equal(classify(["packages/groovenet-contracts/src/index.ts"])[key], true, key);
  }
  for (const key of ["cli", "web", "webapp"])
    assert.equal(classify(["packages/groovenet-client/src/client.ts"])[key], true, key);
  assert.equal(classify(["packages/groovenet-player/src/server/store.ts"]).migrate, true);
});

test("server, migration and API edits retain contract and integration checks", () => {
  for (const path of [
    "src/api-contract/routes.ts",
    "src/server/db.ts",
    "src/app/api/tracks/route.ts",
    "migrations/001.js",
    "package-lock.json",
    "scripts/generate-openapi-json.ts",
    "src/test/integrationSetup.ts",
    "vitest.integration.config.ts",
    "tsconfig.json",
  ]) {
    const result = classify([`my-collection-search/${path}`]);
    for (const key of ["web", "python", "migrate", "redis"])
      assert.equal(result[key], true, `${path}: ${key}`);
  }
});

test("Swift package changes select the macOS package tests; iOS app changes do not", () => {
  for (const path of [
    "packages/groovenet-swift/Package.swift",
    "packages/groovenet-swift/Tests/GroovenetAPITests/OfflinePlaylistTests.swift",
  ]) {
    assert.deepEqual(enabled([path]), ["swift_api"], path);
  }
  assert.equal(
    classify(["ios/DJPlaylistMobile/DJPlaylistMobile/Services/OfflinePlaylistStore.swift"])
      .swift_api,
    false,
  );
});

test("lockfile, contracts, client and daemon-only player changes leave the macOS player job off", () => {
  for (const path of [
    "package-lock.json",
    "packages/groovenet-contracts/src/spins.ts",
    "packages/groovenet-client/src/index.ts",
    "packages/groovenet-player/src/server/store.ts",
    "packages/groovenet-player/package.json",
  ]) {
    const result = classify([path]);
    assert.equal(result.player, true, `${path}: player`);
    assert.equal(result.player_macos, false, `${path}: player_macos`);
  }
});

test("the Swift helper, its smoke test and the helper wiring select the macOS player job", () => {
  for (const path of [
    "packages/groovenet-player/macos/Package.swift",
    "packages/groovenet-player/macos/Sources/main.swift",
    "packages/groovenet-player/src/nowPlayingHelper.ts",
    "packages/groovenet-player/src/nowPlayingHelper.test.ts",
    "packages/groovenet-player/src/nowPlayingTarget.ts",
    "packages/groovenet-player/src/index.ts",
    "packages/groovenet-player/scripts/now-playing-smoke.mjs",
    "packages/groovenet-player/scripts/now-playing.sh",
  ]) {
    assert.equal(classify([path]).player_macos, true, path);
  }
});

test("full runs and CI-file edits turn both macOS jobs on", () => {
  const full = classify([], { full: true });
  assert.equal(full.player_macos, true);
  assert.equal(full.swift_api, true);
  assert.equal(classify([], { mainPush: true }).force_all, true);
});

test("the shared play-rule fixture also runs the Swift package tests", () => {
  assert.equal(
    classify(["packages/groovenet-contracts/fixtures/play-threshold.json"]).swift_api,
    true,
  );
  assert.equal(classify(["packages/groovenet-contracts/src/spins.ts"]).swift_api, false);
});

test("workflow and toolchain edits rerun tests; main always has every release image", () => {
  for (const path of [
    ".github/workflows/test.yml",
    ".github/workflows/changes.yml",
    ".github/scripts/ci-changes.mjs",
    ".mise.toml",
  ]) {
    const result = classify([path]);
    for (const key of [
      "web",
      "fingerprint",
      "download",
      "ytdlp",
      "ga",
      "client",
      "cli",
      "python",
      "player_macos",
      "swift_api",
    ])
      assert.equal(result[key], true, `${path}: ${key}`);
  }
  assert.equal(classify(["README.md"], { mainPush: true }).force_all, true);
  assert.ok(Object.values(classify([], { full: true })).every(Boolean));
  assert.deepEqual(enabled(["README.md", "ios/app.swift"]), []);
});

test("site builds only for site, docs and changelog edits", () => {
  for (const path of ["site/src/pages/index.astro", "docs/getting-started.md", "CHANGELOG.md"]) {
    assert.deepEqual(enabled([path]), ["site"], path);
  }
  assert.equal(classify(["my-collection-search/src/app/page.tsx"]).site, false);
});

test("the site's palette export and the app's palettes and fonts check each other", () => {
  for (const path of [
    "my-collection-search/src/app/palettes/mono.ts",
    "my-collection-search/src/app/fonts/Inter-400.woff2",
    "my-collection-search/src/app/fontChoices.ts",
    "my-collection-search/src/app/siteTokens.ts",
  ]) {
    assert.equal(classify([path]).site, true, path);
  }
  for (const path of ["site/src/data/palettes.json", "site/public/fonts/Inter-400.woff2"]) {
    const result = classify([path]);
    assert.ok(result.web && result.site, path);
  }
  assert.equal(classify(["site/src/data/roadmap.yml"]).web, false);
});

test("app modules the profile evaluation imports rerun its tests", () => {
  for (const path of [
    "my-collection-search/src/lib/ranking/orderingMetrics.ts",
    "my-collection-search/src/lib/mixCompat.ts",
    "my-collection-search/src/lib/playlistOrder.ts",
    "my-collection-search/src/lib/ranking/features.ts",
    "my-collection-search/src/lib/recommendation-pre-scorer.ts",
    "my-collection-search/src/lib/trackFilterSpec.ts",
    "my-collection-search/src/lib/genres/albumTaxonomySql.ts",
    "my-collection-search/src/lib/explore/scoring.ts",
    "my-collection-search/src/lib/explore/reasons.ts",
    "scripts/eval/explore-blind-review/review.mjs",
  ])
    assert.equal(classify([path]).cli, true, path);
  assert.equal(classify(["my-collection-search/src/lib/ranking/ranker.ts"]).cli, false);
});

test("workspace manifests affect installation and npm toolchain checks retain coverage", () => {
  assert.equal(classify(["packages/groovenet-cli/package.json"]).webapp, true);
  assert.equal(classify(["package-lock.json"]).client, true);
  assert.equal(classify(["scripts/check-npm-toolchain.mjs"]).client, true);
  assert.equal(classify(["scripts/deploy-pick.mjs"]).client, true);
  assert.equal(classify(["scripts/pr-screenshots.mjs"]).client, true);
});

test("git comparison handles diverged PR bases, multi-commit pushes, renames and deletes", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-changes-"));
  const git = (args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const commit = (message) => {
    git(["add", "-A"]);
    git(["commit", "-qm", message]);
    return git(["rev-parse", "HEAD"]).trim();
  };
  try {
    git(["init", "-q"]);
    git(["config", "user.name", "CI Test"]);
    git(["config", "user.email", "ci@example.invalid"]);
    writeFileSync(join(dir, "old.txt"), "original\n");
    const base = commit("base");
    git(["checkout", "-qb", "feature"]);
    git(["mv", "old.txt", "new.txt"]);
    commit("rename");
    writeFileSync(join(dir, "ui.txt"), "design\n");
    const head = commit("design");
    git(["checkout", "--detach", base]);
    writeFileSync(join(dir, "base-only.txt"), "other change\n");
    const target = commit("base advanced");
    const expected = ["new.txt", "old.txt", "ui.txt"];
    assert.deepEqual(
      changedFiles(
        { pull_request: { base: { sha: target }, head: { sha: head } } },
        "pull_request",
        git,
      ).sort(),
      expected,
    );
    assert.deepEqual(changedFiles({ before: base, after: head }, "push", git).sort(), expected);
    assert.equal(changedFiles({ before: "0".repeat(40), after: head }, "push", git), null);
    assert.throws(() => changedFiles({ before: "missing-ref", after: head }, "push", git));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("GitHub event input produces boolean outputs for Actions and falls back conservatively", () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-output-"));
  const env = {
    GITHUB_EVENT_PATH: join(dir, "event.json"),
    GITHUB_OUTPUT: join(dir, "outputs"),
    GITHUB_EVENT_NAME: "push",
    GITHUB_REF: "refs/heads/main",
  };
  try {
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ before: "base", after: "head" }));
    writeOutputs(env, () => "my-collection-search/src/components/Album.tsx\0");
    const output = readFileSync(env.GITHUB_OUTPUT, "utf8");
    assert.match(output, /^web=true$/m);
    assert.match(output, /^fingerprint=false$/m);
    assert.match(output, /^force_all=true$/m);
    writeFileSync(env.GITHUB_OUTPUT, "");
    env.GITHUB_EVENT_NAME = "workflow_dispatch";
    writeOutputs(env);
    assert.ok(
      readFileSync(env.GITHUB_OUTPUT, "utf8")
        .trim()
        .split("\n")
        .every((line) => line.endsWith("=true")),
    );
    writeFileSync(env.GITHUB_EVENT_PATH, "invalid JSON");
    assert.throws(() => writeOutputs(env));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a root justfile change still runs every test job and image build", () => {
  const result = classify(["justfile"]);
  for (const [key, value] of Object.entries(result)) assert.equal(value, true, key);
});

test("recipes under just/ need only lint and the parse check", () => {
  assert.deepEqual(enabled(["just/integration-tests.just"]), ["lint"]);
  // Only .just files directly under just/ count; anything else is not a recipe file.
  assert.deepEqual(enabled(["just/notes/README.txt"]), []);
});

test("top-level app markdown skips the server-code jobs but still formats and lints", () => {
  for (const file of ["my-collection-search/README.md", "my-collection-search/CLAUDE.md"]) {
    assert.deepEqual(enabled([file]), ["ci_image", "lint", "web", "webapp"], file);
  }
  // Other top-level app files (config, Dockerfile) remain server code.
  assert.equal(classify(["my-collection-search/Dockerfile"]).migrate, true);
  assert.equal(classify(["my-collection-search/package.json"]).redis, true);
});

test("the colour swap script and its tests run the web job (#1477)", () => {
  for (const file of [
    "scripts/colour-swap.sh",
    "scripts/colour-swap.test.mjs",
    "scripts/grafana/inbound-hotspots.json",
  ]) {
    assert.deepEqual(enabled([file]), ["ci_image", "web"], file);
  }
});
