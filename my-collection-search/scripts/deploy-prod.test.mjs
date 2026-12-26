import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function deployment({
  players = false,
  template = false,
  base = true,
  failBuild = false,
  profilesLine,
  shellProfiles,
  hostEnv,
  missingImage = false,
  shellEnv = {},
  collation = "",
  worker = "",
  built = "",
  hash = "",
  handoffStatus = 0,
  overlayFiles = [],
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "groovenet-prod-"));
  try {
    const scripts = join(root, "my-collection-search/scripts");
    const bin = join(root, "bin");
    mkdirSync(scripts, { recursive: true });
    mkdirSync(bin);
    mkdirSync(join(root, "my-collection-search/migrations"));
    writeFileSync(join(root, "my-collection-search/migrations/123_players.js"), "");
    copyFileSync(new URL("./deploy-prod.sh", import.meta.url), join(scripts, "deploy-prod.sh"));
    mkdirSync(join(root, "scripts"));
    copyFileSync(
      new URL("../../scripts/colour-swap.sh", import.meta.url),
      join(root, "scripts/colour-swap.sh"),
    );
    const extra = profilesLine === undefined ? "" : `${profilesLine}\n`;
    if (base) writeFileSync(join(root, ".env"), `POSTGRES_PASSWORD=collection-secret\n${extra}`);
    mkdirSync(join(root, "scripts/lib"), { recursive: true });
    copyFileSync(
      new URL("../../scripts/lib/compose-overlays.sh", import.meta.url),
      join(root, "scripts/lib/compose-overlays.sh"),
    );
    mkdirSync(join(root, "overlays"));
    for (const name of overlayFiles) writeFileSync(join(root, "overlays", name), "services: {}\n");
    // hostEnv may be a function of the temp root, for absolute overlay paths.
    const hostEnvText = typeof hostEnv === "function" ? hostEnv(root) : hostEnv;
    if (hostEnvText !== undefined) writeFileSync(join(root, ".env.host"), hostEnvText);
    if (players)
      writeFileSync(join(root, ".env.players"), "PLAYER_API_KEY=player-secret\n", { mode: 0o600 });
    if (template) writeFileSync(join(root, ".env.tpl"), `POSTGRES_PASSWORD=op://example\n${extra}`);
    writeFileSync(join(bin, "git"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    // A fake op only removes its wrapper arguments, then runs fake Docker.
    writeFileSync(join(bin, "op"), '#!/bin/sh\nshift 4\nexec "$@"\n', { mode: 0o755 });
    writeFileSync(
      join(bin, "docker"),
      `#!/bin/sh
printf '%s [profiles=%s]\\n' "$*" "$COMPOSE_PROFILES" >> "$DEPLOY_TEST_LOG"
case "$*" in
  *"image inspect --format"*) echo "$DEPLOY_TEST_BUILT" ;;
  *"inspect --format {{.State.Running}} {{.Image}}"*) echo "$DEPLOY_TEST_WORKER" ;;
  *"inspect --format {{.State.Running}}"*) echo "$DEPLOY_TEST_WORKER" | cut -d' ' -f1 ;;
  *"config --hash"*) echo "player-worker $DEPLOY_TEST_HASH" ;;
  *" config --services"*) printf '%s\\n' $DEPLOY_TEST_SERVICES ;;
  *"player_worker_handoff"*) exit "$DEPLOY_TEST_HANDOFF_STATUS" ;;
  *"image inspect"*) exit "$DEPLOY_TEST_IMAGE_STATUS" ;;
  *"build player-clock player-worker"*) exit "$DEPLOY_TEST_BUILD_STATUS" ;;
  *"SELECT EXISTS"*) echo t ;;
  *"datcollversion"*) printf '%s\\n' "$DEPLOY_TEST_COLLATION" ;;
esac
`,
      { mode: 0o755 },
    );
    const log = join(root, "calls");
    const result = spawnSync("bash", [join(scripts, "deploy-prod.sh"), "sha-1234567"], {
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        MIN_FREE_GB: "0",
        COLOUR_SWAP_SLEEP: "true",
        DEPLOY_TEST_LOG: log,
        DEPLOY_TEST_BUILD_STATUS: failBuild ? "1" : "0",
        DEPLOY_TEST_COLLATION: collation,
        DEPLOY_TEST_WORKER: worker,
        DEPLOY_TEST_BUILT: built,
        DEPLOY_TEST_HASH: hash,
        DEPLOY_TEST_HANDOFF_STATUS: String(handoffStatus),
        DEPLOY_TEST_SERVICES: "db app-blue app-green proxy player-worker player-engine-a",
        DEPLOY_TEST_IMAGE_STATUS: missingImage ? "1" : "0",
        ...shellEnv,
        ...(shellProfiles === undefined ? {} : { COMPOSE_PROFILES: shellProfiles }),
      },
      encoding: "utf8",
    });
    const liveColour = existsSync(join(root, ".live-colour"))
      ? readFileSync(join(root, ".live-colour"), "utf8")
      : null;
    const dockerCalls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
    // Assertions about env files and profiles are about compose calls; plain
    // docker calls (the #1481 set-worker cleanup) carry neither.
    const calls = dockerCalls.filter((call) => call.startsWith("compose "));
    return { ...result, calls, dockerCalls, root, liveColour, overlayDir: join(root, "overlays") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

for (const template of [false, true]) {
  test(`retains ordinary deployment without players (template=${template})`, () => {
    const run = deployment({ template, base: !template });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.calls.some((call) => call.includes("up -d --remove-orphans")));
    for (const call of run.calls) {
      assert.ok(!call.includes(".env.players") && !call.includes("docker-compose.players.yml"));
      assert.ok(call.endsWith("[profiles=all]"), call);
      assert.ok(!call.includes("build player-clock player-worker"));
    }
  });
  test(`includes players throughout deployment (template=${template})`, () => {
    const run = deployment({ players: true, template, base: !template });
    assert.equal(run.status, 0, run.stderr);
    for (const call of run.calls) {
      assert.ok(call.includes(`--env-file ${run.root}/.env.players`));
      assert.ok(!call.includes("--profile"));
      assert.ok(call.endsWith("[profiles=all,players]"), call);
      assert.ok(call.includes("-p dj-playlist"));
      assert.ok(call.includes("-f docker-compose.players.yml"));
      assert.ok(!call.includes("player-secret") && !call.includes("collection-secret"));
    }
    const build = run.calls.findIndex((call) => call.includes("build player-clock player-worker"));
    const up = run.calls.findIndex((call) => call.includes("up -d db redis"));
    assert.ok(build >= 0 && build < up);
    assert.ok(run.calls.at(-1).includes("up -d --remove-orphans [profiles="));
    assert.ok(!run.calls.find((call) => call.includes(" pull ")).includes("player-worker"));
  });
}

const profileCases = [
  ["a .env line", { profilesLine: "COMPOSE_PROFILES=all,lossless" }, "all,lossless,players"],
  [
    "a quoted, exported line (last one wins)",
    { profilesLine: 'COMPOSE_PROFILES=old\nexport COMPOSE_PROFILES="all,lossless"' },
    "all,lossless,players",
  ],
  [
    "a shell override",
    { shellProfiles: "analysis", profilesLine: "COMPOSE_PROFILES=all" },
    "analysis,players",
  ],
  ["an empty shell override", { shellProfiles: "" }, "players"],
  ["players already listed", { profilesLine: "COMPOSE_PROFILES=players,all" }, "players,all"],
];
for (const template of [false, true])
  for (const [name, options, expected] of profileCases)
    test(`players join the profile list: ${name} (template=${template})`, () => {
      const run = deployment({ players: true, template, base: !template, ...options });
      assert.equal(run.status, 0, run.stderr);
      for (const call of run.calls) {
        assert.ok(!call.includes("--profile"), call);
        assert.ok(call.endsWith(`[profiles=${expected}]`), call);
      }
    });

// docker-compose.yml interpolates COMPOSE_PROFILES into download-worker, which
// enables the lossless wrapper URL from it; --profile flags leave it empty.
test("every compose call's environment carries the full list, including lossless", () => {
  for (const template of [false, true]) {
    const run = deployment({
      players: true,
      template,
      base: !template,
      profilesLine: "COMPOSE_PROFILES=all,lossless",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(run.calls.length > 0);
    for (const call of run.calls) assert.match(call, /\[profiles=all,lossless,players\]$/);
  }
});

test("players enabled with no profiles line defaults to all,players", () => {
  const run = deployment({ players: true });
  assert.ok(run.calls.every((call) => call.endsWith("[profiles=all,players]")));
});

test("without players, an env file line and a shell override are honoured unchanged", () => {
  const file = deployment({ profilesLine: "COMPOSE_PROFILES=all,lossless" });
  assert.ok(file.calls.every((call) => call.endsWith("[profiles=all,lossless]")));
  const shell = deployment({ shellProfiles: "analysis" });
  assert.ok(shell.calls.every((call) => call.endsWith("[profiles=analysis]")));
});

const hostCases = [
  [
    "host over .env",
    { hostEnv: "COMPOSE_PROFILES=all,lossless\n", profilesLine: "COMPOSE_PROFILES=analysis" },
    "all,lossless",
    ".env.host",
  ],
  [
    "shell over host",
    { hostEnv: "COMPOSE_PROFILES=all\n", shellProfiles: "analysis" },
    "analysis",
    "shell",
  ],
  ["empty shell over host", { hostEnv: "COMPOSE_PROFILES=all\n", shellProfiles: "" }, "", "shell"],
  [
    "host without a profiles line falls to .env",
    { hostEnv: "OTHER=1\n", profilesLine: "COMPOSE_PROFILES=analysis" },
    "analysis",
    ".env",
  ],
  ["no host file falls to the default", {}, "all", "default"],
  [
    "quoted host line with players",
    { hostEnv: "export COMPOSE_PROFILES='all,lossless'\n", players: true },
    "all,lossless,players",
    ".env.host",
  ],
];
for (const template of [false, true])
  for (const [name, options, expected, source] of hostCases)
    test(`.env.host profile precedence: ${name} (template=${template})`, () => {
      const run = deployment({ template, base: !template, ...options });
      assert.equal(run.status, 0, run.stderr);
      for (const call of run.calls) assert.ok(call.endsWith(`[profiles=${expected}]`), call);
      assert.match(
        run.stdout,
        new RegExp(
          `==> Compose profiles: ${expected || "<none>"} \\(from [^)]*${source.replace(".", "\\.")}[^)]*\\)`,
        ),
      );
    });

test(".env.host is passed to every compose call as an extra env file, after .env", () => {
  const run = deployment({ hostEnv: "COMPOSE_PROFILES=all\n", players: true });
  assert.equal(run.status, 0, run.stderr);
  for (const call of run.calls) {
    const base = call.indexOf(`--env-file ${run.root}/.env `);
    const host = call.indexOf(`--env-file ${run.root}/.env.host`);
    const players = call.indexOf(`--env-file ${run.root}/.env.players`);
    assert.ok(base >= 0 && base < host && host < players, call);
  }
});

test("without .env.host no extra env file is passed", () => {
  const run = deployment();
  assert.ok(run.calls.every((call) => !call.includes(".env.host")));
});

test(".env.host is read as data, never executed", () => {
  const run = deployment({ hostEnv: "COMPOSE_PROFILES=all\n$(touch pwned)\nFOO=`touch pwned`\n" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!run.stdout.includes("pwned"));
});

test("lossless with the wrapper image present deploys and checks the default image", () => {
  const run = deployment({ hostEnv: "COMPOSE_PROFILES=all,lossless\n" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.dockerCalls.some((call) => call.startsWith("image inspect wrapper-v2:1.0.0-local-amd64")),
  );
});

for (const [name, options, image] of [
  ["default", { hostEnv: "COMPOSE_PROFILES=all,lossless\n" }, "wrapper-v2:1.0.0-local-amd64"],
  [
    "from .env.host",
    { hostEnv: 'COMPOSE_PROFILES=lossless\nGAMDL_WRAPPER_IMAGE="w:host"\n' },
    "w:host",
  ],
  ["from .env", { profilesLine: "COMPOSE_PROFILES=lossless\nGAMDL_WRAPPER_IMAGE=w:env" }, "w:env"],
  [
    "from the shell",
    {
      hostEnv: "COMPOSE_PROFILES=lossless\nGAMDL_WRAPPER_IMAGE=w:host\n",
      shellEnv: { GAMDL_WRAPPER_IMAGE: "w:shell" },
    },
    "w:shell",
  ],
])
  test(`a missing wrapper image stops the deploy before pulling anything (${name})`, () => {
    const run = deployment({ ...options, missingImage: true });
    assert.equal(run.status, 1);
    assert.match(run.stdout, new RegExp(`wrapper image ${image} is not on this host`));
    assert.equal(run.dockerCalls.length, 1, run.dockerCalls.join("\n"));
    assert.ok(run.dockerCalls[0].startsWith(`image inspect ${image}`));
  });

test("a missing wrapper image does not matter without the lossless profile", () => {
  const run = deployment({ hostEnv: "COMPOSE_PROFILES=all\n", missingImage: true });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.dockerCalls.every((call) => !call.startsWith("image inspect")));
});

test("an image build failure stops deployment before touching running services", () => {
  const run = deployment({ players: true, failBuild: true });
  assert.equal(run.status, 1);
  assert.ok(!run.calls.some((call) => call.includes(" up ") || call.includes(" run ")));
});

test("retires the old always-on set worker container (#1481)", () => {
  const run = deployment();
  assert.equal(run.status, 0, run.stderr);
  assert.ok(
    run.dockerCalls.some((call) => call.startsWith("rm -f groovenet_fingerprint_set_worker")),
  );
});

test("player-only settings can augment a deployment without a base env file", () => {
  const run = deployment({ players: true, base: false });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.calls.every((call) => call.includes(".env.players")));
});

function remoteDeployment({
  optedIn = true,
  webOptedIn = false,
  validSecrets = true,
  validWebSecrets = true,
  setup = false,
  failCopy = false,
  sessionDays = "30",
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "groovenet-op-deploy-"));
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const scripts = join(root, "my-collection-search/scripts");
    mkdirSync(scripts, { recursive: true });
    copyFileSync(
      new URL("./render-player-env.mjs", import.meta.url),
      join(scripts, "render-player-env.mjs"),
    );
    copyFileSync(
      new URL("../../.env.players.tpl", import.meta.url),
      join(root, ".env.players.tpl"),
    );
    copyFileSync(
      new URL("./render-player-web-env.mjs", import.meta.url),
      join(scripts, "render-player-web-env.mjs"),
    );
    copyFileSync(
      new URL("../../.env.player-web.tpl", import.meta.url),
      join(root, ".env.player-web.tpl"),
    );
    const justfile = readFileSync(new URL("../../justfile", import.meta.url), "utf8");
    const recipe = (
      setup
        ? justfile.split("player-web-setup:\n")[1].split("\ndeploy-prod-local:")[0]
        : justfile.split("deploy-prod-remote:\n")[1].split("\n# Pulls images")[0]
    )
      .replace(/^  /gm, "")
      .replaceAll("{{prod_host}}", "fixture-host")
      .replaceAll("{{prod_stack_dir}}", "/fixture")
      .replaceAll("{{tag}}", "sha-1234567")
      .replaceAll("{{mise_exec}}", "");
    const script = join(root, "deploy.sh");
    writeFileSync(script, recipe);
    const log = join(root, "calls");
    writeFileSync(
      join(bin, "ssh"),
      `#!/bin/sh
printf 'ssh %s\\n' "$*" >> "$DEPLOY_TEST_LOG"
case "$*" in
  *"test -f /fixture/.env.player-web.op"*) exit "$DEPLOY_TEST_WEB_OPT_IN" ;;
  *"test -f "*) exit "$DEPLOY_TEST_OPT_IN" ;;
esac
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "op"),
      '#!/bin/sh\nprintf "op run\\n" >> "$DEPLOY_TEST_LOG"\nshift 4\nexec "$@"\n',
      { mode: 0o755 },
    );
    writeFileSync(
      join(bin, "scp"),
      '#!/bin/sh\nprintf "scp\\n" >> "$DEPLOY_TEST_LOG"\n[ "$DEPLOY_TEST_COPY_FAIL" = "0" ] || exit 1\ncase "$2" in *".env.player-web") cp "$1" "$DEPLOY_TEST_WEB_CAPTURE" ;; *) cp "$1" "$DEPLOY_TEST_CAPTURE" ;; esac\n',
      { mode: 0o755 },
    );
    const capture = join(root, "captured.env");
    const webCapture = join(root, "captured-web.env");
    const result = spawnSync("bash", [script], {
      cwd: root,
      encoding: "utf8",
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        DEPLOY_TEST_LOG: log,
        DEPLOY_TEST_OPT_IN: optedIn ? "0" : "1",
        DEPLOY_TEST_WEB_OPT_IN: webOptedIn ? "0" : "1",
        DEPLOY_TEST_CAPTURE: capture,
        DEPLOY_TEST_WEB_CAPTURE: webCapture,
        DEPLOY_TEST_COPY_FAIL: failCopy ? "1" : "0",
        PLAYER_API_KEY: validSecrets ? "test-api-key-".repeat(5) : "short",
        PLAYER_LIBRARY_FRIEND_ID: "1",
        PLAYER_ENGINE_A_PASSWORD: "engine-a",
        PLAYER_ENGINE_B_PASSWORD: "engine-b",
        PLAYER_ENGINE_C_PASSWORD: "engine-c",
        PLAYER_WEB_ORIGIN: validWebSecrets ? "https://fixture.example" : "http://invalid",
        PLAYER_WEB_PASSPHRASE: "web-passphrase-".repeat(4),
        PLAYER_WEB_SESSION_SECRET: "web-signing-secret-".repeat(4),
        PLAYER_WEB_SESSION_DAYS: sessionDays,
      },
    });
    return {
      ...result,
      calls: readFileSync(log, "utf8"),
      rendered: !setup && optedIn && validSecrets && !failCopy ? readFileSync(capture, "utf8") : "",
      webRendered:
        result.status === 0 && (setup || webOptedIn) && validWebSecrets && validSecrets && !failCopy
          ? readFileSync(webCapture, "utf8")
          : "",
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("remote deployment refreshes opted-in player secrets from op before deploying", () => {
  const run = remoteDeployment();
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.calls.includes("op run\nscp\nssh fixture-host chmod 600 /fixture/.env.players"));
  assert.ok(run.rendered.includes('PLAYER_API_KEY="test-api-key-'));
  assert.ok(run.rendered.includes('PLAYER_LIBRARY_FRIEND_ID="1"'));
  assert.ok(!run.calls.includes("test-api-key-"));
  assert.ok(run.calls.indexOf("scp") < run.calls.indexOf("git fetch"));
});

test("remote deployment leaves hosts without .env.players opted out", () => {
  const run = remoteDeployment({ optedIn: false });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!run.calls.includes("op run") && !run.calls.includes("scp"));
  assert.ok(run.calls.includes("git fetch"));
});

test("invalid op credentials stop remote deployment before copying or restarting anything", () => {
  const run = remoteDeployment({ validSecrets: false });
  assert.equal(run.status, 1);
  assert.ok(!run.calls.includes("scp") && !run.calls.includes("git fetch"));
  assert.match(run.stderr, /at least 32 characters/);
});

test("opted-in web settings refresh from op during normal deployment without leaking the worker key", () => {
  const run = remoteDeployment({ webOptedIn: true });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.webRendered.includes('PLAYER_WEB_ORIGIN="https://fixture.example"'));
  assert.ok(run.webRendered.includes('PLAYER_WEB_SESSION_DAYS="30"'));
  assert.ok(
    !run.webRendered.includes("PLAYER_API_KEY") && !run.webRendered.includes("test-api-key-"),
  );
  assert.ok(run.calls.includes("ssh fixture-host chmod 600 /fixture/.env.player-web"));
  assert.equal(run.calls.split("op run").length - 1, 2);
  for (const secret of ["web-passphrase-", "web-signing-secret-", "test-api-key-"])
    assert.ok(!run.calls.includes(secret) && !run.stdout.includes(secret));
});

test("invalid web settings preserve the remote file and stop deployment", () => {
  const run = remoteDeployment({ webOptedIn: true, validWebSecrets: false });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /exact HTTPS origin/);
  assert.ok(
    !run.calls.includes("chmod 600 /fixture/.env.player-web") && !run.calls.includes("git fetch"),
  );
});

test("invalid session days stop deployment before copying web settings", () => {
  const run = remoteDeployment({ webOptedIn: true, sessionDays: "3651" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /PLAYER_WEB_SESSION_DAYS/);
  assert.ok(
    !run.calls.includes("chmod 600 /fixture/.env.player-web") && !run.calls.includes("git fetch"),
  );
});

test("one-time web setup uploads settings privately without deploying or restarting audio services", () => {
  const run = remoteDeployment({ setup: true });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.webRendered.includes("PLAYER_WEB_PASSPHRASE="));
  assert.equal(
    run.calls,
    "op run\nscp\nssh fixture-host chmod 600 /fixture/.env.player-web && touch /fixture/.env.player-web.op\n",
  );
  assert.match(run.stdout, /normal deployment/);
});

for (const changes of [{ validWebSecrets: false }, { failCopy: true }])
  test("failed web setup does not proceed to deployment or restart", () => {
    const run = remoteDeployment({ setup: true, ...changes });
    assert.equal(run.status, 1);
    assert.ok(!run.calls.includes("chmod 600") && !run.calls.includes("git fetch"));
  });

test("deploy preserves manual web settings without the explicit op marker", () => {
  const run = remoteDeployment();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.calls.split("op run").length - 1, 1);
  assert.ok(run.calls.includes("test -f /fixture/.env.player-web.op"));
  assert.ok(!run.calls.includes("chmod 600 /fixture/.env.player-web"));
  assert.equal(run.webRendered, "");
});

test("adds the local backup mount only when .env.host sets LOCAL_BACKUP_PATH", () => {
  const withDisk = deployment({ hostEnv: "LOCAL_BACKUP_PATH=/mnt/example\n" });
  assert.equal(withDisk.status, 0, withDisk.stderr);
  for (const call of withDisk.calls.filter((c) => c.includes("-f docker-compose.yml"))) {
    assert.ok(call.includes("-f docker-compose.local-backup.yml"), call);
  }

  for (const hostEnv of [undefined, "COMPOSE_PROFILES=all\n", "LOCAL_BACKUP_PATH=\n"]) {
    const without = deployment({ hostEnv });
    assert.equal(without.status, 0, without.stderr);
    assert.ok(!without.calls.some((call) => call.includes("docker-compose.local-backup.yml")));
  }
});

// The core files, then overlays (#1680): every compose call carries the same -f list.
function composeFileLists(result) {
  return result.calls.filter((c) => c.includes("-f docker-compose.yml"));
}

test("without overlays no extra compose file is passed (#1680)", () => {
  const result = deployment();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(
    !composeFileLists(result).some(
      (c) => c.includes("overlays/") || c.includes("provider-disabled"),
    ),
  );
  assert.match(result.stdout, /Compose overlays: <none>/);
  assert.match(result.stdout, /Providers disabled: <none>/);
});

test("one overlay is layered after the core files on every compose call (#1680)", () => {
  const result = deployment({
    overlayFiles: ["one.yml"],
    hostEnv: (root) => `COMPOSE_OVERLAYS=${root}/overlays/one.yml\n`,
  });
  assert.equal(result.status, 0, result.stderr);
  const lists = composeFileLists(result);
  assert.ok(lists.length > 5);
  for (const call of lists) {
    assert.match(call, /-f docker-compose\.prod\.yml -f \S+\/overlays\/one\.yml /, call);
  }
  assert.match(result.stdout, /Compose overlays: .*one\.yml/);
});

test("several overlays keep their order, after players and the backup disk (#1680)", () => {
  const result = deployment({
    players: true,
    overlayFiles: ["a.yml", "b.yml"],
    hostEnv: (root) =>
      `LOCAL_BACKUP_PATH=/mnt/x\nCOMPOSE_OVERLAYS= ${root}/overlays/b.yml , overlays/a.yml\n`,
  });
  assert.equal(result.status, 0, result.stderr);
  for (const call of composeFileLists(result)) {
    assert.match(
      call,
      /docker-compose\.players\.yml -f docker-compose\.local-backup\.yml -f \S+\/overlays\/b\.yml -f \S+\/overlays\/a\.yml /,
      call,
    );
  }
});

test("a shell COMPOSE_OVERLAYS wins over .env.host, and an empty one clears it (#1680)", () => {
  const withShell = deployment({
    overlayFiles: ["s.yml", "h.yml"],
    hostEnv: (root) => `COMPOSE_OVERLAYS=${root}/overlays/h.yml\n`,
    shellEnv: { COMPOSE_OVERLAYS: "overlays/s.yml" },
  });
  assert.equal(withShell.status, 0, withShell.stderr);
  assert.ok(
    composeFileLists(withShell).every((c) => c.includes("/overlays/s.yml") && !c.includes("h.yml")),
  );
  const cleared = deployment({
    overlayFiles: ["h.yml"],
    hostEnv: (root) => `COMPOSE_OVERLAYS=${root}/overlays/h.yml\n`,
    shellEnv: { COMPOSE_OVERLAYS: "" },
  });
  assert.equal(cleared.status, 0, cleared.stderr);
  assert.ok(!cleared.calls.some((c) => c.includes("overlays/")));
});

test("a missing overlay fails before anything runs, naming the file (#1680)", () => {
  const result = deployment({
    overlayFiles: ["here.yml"],
    hostEnv: (root) => `COMPOSE_OVERLAYS=${root}/overlays/here.yml,${root}/overlays/gone.yml\n`,
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /gone\.yml/);
  assert.match(result.stderr, /never skipped/);
  assert.deepEqual(result.dockerCalls, []);
});

test("DOWNLOAD_PROVIDERS_DISABLED adds the scale-to-zero file and is read from .env.host (#1680)", () => {
  const result = deployment({
    hostEnv: "DOWNLOAD_PROVIDERS_DISABLED=apple-music, ytdlp\n",
  });
  assert.equal(result.status, 0, result.stderr);
  for (const call of composeFileLists(result)) {
    assert.match(
      call,
      /-f \S+\/compose\/provider-disabled\/apple-music\.yml -f \S+\/compose\/provider-disabled\/ytdlp\.yml /,
      call,
    );
  }
  assert.match(result.stdout, /Providers disabled: apple-music, ytdlp/);
});

test("an unknown provider id in DOWNLOAD_PROVIDERS_DISABLED fails the deploy (#1680)", () => {
  const result = deployment({ hostEnv: "DOWNLOAD_PROVIDERS_DISABLED=spotify\n" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unknown provider 'spotify'/);
});

test("the disable file for each known provider exists and scales its service to zero (#1680)", () => {
  for (const id of ["apple-music", "ytdlp", "watch-folder"]) {
    const text = readFileSync(
      new URL(`../../compose/provider-disabled/${id}.yml`, import.meta.url),
      "utf8",
    );
    assert.match(text, new RegExp(`provider-${id}:\\n\\s+deploy:\\n\\s+replicas: 0`));
  }
});

test("the app is swapped blue/green behind the proxy, after migrations (#1477)", () => {
  const run = deployment();
  assert.equal(run.status, 0, run.stderr);
  for (const call of run.calls.filter((c) => c.includes("-f docker-compose.yml"))) {
    assert.ok(
      call.includes(
        "-f docker-compose.yml -f docker-compose.bluegreen.yml -f docker-compose.images.yml -f docker-compose.prod.yml",
      ),
      call,
    );
  }
  const pull = run.calls.find((call) => call.includes(" pull "));
  assert.match(pull, / pull app-blue app-green proxy migrate /);
  const migrate = run.calls.findIndex((call) => call.includes("run --rm --use-aliases migrate"));
  const start = run.calls.findIndex((call) => call.includes("up -d proxy app-blue"));
  const probe = run.calls.findIndex((call) => call.includes("exec -T app-blue node -e"));
  assert.ok(migrate >= 0 && migrate < start && start < probe, run.calls.join("\n"));
  assert.ok(run.calls.at(-1).includes("up -d --remove-orphans"));
  assert.equal(run.liveColour, "blue\n");
});

test("a collation mismatch is warned about with the fix, and the deploy goes on (#1480)", () => {
  const run = deployment({ base: true, collation: "2.36 -> 2.41" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /collation version \(2\.36 -> 2\.41\)/);
  assert.match(run.stdout, /just db-refresh-collation/);
  assert.match(run.stdout, /Deployment complete/);
});

test("matching collation versions add no warning (#1480)", () => {
  const run = deployment({ base: true });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /collation/);
});

const handoffCalls = (run) => run.calls.filter((call) => call.includes("player_worker_handoff"));

test("an unchanged player worker is left running and handed nothing (#1513)", () => {
  const run = deployment({
    players: true,
    worker: "true sha256:img cfg1",
    built: "sha256:img",
    hash: "cfg1",
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Player worker unchanged/);
  assert.equal(handoffCalls(run).length, 0);
  // Every other service is named, so compose cannot recreate the worker.
  assert.match(
    run.calls.at(-1),
    /up -d --remove-orphans --scale app-blue=0|up -d --remove-orphans/,
  );
  assert.ok(!run.calls.at(-1).includes("player-worker"), run.calls.at(-1));
  assert.ok(run.calls.at(-1).includes("player-engine-a"), run.calls.at(-1));
});

for (const [name, options] of [
  ["its image changed", { worker: "true sha256:old cfg1", built: "sha256:new", hash: "cfg1" }],
  ["its config changed", { worker: "true sha256:img cfg0", built: "sha256:img", hash: "cfg1" }],
]) {
  test(`a player worker whose ${name} is recreated after a handoff request (#1513)`, () => {
    const run = deployment({ players: true, ...options });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Player worker changed; asking it to hand its engines over/);
    const [request] = handoffCalls(run);
    assert.match(request, /exec -T db psql .*'requested'/);
    const swap = run.calls.findIndex((call) => call.includes("up -d proxy app-blue"));
    assert.ok(run.calls.indexOf(request) < swap, "requested before the stack is recreated");
    assert.ok(run.calls.indexOf(request) > run.calls.findIndex((c) => c.includes("run --rm")));
    assert.equal(run.calls.at(-1).includes("--skip"), false);
    assert.ok(!run.calls.at(-1).includes("player-engine-a"), run.calls.at(-1));
  });
}

test("a stopped or missing player worker is simply started: no handoff to request (#1513)", () => {
  const run = deployment({ players: true, worker: "", built: "sha256:img", hash: "cfg1" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(handoffCalls(run).length, 0);
  assert.doesNotMatch(run.stdout, /Player worker (un)?changed/);
});

test("a failed handoff request warns and the deploy goes on (#1513)", () => {
  const run = deployment({
    players: true,
    worker: "true sha256:old cfg1",
    built: "sha256:new",
    hash: "cfg1",
    handoffStatus: 1,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /WARNING: could not request a player handoff/);
  assert.match(run.stdout, /Deployment complete/);
});

test("without server players the player worker is never looked at (#1513)", () => {
  const run = deployment({ worker: "true sha256:img cfg1", built: "sha256:img", hash: "cfg1" });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /Player worker/);
  assert.equal(run.dockerCalls.filter((call) => call.startsWith("inspect")).length, 0);
});
