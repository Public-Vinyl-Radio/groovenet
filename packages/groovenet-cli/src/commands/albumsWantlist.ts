import { Command } from "commander";
import chalk from "chalk";
import type {
  GroovenetClient,
  WantlistAddResponse,
  WantlistRemoveResponse,
} from "@groovenet/client";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet albums want` and `unwant` (#1416): add a release to the owner's
 * Discogs wantlist from Groovenet, or take it off. Both change the real
 * Discogs account the server holds a token for, and need the owner profile.
 */

type IO = FingerprintLibraryIO;

/**
 * A Discogs release ID from an ID or a release URL
 * (`https://www.discogs.com/release/249504-Artist-Title`, with or without a
 * locale segment). A master URL is refused: a wantlist holds releases.
 */
export function parseReleaseRef(input: string): string {
  const text = input.trim();
  if (/^[1-9]\d{0,17}$/.test(text)) return text;
  let url: URL | null = null;
  try {
    url = new URL(text);
  } catch {
    url = null;
  }
  if (url && /(^|\.)discogs\.com$/.test(url.hostname)) {
    const match = /\/release\/([1-9]\d{0,17})(?:[-/?#]|$)/.exec(url.pathname);
    if (match) return match[1];
    if (/\/master\//.test(url.pathname)) {
      throw new Error("That is a master release; pick one pressing and use its release URL");
    }
  }
  throw new Error(`"${input}" is not a Discogs release ID or release URL`);
}

export function formatWant(result: WantlistAddResponse): string[] {
  const id = result.release_id;
  switch (result.outcome) {
    case "added":
      return [`Added release ${id} to your Discogs wantlist; it is wanted here now.`];
    case "restored":
      return [`Release ${id} is back on your Discogs wantlist; it is wanted here again.`];
    case "unchanged":
      return [`Release ${id} was already wanted. Nothing changed.`];
    case "not_imported":
      return [
        chalk.yellow(
          `Added release ${id} to your Discogs wantlist, but Groovenet could not import it yet: ${result.error ?? "unknown error"}`,
        ),
        "The next Discogs import will pick it up.",
      ];
  }
}

export function formatUnwant(result: WantlistRemoveResponse): string[] {
  const id = result.release_id;
  return result.outcome === "removed"
    ? [`Removed release ${id} from your Discogs wantlist; it is passed here now.`]
    : [`Release ${id} is off your Discogs wantlist. Nothing changed here.`];
}

export async function runWant(
  client: Pick<GroovenetClient, "addToWantlist">,
  ref: string,
  opts: { notes?: string; topic?: string; json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const result = await client.addToWantlist(parseReleaseRef(ref), {
    notes: opts.notes,
    ...(opts.topic ? { topic: opts.topic } : {}),
  });
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatWant(result)) io.log(line);
  // A good PUT with a failed import is not a success: say so in the exit code too.
  return result.outcome === "not_imported" ? 1 : 0;
}

export async function runUnwant(
  client: Pick<GroovenetClient, "removeFromWantlist">,
  ref: string,
  opts: { topic?: string; json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const result = await client.removeFromWantlist(
    parseReleaseRef(ref),
    opts.topic ? { topic: opts.topic } : {},
  );
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatUnwant(result)) io.log(line);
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

export function addAlbumWantlistCommands(
  albums: Command,
  client: () => GroovenetClient = makeClient,
) {
  albums
    .command("want <release>")
    .description(
      "Add a release (ID or discogs.com release URL) to your Discogs wantlist and make it a " +
        "wanted album now. Changes your real Discogs account; owner profile only",
    )
    .option("--notes <text>", "A note to put on the Discogs want")
    .option(
      "--topic <name>",
      'The dig it came from, e.g. "Afrobeat" (logged, and added to the notes)',
    )
    .option("--json", "Output JSON")
    .action((release: string, opts: { notes?: string; topic?: string; json?: boolean }) =>
      action(() => runWant(client(), release, opts))(),
    );
  albums
    .command("unwant <release>")
    .description(
      "Take a release off your Discogs wantlist and mark its album passed now (notes, ratings " +
        "and audio stay). Changes your real Discogs account; owner profile only",
    )
    .option("--topic <name>", "The dig it came from, for the exploration log")
    .option("--json", "Output JSON")
    .action((release: string, opts: { topic?: string; json?: boolean }) =>
      action(() => runUnwant(client(), release, opts))(),
    );
}
