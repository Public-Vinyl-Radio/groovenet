#!/usr/bin/env node
// Upload PR screenshots to the Cloudflare R2 bucket and print Markdown for the
// PR body (#1604). Invoked by `just pr-screenshots <pr> <file>... [--dir <name>]
// [--force]`. Keys land at pr/<pr>/[<dir>/]<basename>.
//
// Credentials come from PR_ASSETS_* in the environment, or are read from
// 1Password with `op read` when `op` is signed in. They are never printed: every
// message that leaves this script is scrubbed of the secret values first.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const execFileAsync = promisify(execFile);

export const CONTENT_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".json": "application/json",
};

export const REQUIRED_VARS = [
  "PR_ASSETS_ACCOUNT_ID",
  "PR_ASSETS_ACCESS_KEY_ID",
  "PR_ASSETS_SECRET_ACCESS_KEY",
  "PR_ASSETS_BUCKET",
  "PR_ASSETS_PUBLIC_URL",
];
const SECRET_VARS = ["PR_ASSETS_ACCESS_KEY_ID", "PR_ASSETS_SECRET_ACCESS_KEY"];

export const USAGE =
  "Usage: just pr-screenshots <pr> <file>... [--dir <name>] [--force]\n" +
  "  Uploads each file to pr/<pr>/[<dir>/]<basename> and prints Markdown image lines.";

export class UsageError extends Error {}

export function parseArgs(argv) {
  const files = [];
  let dir = "";
  let force = false;
  let pr = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--force") force = true;
    else if (arg === "--dir") {
      i += 1;
      if (i >= argv.length) throw new UsageError("--dir needs a name");
      dir = argv[i];
    } else if (arg.startsWith("--dir=")) dir = arg.slice("--dir=".length);
    else if (arg.startsWith("--")) throw new UsageError(`Unknown option ${arg}`);
    else if (pr === null) pr = arg;
    else files.push(arg);
  }
  if (pr === null || !/^[1-9][0-9]*$/.test(pr)) {
    throw new UsageError("The first argument must be a PR number");
  }
  if (files.length === 0) throw new UsageError("Give at least one file to upload");
  dir = dir.replace(/^\/+|\/+$/g, "");
  if (dir && !dir.split("/").every((part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== "..")) {
    throw new UsageError("--dir may only contain letters, digits, '.', '_', '-' and '/'");
  }
  return { pr, files, dir, force };
}

export function keyFor(pr, dir, file) {
  return ["pr", pr, ...(dir ? [dir] : []), basename(file)].join("/");
}

export function publicUrl(base, key) {
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  return `${base.replace(/\/+$/, "")}/${encoded}`;
}

export async function opRead(field) {
  const vault = process.env.GROOVENET_OP_VAULT || "Homelab";
  const item = process.env.GROOVENET_OP_ITEM || "groovenet";
  try {
    const { stdout } = await execFileAsync(
      "op",
      ["read", "--no-newline", `op://${vault}/${item}/${field}`],
      {
        timeout: 15000,
      },
    );
    return stdout;
  } catch {
    return "";
  }
}

export function missingMessage(missing) {
  const item = `${process.env.GROOVENET_OP_ITEM || "groovenet"} (vault ${process.env.GROOVENET_OP_VAULT || "Homelab"})`;
  return (
    `PR screenshot upload needs PR_ASSETS_* (1Password item ${item}).\n` +
    `Missing: ${missing.join(", ")}.\n` +
    "Sign in to 1Password (`op signin`) or export those variables, then run again.\n" +
    "Nothing was uploaded."
  );
}

export async function loadConfig(env = process.env, read = opRead) {
  const values = {};
  for (const name of REQUIRED_VARS) {
    values[name] = (env[name] ?? "").trim();
  }
  if (REQUIRED_VARS.some((name) => !values[name])) {
    for (const name of REQUIRED_VARS) {
      if (!values[name]) values[name] = ((await read(name)) ?? "").trim();
    }
  }
  const missing = REQUIRED_VARS.filter((name) => !values[name]);
  if (missing.length > 0) throw new UsageError(missingMessage(missing));
  return values;
}

export function scrub(text, config) {
  let out = String(text);
  for (const name of SECRET_VARS) {
    if (config[name]) out = out.split(config[name]).join("***");
  }
  return out;
}

// PR_ASSETS_ENDPOINT overrides the R2 endpoint; the tests point it at a local fake.
export function makeClient(config, endpointOverride = "") {
  return new S3Client({
    region: "auto",
    endpoint: endpointOverride || `https://${config.PR_ASSETS_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    forcePathStyle: Boolean(endpointOverride),
    credentials: {
      accessKeyId: config.PR_ASSETS_ACCESS_KEY_ID,
      secretAccessKey: config.PR_ASSETS_SECRET_ACCESS_KEY,
    },
  });
}

async function exists(client, bucket, key) {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return true;
  } catch (error) {
    if (error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) return false;
    throw error;
  }
}

export async function main(argv, { env = process.env, out, err, read, client: injected } = {}) {
  const write = out ?? ((line) => process.stdout.write(`${line}\n`));
  const fail = err ?? ((line) => process.stderr.write(`${line}\n`));
  let config = {};
  try {
    const { pr, files, dir, force } = parseArgs(argv);

    const seen = new Set();
    const plan = files.map((file) => {
      if (!existsSync(file) || !statSync(file).isFile()) {
        throw new UsageError(`No such file: ${file}`);
      }
      const contentType = CONTENT_TYPES[extname(file).toLowerCase()];
      if (!contentType) {
        throw new UsageError(
          `Unsupported file type: ${file} (use ${Object.keys(CONTENT_TYPES).join(", ")})`,
        );
      }
      const key = keyFor(pr, dir, file);
      if (seen.has(key)) throw new UsageError(`Two files would upload to ${key}`);
      seen.add(key);
      return { file, key, contentType };
    });

    config = await loadConfig(env, read);
    const client = injected ?? makeClient(config, env.PR_ASSETS_ENDPOINT);
    const bucket = config.PR_ASSETS_BUCKET;

    // Check every key before the first upload, so a refusal never leaves a half set.
    if (!force) {
      const taken = [];
      for (const { key } of plan) if (await exists(client, bucket, key)) taken.push(key);
      if (taken.length > 0) {
        throw new UsageError(
          `Refusing to overwrite existing ${taken.join(", ")}. Pass --force to replace.`,
        );
      }
    }

    for (const { file, key, contentType } of plan) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: readFileSync(file),
          ContentType: contentType,
        }),
      );
      write(`![${basename(file)}](${publicUrl(config.PR_ASSETS_PUBLIC_URL, key)})`);
    }
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      fail(scrub(error.message, config));
      if (/PR number|at least one file|Unknown option|--dir/.test(error.message)) fail(USAGE);
    } else {
      fail(
        `Upload failed: ${scrub(error?.name ?? "Error", config)}: ${scrub(error?.message ?? "", config)}`,
      );
    }
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main(process.argv.slice(2));
}
