import { Command } from "commander";
import type { AlbumOfTheDayResponse, GroovenetClient } from "@groovenet/client";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet albums of-the-day [--date YYYY-MM-DD] [--days N]` (#1627): your
 * recent album-of-the-day picks, each with its engine, sides and reason, and
 * whether it reached the turntable. Read only: the server picks and pushes.
 */

type IO = FingerprintLibraryIO;

export interface AlbumsOfTheDayOptions {
  date?: string;
  days?: string;
  json?: boolean;
}

const sidesLabel = (sides: string[]) =>
  sides.length ? ` (side${sides.length === 1 ? "" : "s"} ${sides.join(", ")})` : "";

/** A block per day: its outcome line, then one line per pick, headline first. */
export function formatAlbumsOfTheDay(result: AlbumOfTheDayResponse): string[] {
  if (!result.days.length) {
    return [
      "No picks yet. Switch them on with `groovenet notify prefs album_of_the_day on`;",
      "the first arrive at the next push time.",
    ];
  }
  const lines: string[] = [];
  for (const day of result.days) {
    const outcome =
      day.vinyl_day == null
        ? "not evaluated yet"
        : `${day.hits}/${day.picks.length} played · ${day.vinyl_spins} vinyl spin${day.vinyl_spins === 1 ? "" : "s"}`;
    const pushed = day.notified_at ? "" : " · not pushed";
    lines.push(`${day.date}  ${outcome}${pushed}`);
    for (const pick of day.picks) {
      const hit = pick.hit_at ? "✓" : " ";
      lines.push(
        `  ${hit} ${pick.slot}. [${pick.engine_label}] ${pick.artist} – ${pick.title}${sidesLabel(pick.sides)}`,
      );
      lines.push(`       ${pick.reason}`);
    }
  }
  return lines;
}

export async function runAlbumsOfTheDay(
  client: Pick<GroovenetClient, "getAlbumsOfTheDay">,
  opts: AlbumsOfTheDayOptions,
  io: IO = consoleIO,
): Promise<number> {
  if (opts.date && !/^\d{4}-\d{2}-\d{2}$/.test(opts.date)) {
    throw new Error("--date must be YYYY-MM-DD");
  }
  const days = opts.days == null ? undefined : Number(opts.days);
  if (days != null && (!Number.isInteger(days) || days < 1)) {
    throw new Error("--days must be a whole number of days");
  }
  const result = await client.getAlbumsOfTheDay({
    ...(opts.date ? { date: opts.date } : {}),
    ...(days != null ? { days } : {}),
  });
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatAlbumsOfTheDay(result)) io.log(line);
  return 0;
}

export function addAlbumsOfTheDayCommand(
  albums: Command,
  client: () => GroovenetClient = makeClient,
): void {
  albums
    .command("of-the-day")
    .description("Your recent album-of-the-day picks, their reasons and which ones you played")
    .option("--date <date>", "The last day to show, YYYY-MM-DD (default: today)")
    .option("--days <n>", "How many days back (default: 7)")
    .option("--json", "Output JSON")
    .action(async (opts: AlbumsOfTheDayOptions) => {
      try {
        process.exitCode = await runAlbumsOfTheDay(client(), opts);
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
