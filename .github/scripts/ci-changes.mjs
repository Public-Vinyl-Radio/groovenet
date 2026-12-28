import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const testKeys = [
  "lint",
  "web",
  "contracts",
  "client",
  "player",
  "player_macos",
  "swift_api",
  "cli",
  "python",
  "download",
  "ytdlp",
  "ga",
  "fingerprint",
  "migrate",
  "redis",
  "site",
];
const buildKeys = [
  "webapp",
  "essentia",
  "ga_service",
  "download_worker",
  "provider_ytdlp",
  "fingerprint_service",
  "force_all",
];

export function classify(files, { full = false, mainPush = false } = {}) {
  const result = Object.fromEntries([...testKeys, ...buildKeys].map((key) => [key, full]));
  const enable = (...keys) =>
    keys.forEach((key) => {
      result[key] = true;
    });
  for (const file of files) {
    // just/*.just hold recipes CI never runs, pulled in by `import` (#1046). They
    // need only lint and the `just --summary` parse check in the lint job; the
    // root justfile (shell settings, variables, bootstrap, brick) runs everything.
    if (/^just\/[^/]+\.just$/.test(file)) enable("lint");
    if (
      /^(\.github\/(workflows\/(test|changes|ci-image)\.yml|actions\/|docker\/|scripts\/)|\.mise\.toml$|mise\.lock$|justfile$)/.test(
        file,
      )
    ) {
      enable(...testKeys);
    }
    if (
      /^(package(-lock)?\.json|packages\/[^/]+\/package\.json|mcp-server\/package\.json)$/.test(
        file,
      )
    ) {
      enable(
        "lint",
        "web",
        "contracts",
        "client",
        "player",
        "cli",
        "python",
        "migrate",
        "redis",
        "webapp",
      );
    }
    if (file === "eslint.config.node.mjs") enable("lint");
    // Mirror these content paths in site/scripts/netlify-ignore.sh; its tests check both.
    if (/^(site\/|docs\/|CHANGELOG\.md$)/.test(file)) enable("site");
    // The site's Appearance demo reads a committed export of the app's palettes
    // and fonts (#914): a change to either side runs the web test that keeps
    // them in sync, and rebuilds the site.
    if (
      /^my-collection-search\/src\/app\/(palettes\/|fonts\/|fontChoices\.ts$|siteTokens\.ts$)/.test(
        file,
      )
    ) {
      enable("site");
    }
    if (/^site\/(src\/data\/palettes\.json|public\/fonts\/)/.test(file)) enable("web");
    if (file.startsWith("my-collection-search/")) enable("web", "lint", "webapp");
    // API generation and integration jobs consume server code, not UI components.
    if (
      /^my-collection-search\/(src\/(server\/|app\/api\/|api-contract\/|types\/|test\/)|scripts\/|migrations\/|config\/|(?![^/]+\.md$)[^/]+$)/.test(
        file,
      )
    ) {
      enable("python", "migrate", "redis");
    }
    if (file.startsWith("packages/groovenet-contracts/")) {
      enable(
        "contracts",
        "client",
        "player",
        "cli",
        "web",
        "python",
        "migrate",
        "redis",
        "lint",
        "webapp",
      );
    }
    if (file.startsWith("packages/groovenet-client/"))
      enable("client", "player", "cli", "web", "migrate", "lint", "webapp");
    if (file.startsWith("packages/groovenet-player/")) enable("player", "cli", "migrate", "lint");
    // macos-player-coverage (#1649) builds and tests the Swift helper and drives it
    // from the smoke script through the daemon's build. index.ts is listed because
    // it re-exports nowPlayingHelper/nowPlayingTarget, which the smoke imports from
    // build/index.js. The rest of the daemon is covered by the Linux player job.
    if (
      /^packages\/groovenet-player\/(macos\/|scripts\/now-playing|src\/(nowPlaying[^/]*\.ts|index\.ts)$)/.test(
        file,
      )
    )
      enable("player_macos");
    // swift-api-coverage tests only the Swift package; the iOS app has no job here.
    if (file.startsWith("packages/groovenet-swift/")) enable("swift_api");
    // The play rule's shared fixture is replayed by the Swift port's tests too (#1434).
    if (file === "packages/groovenet-contracts/fixtures/play-threshold.json") enable("swift_api");
    if (
      /^(packages\/groovenet-cli\/|mcp-server\/|evaluations\/|scripts\/eval\/explore-blind-review\/)/.test(
        file,
      )
    )
      enable("cli", "lint");
    // The #1196, #1338 and #1438 evaluations measure with these app modules, so their tests (in the CLI job) rerun.
    if (
      /^my-collection-search\/src\/lib\/(ranking\/orderingMetrics|ranking\/features|mixCompat|playlistOrder|recommendation-pre-scorer|trackFilterSpec|genres\/albumTaxonomySql|explore\/scoring|explore\/reasons)\.ts$/.test(
        file,
      )
    )
      enable("cli");
    if (
      file.startsWith("scripts/") &&
      /npm.*toolchain|check-npm-toolchain|deploy-pick|pr-screenshots/.test(file)
    )
      enable("client", "lint");
    if (file.startsWith("packages/groovenet-python/"))
      enable(
        "python",
        "download",
        "ytdlp",
        "fingerprint",
        "download_worker",
        "provider_ytdlp",
        "fingerprint_service",
      );
    if (file.startsWith("download-worker/")) enable("download", "download_worker");
    if (file.startsWith("providers/yt-dlp/")) enable("ytdlp", "provider_ytdlp");
    if (file.startsWith("fingerprint-service/")) enable("fingerprint", "fingerprint_service");
    if (file.startsWith("ga-service/")) enable("ga", "ga_service");
    if (file.startsWith("essentia-api/")) enable("essentia");
    if (
      [
        ".github/workflows/docker-publish.yml",
        ".github/workflows/changes.yml",
        "justfile",
        ".dockerignore",
      ].includes(file) ||
      file.startsWith(".github/scripts/")
    ) {
      enable(...buildKeys);
    }
    if (file.startsWith("docker-compose") || file === ".env.example")
      enable("web", "migrate", "redis");
    // The blue/green swap (#1477) is tested beside deploy-prod.sh, in the web job.
    if (/^scripts\/colour-swap(\.sh|\.test\.mjs)$/.test(file)) enable("web");
    // The inbound hotspot dashboard (#1523) is checked in the same job.
    if (file.startsWith("scripts/grafana/")) enable("web");
  }
  // Releases and deploy-rc require a complete set of sha-<commit> images.
  if (mainPush) result.force_all = true;
  result.ci_image = result.web || result.fingerprint;
  return result;
}

