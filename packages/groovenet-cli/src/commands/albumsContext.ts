import type { Command } from "commander";
import type { AlbumContext, AlbumContextBackfillRun, GroovenetClient } from "@groovenet/client";
import { boundedIntOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";
import { resolveFriendId, type FriendScopeOptions } from "./genres.js";

/**
 * Album context from open sources (#1371): `albums context-backfill` matches
 * albums through their artists' Wikidata discographies (open data must be on,
 * and the artist backfill must have run); `albums context` shows what is stored.
 */
export interface AlbumContextBackfillOptions extends FriendScopeOptions {
  limit?: number;
  album?: string;
  json?: boolean;
  wait?: boolean;
  pollInterval?: number;
}
export function formatAlbumContextRun(run: AlbumContextBackfillRun): string {
  return (
    `${run.processed} of ${run.total} processed: ${run.matched} matched, ` +
    `${run.unconfirmed} unconfirmed, ${run.no_match} no match, ${run.failed} failed; ` +
    `summaries ${run.with_summary}; ${run.skipped_no_artist} waiting for their artist's Wikidata match; ` +
    `${run.requests} requests`
  );
}
export async function runAlbumContextBackfill(
  client: Pick<GroovenetClient, "startAlbumContextBackfill" | "getAlbumContextBackfillRun">,
  opts: AlbumContextBackfillOptions,
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  const friendId = resolveFriendId(opts);
  if (opts.album !== undefined && friendId === undefined)
    throw new Error("--album needs a library: pass --friend-id or set default_friend_id");
  let run = await client.startAlbumContextBackfill({
    ...(friendId === undefined ? {} : { friend_id: friendId }),
    ...(opts.limit === undefined ? {} : { limit: opts.limit }),
    ...(opts.album === undefined ? {} : { release_id: opts.album }),
  });
  if (opts.wait !== false) {
    while (!run.complete) {
      await new Promise((resolve) => setTimeout(resolve, opts.pollInterval ?? 2000));
      run = await client.getAlbumContextBackfillRun(run.run_id);
    }
  }
  if (opts.json) io.write(JSON.stringify(run, null, 2) + "\n");
  else {
    io.log(`Album open-data backfill ${run.run_id}: ${formatAlbumContextRun(run)}`);
    for (const error of run.errors) io.log(error);
  }
  return run.failed ? 1 : 0;
}

/** Everything stored, hints included and marked, so a wrong match can be spotted. */
export function formatAlbumContext(context: AlbumContext): string[] {
  const lines: string[] = [];
  if (!context.key)
    lines.push("No Discogs master or release to match on (run `albums about-backfill`).");
  else if (!context.status) lines.push("Not matched yet: run `groovenet albums context-backfill`.");
  else lines.push(`Match: ${context.status} (${context.key.kind} ${context.key.id})`);
  const w = context.wikipedia;
  if (w) {
    lines.push(
      `From Wikipedia${w.hidden ? " (hidden)" : ""}: ${w.article_url} (revision ${w.revision_id}, ${w.license})`,
      `  ${w.extract}`,
    );
  }
  for (const id of context.external_ids) {
    const label = { wikidata: "Wikidata", wikipedia: "Wikipedia", musicbrainz: "MusicBrainz" }[
      id.source
    ];
    lines.push(
      `${label}: ${id.external_id} (${id.match_method}, ${id.confidence}${id.confident ? "" : ", unconfirmed hint"})`,
    );
  }
  for (const b of context.bandcamp) lines.push(`${b.name} on Bandcamp: ${b.url}`);
  return lines;
}
export async function runAlbumContext(
  client: Pick<GroovenetClient, "getAlbumContext">,
  releaseId: string,
  opts: { friendId: number; json?: boolean },
  io: FingerprintLibraryIO = consoleIO,
): Promise<number> {
  const context = await client.getAlbumContext(releaseId, opts.friendId);
  if (opts.json) io.write(JSON.stringify(context, null, 2) + "\n");
  else for (const line of formatAlbumContext(context)) io.log(line);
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
export function addAlbumContextCommands(albums: Command) {
  albums
    .command("context <release-id>")
    .description(
      "Album context from open sources: Wikipedia summary, Wikidata, MusicBrainz, Bandcamp",
    )
    .option("--friend-id <n>", "Library (defaults to config)", boundedIntOption(1))
    .option("--json", "Output JSON")
    .action((releaseId: string, opts: FriendScopeOptions & { json?: boolean }) =>
      action(async () => {
        const friendId = resolveFriendId(opts);
        if (friendId === undefined) throw new Error("Pass --friend-id or set default_friend_id");
        return runAlbumContext(makeClient(), releaseId, { friendId, json: opts.json });
      })(),
    );
  albums
    .command("context-backfill")
    .description(
      "Match albums to Wikidata and Wikipedia through their artists' discographies " +
        "(needs open data on and `artists context-backfill` first); resumable",
    )
    .option("--friend-id <n>", "Library to match (defaults to config)", boundedIntOption(1))
    .option("--all-friends", "Every library")
    .option("--limit <n>", "Maximum albums", boundedIntOption(1))
    .option("--album <release-id>", "Match one album again, even if recently matched")
    .option("--no-wait", "Print the run id without polling")
    .option("--json", "Output JSON")
    .action((opts: AlbumContextBackfillOptions) =>
      action(() => runAlbumContextBackfill(makeClient(), opts))(),
    );
}
