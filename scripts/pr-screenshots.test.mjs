import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import {
  CONTENT_TYPES,
  UsageError,
  keyFor,
  loadConfig,
  main,
  opRead,
  missingMessage,
  parseArgs,
  publicUrl,
  scrub,
} from "./pr-screenshots.mjs";

const SECRET = "test-secret-key-0123456789";
const KEY_ID = "TESTKEYID0123";

let server;
let endpoint;
let dir;
let objects; // key -> { body, contentType }
let requests; // "METHOD key"
let failHead;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), "pr-shots-"));
  server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      // Path style: /<bucket>/<key>
      const key = decodeURIComponent(req.url.split("?")[0]).replace(/^\/[^/]+\//, "");
      requests.push(`${req.method} ${key}`);
      if (req.method === "HEAD") {
        if (failHead) {
          res.writeHead(500);
        } else if (objects.has(key)) {
          res.writeHead(200);
        } else {
          res.writeHead(404);
        }
        res.end();
      } else if (req.method === "PUT") {
        objects.set(key, {
          body: Buffer.concat(chunks).toString("latin1"),
          contentType: req.headers["content-type"],
        });
        res.writeHead(200, { ETag: '"x"' });
        res.end();
      } else {
        res.writeHead(405);
        res.end();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => {
  objects = new Map();
  requests = [];
  failHead = false;
});

const baseEnv = () => ({
  PR_ASSETS_ACCOUNT_ID: "acct",
  PR_ASSETS_ACCESS_KEY_ID: KEY_ID,
  PR_ASSETS_SECRET_ACCESS_KEY: SECRET,
  PR_ASSETS_BUCKET: "bucket",
  PR_ASSETS_PUBLIC_URL: "https://assets.example.com/",
  PR_ASSETS_ENDPOINT: endpoint,
});

function file(name, content = "data") {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

async function run(argv, env = baseEnv(), extra = {}) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    env,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    read: async () => "",
    ...extra,
  });
  return { code, out, err };
}

test("uploads to pr/<pr>/<basename> and prints one Markdown line per file", async () => {
  const a = file("a.png", "AAA");
  const b = file("b.jpeg", "BBB");
  const { code, out, err } = await run(["1604", a, b]);
  assert.equal(code, 0);
  assert.deepEqual(err, []);
  assert.deepEqual(out, [
    "![a.png](https://assets.example.com/pr/1604/a.png)",
    "![b.jpeg](https://assets.example.com/pr/1604/b.jpeg)",
  ]);
  assert.equal(objects.get("pr/1604/a.png").body, "AAA");
});

test("--dir adds a prefix, in both spellings", async () => {
  const a = file("c.png");
  const first = await run(["7", a, "--dir", "headers"]);
  assert.deepEqual(first.out, ["![c.png](https://assets.example.com/pr/7/headers/c.png)"]);
  const second = await run(["7", a, "--dir=a/b", "--force"]);
  assert.deepEqual(second.out, ["![c.png](https://assets.example.com/pr/7/a/b/c.png)"]);
  assert.ok(objects.has("pr/7/headers/c.png") && objects.has("pr/7/a/b/c.png"));
});

test("sets Content-Type from the extension", async () => {
  const names = Object.keys(CONTENT_TYPES).map((ext) => `t${ext}`);
  const paths = names.map((n) => file(n));
  assert.equal((await run(["9", ...paths])).code, 0);
  for (const [ext, type] of Object.entries(CONTENT_TYPES)) {
    assert.equal(objects.get(`pr/9/t${ext}`).contentType, type);
  }
  assert.equal(CONTENT_TYPES[".jpg"], "image/jpeg");
});

test("an upper-case extension still maps", async () => {
  assert.equal((await run(["9", file("UP.PNG")])).code, 0);
  assert.equal(objects.get("pr/9/UP.PNG").contentType, "image/png");
});

test("refuses to overwrite without --force, and uploads nothing", async () => {
  const a = file("o1.png", "old");
  const b = file("o2.png", "new");
  assert.equal((await run(["5", a])).code, 0);
  requests = [];
  const { code, out, err } = await run(["5", a, b]);
  assert.equal(code, 1);
  assert.deepEqual(out, []);
  assert.match(err.join("\n"), /Refusing to overwrite existing pr\/5\/o1\.png/);
  assert.ok(!requests.some((r) => r.startsWith("PUT")));
  assert.ok(!objects.has("pr/5/o2.png"));
});

test("--force replaces an existing key without a HEAD", async () => {
  const a = file("f.png", "v1");
  await run(["5", a]);
  writeFileSync(a, "v2");
  requests = [];
  const { code } = await run(["5", a, "--force"]);
  assert.equal(code, 0);
  assert.equal(objects.get("pr/5/f.png").body, "v2");
  assert.deepEqual(requests, ["PUT pr/5/f.png"]);
});

test("a HEAD that fails for another reason aborts", async () => {
  failHead = true;
  const { code, err } = await run(["5", file("h.png")]);
  assert.equal(code, 1);
  assert.match(err.join("\n"), /Upload failed/);
  assert.equal(objects.size, 0);
});

