import type { Command } from "commander";
import type {
  AlbumExtractedFacts,
  AlbumFactsBackfillEstimate,
  AlbumFactsBackfillRequest,
  AlbumFactsBackfillRun,
  GroovenetClient,
  LocalModelSettings,
} from "@groovenet/client";
import { boundedIntOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";
import { resolveFriendId, type FriendScopeOptions } from "./genres.js";

/**
 * Album facts from a local model (#1334): `albums extract-facts` prints a time
 * estimate from measured timings, then runs the opt-in extraction;
 * `albums facts` shows what is stored with each passage; `local-model` shows
 * or switches the per-install setting.
 */
export interface AlbumFactsBackfillOptions extends FriendScopeOptions {
  limit?: number;
  album?: string;
  force?: boolean;
  estimateOnly?: boolean;
  json?: boolean;
  wait?: boolean;
  pollInterval?: number;
}

/** "about 12 min", "about 40 s", "about 2 h 5 min". */
export function formatDuration(seconds: number): string {
  if (seconds < 90) return `about ${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 120) return `about ${minutes} min`;
  return `about ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function formatEstimate(e: AlbumFactsBackfillEstimate): string {
  const albums = `${e.pending} album${e.pending === 1 ? "" : "s"} to extract with ${e.model}`;
  if (e.pending === 0)
    return `Nothing to extract: every album's inputs are unchanged (${e.model}).`;
  if (e.estimated_seconds === null || e.ms_per_album === null)
    return `${albums}; no timing measured yet for this model, so no estimate (the run reports its time per album).`;
  return (
    `${albums}: ${formatDuration(e.estimated_seconds)} at ${(e.ms_per_album / 1000).toFixed(1)} s ` +
    `per album (median of the last ${e.measured_albums} extracted).`
  );
}

export function formatAlbumFactsRun(run: AlbumFactsBackfillRun): string {
  const pace =
    run.ms_per_album === null ? "" : `; ${(run.ms_per_album / 1000).toFixed(1)} s per album`;
  return (
    `${run.processed} of ${run.total} processed: ${run.extracted} extracted, ` +
    `${run.unchanged} unchanged, ${run.no_input} without text, ${run.failed} failed; ` +
    `${run.facts} facts kept, ${run.dropped} dropped by the checks${pace}`
  );
}

export async function runAlbumFactsBackfill(
  client: Pick<
    GroovenetClient,
    "estimateAlbumFactsBackfill" | "startAlbumFactsBackfill" | "getAlbumFactsBackfillRun"
  >,
  opts: AlbumFactsBackfillOptions,
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  const friendId = resolveFriendId(opts);
  if (opts.album !== undefined && friendId === undefined)
    throw new Error("--album needs a library: pass --friend-id or set default_friend_id");
  const request: AlbumFactsBackfillRequest = {
    ...(friendId === undefined ? {} : { friend_id: friendId }),
    ...(opts.limit === undefined ? {} : { limit: opts.limit }),
    ...(opts.album === undefined ? {} : { release_id: opts.album }),
    ...(opts.force ? { force: true } : {}),
  };
  const estimate = await client.estimateAlbumFactsBackfill(request);
  if (opts.estimateOnly) {
    if (opts.json) io.write(JSON.stringify(estimate, null, 2) + "\n");
    else io.log(formatEstimate(estimate));
    return 0;
  }
  if (!opts.json) io.log(formatEstimate(estimate));
  if (estimate.pending === 0) {
    if (opts.json) io.write(JSON.stringify(estimate, null, 2) + "\n");
    return 0;
  }
  let run = await client.startAlbumFactsBackfill(request);
  if (opts.wait !== false) {
    let shown = -1;
    while (!run.complete) {
      await new Promise((resolve) => setTimeout(resolve, opts.pollInterval ?? 5000));
      run = await client.getAlbumFactsBackfillRun(run.run_id);
      if (
        !opts.json &&
        run.processed > 0 &&
        run.processed !== shown &&
        run.processed % 10 === 0 &&
        !run.complete
      ) {
        shown = run.processed;
        io.log(formatAlbumFactsRun(run));
      }
    }
  }
  if (opts.json) io.write(JSON.stringify(run, null, 2) + "\n");
  else {
    io.log(`Fact extraction ${run.run_id}: ${formatAlbumFactsRun(run)}`);
    for (const error of run.errors) io.log(error);
  }
  return run.failed ? 1 : 0;
}

const SOURCE_LABELS = {
  discogs_notes: "Discogs notes",
  wikipedia_album: "Wikipedia (album)",
  wikipedia_artist: "Wikipedia (artist)",
} as const;

/** Every fact, hidden and edited ones marked, each with its source and passage. */
export function formatAlbumFacts(data: AlbumExtractedFacts): string[] {
  const e = data.extraction;
  if (!e) return ["Not extracted yet: run `groovenet albums extract-facts`."];
  const lines = [
    `Extraction: ${e.status} with ${e.model ?? "no model (no text)"}` +
      (e.model_digest ? ` (${e.model_digest.slice(0, 12)})` : "") +
      `, ${e.extracted_at}; ${data.facts.length} facts, ${e.dropped} dropped by the checks` +
      (e.error ? `; error: ${e.error}` : ""),
  ];
  for (const f of data.facts) {
    const mark = f.status === "extracted" ? "" : ` [${f.status}]`;
    const source = SOURCE_LABELS[f.source] + (f.source_name ? `: ${f.source_name}` : "");
    lines.push(`${f.field} (#${f.id}): ${f.value}${mark}`, `  ${source}: "${f.passage}"`);
  }
  return lines;
}

export async function runAlbumFacts(
  client: Pick<GroovenetClient, "getAlbumExtractedFacts">,
  releaseId: string,
  opts: { friendId: number; json?: boolean },
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  const data = await client.getAlbumExtractedFacts(releaseId, opts.friendId);
  if (opts.json) io.write(JSON.stringify(data, null, 2) + "\n");
  else for (const line of formatAlbumFacts(data)) io.log(line);
  return 0;
}

export function formatLocalModel(s: LocalModelSettings): string[] {
  return [
    `Local-model fact extraction: ${s.enabled ? "on" : "off"}`,
    `Model: ${s.model}`,
    s.configured
      ? "Ollama: configured (loopback or private address)"
      : `Ollama: unavailable (${s.unavailable_reason ?? "not configured"})`,
  ];
}
export async function runLocalModel(
  client: Pick<GroovenetClient, "getLocalModelSettings" | "updateLocalModelSettings">,
  state: string | undefined,
  opts: { json?: boolean },
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  if (state !== undefined && state !== "on" && state !== "off")
    throw new Error(`Expected "on" or "off", got "${state}"`);
  const settings =
    state === undefined
      ? await client.getLocalModelSettings()
      : await client.updateLocalModelSettings(state === "on");
  if (opts.json) io.write(JSON.stringify(settings, null, 2) + "\n");
  else for (const line of formatLocalModel(settings)) io.log(line);
  return 0;
}

const action = (run: () => Promise<number>) => async (): Promise<void> => {
  try {
    process.exitCode = await run();
  } catch (error) {
    printError(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
};
export function addAlbumFactsCommands(albums: Command) {
  albums
    .command("facts <release-id>")
    .description("Facts a local model extracted for an album, each with its source passage")
    .option("--friend-id <n>", "Library (defaults to config)", boundedIntOption(1))
    .option("--json", "Output JSON")
    .action((releaseId: string, opts: FriendScopeOptions & { json?: boolean }) =>
      action(async () => {
        const friendId = resolveFriendId(opts);
        if (friendId === undefined) throw new Error("Pass --friend-id or set default_friend_id");
        return runAlbumFacts(makeClient(), releaseId, { friendId, json: opts.json });
      })(),
    );
  albums
    .command("extract-facts")
    .description(
      "Extract scene, region, vocals, instruments and notable facts with the local model " +
        "(needs `groovenet local-model on` and OLLAMA_URL); prints an estimate first; resumable",
    )
    .option("--friend-id <n>", "Library to extract (defaults to config)", boundedIntOption(1))
    .option("--all-friends", "Every library")
    .option("--limit <n>", "Maximum albums", boundedIntOption(1))
    .option("--album <release-id>", "One album")
    .option("--force", "Extract again even when the inputs are unchanged")
    .option("--estimate-only", "Print the estimate and stop")
    .option("--no-wait", "Print the run id without polling")
    .option("--json", "Output JSON")
    .action((opts: AlbumFactsBackfillOptions) =>
      action(() => runAlbumFactsBackfill(makeClient(), opts))(),
    );
}
export function addLocalModelCommand(program: Command) {
  program
    .command("local-model [state]")
    .description("Show local-model fact extraction, or turn it on or off (owner only)")
    .option("--json", "Output JSON")
    .action((state: string | undefined, opts: { json?: boolean }) =>
      action(() => runLocalModel(makeClient(), state, opts))(),
    );
}
