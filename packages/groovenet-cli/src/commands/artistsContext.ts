import type { Command } from "commander";
import type {
  GroovenetClient,
  ArtistContextBackfillRun,
  OpenDataSettings,
} from "@groovenet/client";
import { boundedIntOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";
import { resolveFriendId, type FriendScopeOptions } from "./genres.js";

/**
 * Artist context from open sources (#1333): `artists context-backfill` runs the
 * opt-in match against Wikipedia, Wikidata, MusicBrainz and Commons;
 * `open-data` shows or switches the per-install setting it needs.
 */
export interface ArtistContextOptions extends FriendScopeOptions {
  limit?: number;
  artist?: string;
  json?: boolean;
  wait?: boolean;
  pollInterval?: number;
}
export function formatArtistContextRun(run: ArtistContextBackfillRun): string {
  return (
    `${run.processed} of ${run.total} processed: ${run.matched} matched, ` +
    `${run.unconfirmed} unconfirmed, ${run.no_match} no match, ${run.failed} failed; ` +
    `summaries ${run.with_summary}, photos ${run.with_image} (${run.images_skipped} skipped by licence); ` +
    `${run.requests} requests`
  );
}
export async function runArtistContextBackfill(
  client: Pick<GroovenetClient, "startArtistContextBackfill" | "getArtistContextBackfillRun">,
  opts: ArtistContextOptions,
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  const friendId = resolveFriendId(opts);
  let run = await client.startArtistContextBackfill({
    ...(friendId === undefined ? {} : { friend_id: friendId }),
    ...(opts.limit === undefined ? {} : { limit: opts.limit }),
    ...(opts.artist === undefined ? {} : { artist: opts.artist }),
  });
  if (opts.wait !== false) {
    while (!run.complete) {
      await new Promise((resolve) => setTimeout(resolve, opts.pollInterval ?? 2000));
      run = await client.getArtistContextBackfillRun(run.run_id);
    }
  }
  if (opts.json) io.write(JSON.stringify(run, null, 2) + "\n");
  else {
    io.log(`Open-data backfill ${run.run_id}: ${formatArtistContextRun(run)}`);
    for (const error of run.errors) io.log(error);
  }
  return run.failed ? 1 : 0;
}
export function formatOpenData(settings: OpenDataSettings): string[] {
  return [
    `Open data: ${settings.enabled ? "on" : "off"}`,
    ...settings.sites.map((site) => `  ${site.name} (${site.host}): ${site.purpose}`),
  ];
}
export async function runOpenData(
  client: Pick<GroovenetClient, "getOpenDataSettings" | "updateOpenDataSettings">,
  state: string | undefined,
  opts: { json?: boolean },
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  if (state !== undefined && state !== "on" && state !== "off")
    throw new Error(`Expected "on" or "off", got "${state}"`);
  const settings =
    state === undefined
      ? await client.getOpenDataSettings()
      : await client.updateOpenDataSettings(state === "on");
  if (opts.json) io.write(JSON.stringify(settings, null, 2) + "\n");
  else for (const line of formatOpenData(settings)) io.log(line);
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
export function addArtistContextCommands(artists: Command) {
  artists
    .command("context-backfill")
    .description(
      "Match artists to Wikipedia, Wikidata, MusicBrainz and Commons (needs open data on); resumable",
    )
    .option("--friend-id <n>", "Library to match (defaults to config)", boundedIntOption(1))
    .option("--all-friends", "Every library")
    .option("--limit <n>", "Maximum artists", boundedIntOption(1))
    .option("--artist <slug>", "Match one artist again, even if recently matched")
    .option("--no-wait", "Print the run id without polling")
    .option("--json", "Output JSON")
    .action((opts: ArtistContextOptions) =>
      action(() => runArtistContextBackfill(makeClient(), opts))(),
    );
}
export function addOpenDataCommand(program: Command) {
  program
    .command("open-data [state]")
    .description("Show open-data sources, or turn them on or off (owner only)")
    .option("--json", "Output JSON")
    .action((state: string | undefined, opts: { json?: boolean }) =>
      action(() => runOpenData(makeClient(), state, opts))(),
    );
}
