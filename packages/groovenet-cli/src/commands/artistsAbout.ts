import type { Command } from "commander";
import type { GroovenetClient, ArtistAboutBackfillRun } from "@groovenet/client";
import { boundedIntOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";
import { resolveFriendId, type FriendScopeOptions } from "./genres.js";
export interface ArtistAboutOptions extends FriendScopeOptions {
  limit?: number;
  json?: boolean;
  wait?: boolean;
  pollInterval?: number;
}
export function formatArtistAboutRun(run: ArtistAboutBackfillRun): string {
  return `${run.fetched} fetched, ${run.failed} failed of ${run.total}; bios ${run.with_bio}, images ${run.with_image}`;
}
export async function runArtistAboutBackfill(
  client: Pick<GroovenetClient, "startArtistAboutBackfill" | "getArtistAboutBackfillRun">,
  opts: ArtistAboutOptions,
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  const friendId = resolveFriendId(opts);
  let run = await client.startArtistAboutBackfill({
    ...(friendId === undefined ? {} : { friend_id: friendId }),
    ...(opts.limit === undefined ? {} : { limit: opts.limit }),
  });
  if (opts.wait !== false) {
    while (!run.complete) {
      await new Promise((resolve) => setTimeout(resolve, opts.pollInterval ?? 1000));
      run = await client.getArtistAboutBackfillRun(run.run_id);
    }
  }
  if (opts.json) io.write(JSON.stringify(run, null, 2) + "\n");
  else {
    io.log(`Artist backfill ${run.run_id}: ${formatArtistAboutRun(run)}`);
    for (const error of run.errors) io.log(error);
  }
  return run.failed ? 1 : 0;
}
export function addArtistAboutCommands(artists: Command) {
  artists
    .command("about-backfill")
    .description("Opt in to Discogs artist profiles and local images; resumes missing artists")
    .option("--friend-id <n>", "Library to fetch first (defaults to config)", boundedIntOption(1))
    .option("--all-friends", "Every library")
    .option("--limit <n>", "Maximum artist requests", boundedIntOption(1))
    .option("--no-wait", "Print the run id without polling")
    .option("--json", "Output JSON")
    .action(async (opts: ArtistAboutOptions) => {
      try {
        process.exitCode = await runArtistAboutBackfill(makeClient(), opts);
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