test("missing credentials fail before any request, naming the 1Password item", async () => {
  const env = baseEnv();
  delete env.PR_ASSETS_SECRET_ACCESS_KEY;
  env.PR_ASSETS_ACCESS_KEY_ID = "";
  const { code, err } = await run(["5", file("m.png")], env);
  assert.equal(code, 1);
  const text = err.join("\n");
  assert.match(text, /PR screenshot upload needs PR_ASSETS_\* \(1Password item groovenet/);
  assert.match(text, /PR_ASSETS_ACCESS_KEY_ID, PR_ASSETS_SECRET_ACCESS_KEY/);
  assert.match(text, /Nothing was uploaded/);
  assert.deepEqual(requests, []);
});

test("missing variables are read from 1Password when it answers", async () => {
  const asked = [];
  const read = async (name) => {
    asked.push(name);
    return `${baseEnv()[name]}\n`;
  };
  const env = baseEnv();
  delete env.PR_ASSETS_BUCKET;
  const { code } = await run(["5", file("op.png")], env, { read });
  assert.equal(code, 0);
  assert.deepEqual(asked, ["PR_ASSETS_BUCKET"]);
});

test("loadConfig does not call 1Password when the environment is complete", async () => {
  const config = await loadConfig(baseEnv(), async () => assert.fail("op was called"));
  assert.equal(config.PR_ASSETS_BUCKET, "bucket");
  await assert.rejects(
    loadConfig({}, async () => undefined),
    UsageError,
  );
});

test("a missing file is reported before any request", async () => {
  const { code, err } = await run(["5", join(dir, "nope.png")]);
  assert.equal(code, 1);
  assert.match(err.join("\n"), /No such file: .*nope\.png/);
  assert.deepEqual(requests, []);
});

test("a directory, an unsupported type and duplicate basenames are rejected", async () => {
  assert.match((await run(["5", dir])).err.join("\n"), /No such file/);
  assert.match((await run(["5", file("x.txt")])).err.join("\n"), /Unsupported file type/);
  const sub = join(dir, "sub");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "dup.png"), "1");
  const dup = await run(["5", file("dup.png"), join(sub, "dup.png")]);
  assert.match(dup.err.join("\n"), /Two files would upload to pr\/5\/dup\.png/);
  assert.deepEqual(requests, []);
});

test("keys never appear in output, including failures", async () => {
  const env = baseEnv();
  const ok = await run(["5", file("s1.png")], env);
  const leak = (r) => [...r.out, ...r.err].join("\n");
  assert.ok(!leak(ok).includes(SECRET) && !leak(ok).includes(KEY_ID));

  // An error whose message carries the secret is scrubbed.
  const client = {
    send: async () => {
      throw new Error(`boom ${SECRET}`);
    },
  };
  const bad = await run(["5", file("s2.png"), "--force"], env, { client });
  assert.equal(bad.code, 1);
  assert.ok(!leak(bad).includes(SECRET));
  assert.match(leak(bad), /Upload failed: Error: boom \*\*\*/);
  assert.equal(scrub("a", {}), "a");
});

test("argument errors print usage", async () => {
  for (const argv of [
    [],
    ["abc", "x.png"],
    ["5"],
    ["5", "x.png", "--bogus"],
    ["5", "x.png", "--dir"],
  ]) {
    const { code, err } = await run(argv);
    assert.equal(code, 1, argv.join(" "));
    assert.match(err.join("\n"), /Usage: just pr-screenshots/);
  }
  assert.throws(() => parseArgs(["5", "x.png", "--dir", "../up"]), /--dir may only/);
  assert.deepEqual(parseArgs(["5", "x.png", "--dir", "/a/"]).dir, "a");
});

test("helpers: key naming, public URL encoding, message", () => {
  assert.equal(keyFor("1", "", "/tmp/a b.png"), "pr/1/a b.png");
  assert.equal(keyFor("1", "d", "x/a.png"), "pr/1/d/a.png");
  assert.equal(publicUrl("https://h/", "pr/1/a b.png"), "https://h/pr/1/a%20b.png");
  assert.match(missingMessage(["X"]), /Missing: X\./);
});

test("opRead asks `op read` for the field in the configured item", async () => {
  const bin = join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const fake = join(bin, "op");
  writeFileSync(
    fake,
    '#!/bin/sh\nif [ "$1 $2" != "read --no-newline" ]; then exit 2; fi\necho "$3"\n',
  );
  chmodSync(fake, 0o755);
  const saved = { ...process.env };
  try {
    process.env.PATH = `${bin}:${saved.PATH}`;
    delete process.env.GROOVENET_OP_VAULT;
    delete process.env.GROOVENET_OP_ITEM;
    assert.equal(
      (await opRead("PR_ASSETS_BUCKET")).trim(),
      "op://Homelab/groovenet/PR_ASSETS_BUCKET",
    );
    process.env.GROOVENET_OP_VAULT = "V";
    process.env.GROOVENET_OP_ITEM = "I";
    assert.equal((await opRead("F")).trim(), "op://V/I/F");
    assert.match(missingMessage(["X"]), /item I \(vault V\)/);
    // No `op` at all: an empty answer, not a crash.
    process.env.PATH = bin + "/none";
    assert.equal(await opRead("F"), "");
  } finally {
    process.env.PATH = saved.PATH;
    delete process.env.GROOVENET_OP_VAULT;
    delete process.env.GROOVENET_OP_ITEM;
  }
});

test("run as a script, bad arguments exit 1 with usage", () => {
  assert.throws(
    () =>
      execFileSync(process.execPath, [new URL("./pr-screenshots.mjs", import.meta.url).pathname], {
        stdio: "pipe",
      }),
    (error) => error.status === 1 && /Usage: just pr-screenshots/.test(String(error.stderr)),
  );
});
