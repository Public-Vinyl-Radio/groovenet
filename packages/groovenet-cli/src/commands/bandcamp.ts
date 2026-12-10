import { Command } from "commander";
import chalk from "chalk";
import type {
  BandcampDiscographyRelease,
  BandcampDiscographyResponse,
  GroovenetClient,
} from "@groovenet/client";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet bandcamp discography <artist>` (#1430, epic #584): what an artist
 * has on Bandcamp, each release marked owned / wanted / passed and whether it
 * has a Discogs master. The Bandcamp page comes only from the artist's Discogs
 * links, never from a search. Needs the library's Bandcamp lookup switched on
 * (Settings → Libraries). Owner profile.
 */

type IO = FingerprintLibraryIO;

export interface BandcampDiscographyFlags {
  refresh?: boolean;
  topic?: string;
  json?: boolean;
}

/** "[owned]", "[wanted]", "[passed]" from the library match; nothing when not in it. */
export function libraryMarker(release: BandcampDiscographyRelease): string | null {
  switch (release.library.status) {
    case "owned":
      return chalk.green("[owned]");
    case "wanted":
      return chalk.cyan("[wanted]");
    case "passed":
      return chalk.gray("[passed]");
    default:
      return null;
  }
}

/** Where a release stands against Discogs: its master, or Bandcamp only. */
export function discogsMarker(release: BandcampDiscographyRelease): string | null {
  if (release.discogs) return chalk.gray(`${release.discogs.kind} ${release.discogs.id}`);
  return release.bandcamp_only ? chalk.yellow("Bandcamp only") : null;
}

export function formatBandcampDiscography(r: BandcampDiscographyResponse): string[] {
  const name = r.artist.name ?? r.artist.slug ?? `Discogs artist ${r.artist.discogs_id}`;
  const lines = [chalk.bold(`${name} on Bandcamp`)];
  if (r.bandcamp_url) lines.push(chalk.gray(r.bandcamp_url));
  if (r.state !== "ok") {
    lines.push(chalk.yellow(r.message ?? `Not available (${r.state})`));
    return lines;
  }
  if (r.message) lines.push(chalk.yellow(r.message));
  if (r.releases.length === 0) lines.push("  No releases listed.");
  for (const release of r.releases) {
    const cells = [
      release.year === null ? "----" : String(release.year),
      release.artist ? `${release.artist} – ${release.title}` : release.title,
      release.kind === "track" ? chalk.gray("track") : null,
      libraryMarker(release),
      discogsMarker(release),
    ].filter((c): c is string => c !== null && c !== "");
    lines.push(`  ${cells.join("  ")}`);
    lines.push(chalk.gray(`      ${release.url}`));
  }
  const checked = r.checked_at ? r.checked_at.slice(0, 10) : "never";
  lines.push(
    chalk.gray(
      `${r.cached ? "from cache, read" : "read"} ${checked}${r.discogs_checked ? "" : " · no cached Discogs discography to match (run `groovenet discogs discography` first)"}`,
    ),
  );
  return lines;
}

export async function runBandcampDiscography(
  client: Pick<GroovenetClient, "getArtistBandcamp">,
  artist: string,
  flags: BandcampDiscographyFlags,
  io: IO = consoleIO,
): Promise<void> {
  const result = await client.getArtistBandcamp(artist.trim(), {
    ...(flags.refresh ? { refresh: true } : {}),
    ...(flags.topic ? { topic: flags.topic } : {}),
  });
  if (flags.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatBandcampDiscography(result)) io.log(line);
}

export function addBandcampCommands(program: Command, client: () => GroovenetClient = makeClient) {
  const bandcamp = program
    .command("bandcamp")
    .description("An artist's Bandcamp releases, from their Discogs links (never searched for)");

  bandcamp
    .command("discography <artist>")
    .description(
      "Releases on the artist's Bandcamp page, marked owned / wanted / passed and Discogs master or Bandcamp only (<artist>: library slug or Discogs artist ID; needs the Bandcamp link on their Discogs profile and Bandcamp lookup switched on)",
    )
    .option("--refresh", "Read Bandcamp again instead of the server's cache")
    .option("--topic <name>", 'The dig this belongs to, e.g. "Afrobeat" (exploration log)')
    .option("--json", "Output JSON")
    .action(async (artist: string, flags: BandcampDiscographyFlags) => {
      try {
        await runBandcampDiscography(client(), artist, flags);
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
