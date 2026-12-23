import { Command } from "commander";
import type {
  AlbumOfTheDayResponse,
  AlbumOfTheDayStatsResponse,
  GroovenetClient,
} from "@groovenet/client";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet albums of-the-day [--date YYYY-MM-DD] [--days N]` (#1627): your
 * recent album-of-the-day picks, each with its engine, sides, physical
 * identifier (#1644) and reason, and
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
      const fallback = pick.fallback ? ` (fell back: ${pick.fallback})` : "";
      lines.push(
        `  ${hit} ${pick.slot}. [${pick.engine_label}] ${pick.artist} – ${pick.title}${sidesLabel(pick.sides)} · ${pick.library_identifier ?? "No ID"}${fallback}`,
      );
      lines.push(`       ${pick.reason}`);
    }
  }
  return lines;
}

const pct = (rate: number) => `${Math.round(rate * 100)}%`;
const rateCell = (e: { hits: number; scored: number; rate: number | null }) =>
  e.scored ? `${pct(e.rate!)} (${e.hits}/${e.scored})` : "– (0)";

const pad = (cells: string[], widths: number[]) =>
  cells
    .map((c, i) => c.padEnd(widths[i]))
    .join("  ")
    .trimEnd();

function table(header: string[], rows: string[][]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  return [pad(header, widths), ...rows.map((r) => pad(r, widths))];
}

/**
 * Per engine: picks shown, hit rate with its sample, the random baseline, the
 * rate by slot and Ollama fallbacks; then the verdict and the vinyl-day rate.
 * Sample sizes are always printed; a winner only when the data supports one.
 */
export function formatAlbumOfTheDayStats(r: AlbumOfTheDayStatsResponse): string[] {
  const lines = [`Album of the day, ${r.from} to ${r.to} (${r.time_zone})`, ""];
  if (!r.engines.length) lines.push("No picks in this window.");
  else {
    const slots = [...new Set(r.engines.flatMap((e) => e.by_slot.map((s) => s.slot)))].sort(
      (a, b) => a - b,
    );
    const header = [
      "Engine",
      "Shown",
      "Hit rate (hits/scored)",
      "Random",
      ...slots.map((s) => `Slot ${s}`),
      "Fallbacks",
    ];
    const rows = r.engines.map((e) => [
      e.engine_label,
      String(e.picks),
      `${rateCell(e)}${e.enough_data ? "" : " *"}`,
      e.engine === "random" ? "baseline" : e.baseline_rate == null ? "–" : pct(e.baseline_rate),
      ...slots.map((s) => {
        const slot = e.by_slot.find((b) => b.slot === s);
        return slot ? rateCell(slot) : "–";
      }),
      e.engine === "ollama" ? String(e.fallbacks) : "–",
    ]);
    lines.push(...table(header, rows));
    lines.push(
      "",
      `* under ${r.min_picks} scored picks. Scored = picks from days that have closed;`,
    );
    lines.push("  an Ollama fallback is shown and counted, but not scored.");
  }
  lines.push("", r.verdict.message, "", r.vinyl_days.message);
  return lines;
}

export interface AlbumOfTheDayStatsOptions {
  days?: string;
  since?: string;
  json?: boolean;
}

export async function runAlbumOfTheDayStats(
  client: Pick<GroovenetClient, "getAlbumOfTheDayStats">,
  opts: AlbumOfTheDayStatsOptions,
  io: IO = consoleIO,
): Promise<number> {
  if (opts.days != null && opts.since) throw new Error("Use --days or --since, not both");
  if (opts.since && !/^\d{4}-\d{2}-\d{2}$/.test(opts.since)) {
    throw new Error("--since must be YYYY-MM-DD");
  }
  const days = opts.days == null ? undefined : Number(opts.days);
  if (days != null && (!Number.isInteger(days) || days < 1)) {
    throw new Error("--days must be a whole number of days");
  }
  const result = await client.getAlbumOfTheDayStats({
    ...(opts.since ? { since: opts.since } : {}),
    ...(days != null ? { days } : {}),
  });
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatAlbumOfTheDayStats(result)) io.log(line);
  return 0;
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
  const ofTheDay = albums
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

  ofTheDay
    .command("stats")
    .description(
      "How each engine's picks fared against the random baseline, and your vinyl-day rate",
    )
    .option("--days <n>", "How many days back (default: 90)")
    .option("--since <date>", "Count from this date, YYYY-MM-DD")
    .option("--json", "Output JSON")
    .action(async (_opts: AlbumOfTheDayStatsOptions, command: Command) => {
      try {
        // `of-the-day` takes --days and --json too and parses them first, so merge its options in.
        const { days, since, json } = command.optsWithGlobals<AlbumOfTheDayStatsOptions>();
        process.exitCode = await runAlbumOfTheDayStats(client(), { days, since, json });
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