export function changedFiles(
  event,
  eventName,
  git = (args) => execFileSync("git", args, { encoding: "utf8" }),
) {
  let base;
  let head;
  if (eventName === "pull_request") {
    head = event.pull_request.head.sha;
    // Compare the PR branch against its fork point, excluding base-only changes.
    base = git(["merge-base", event.pull_request.base.sha, head]).trim();
  } else if (eventName === "push" && event.before && !/^0+$/.test(event.before)) {
    base = event.before;
    head = event.after;
  } else {
    return null; // First push / unknown event: run everything conservatively.
  }
  // Include deletions and both names of renames; never truncate a large diff.
  return git(["diff", "--name-only", "--no-renames", "-z", base, head]).split("\0").filter(Boolean);
}

export function writeOutputs(env = process.env, git) {
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
  // Git errors deliberately fail the detection job rather than silently skip tests.
  const files = changedFiles(event, env.GITHUB_EVENT_NAME, git);
  const result = classify(files ?? [], {
    full: files === null,
    mainPush: env.GITHUB_EVENT_NAME === "push" && env.GITHUB_REF === "refs/heads/main",
  });
  const output =
    Object.entries(result)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n") + "\n";
  appendFileSync(env.GITHUB_OUTPUT, output);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(writeOutputs());
}
