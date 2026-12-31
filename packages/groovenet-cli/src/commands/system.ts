import { Command } from "commander";
import { GroovenetClient } from "@groovenet/client";
import type {
  OrphansResponse,
  TrashActionResponse,
  TrashListResponse,
  TrashResponse,
} from "@groovenet/client";
import chalk from "chalk";
import { printError } from "../output.js";
import { intOption } from "../options.js";
import { makeClient } from "./fingerprintLibrary.js";
import { formatBytes } from "./sets.js";

export interface SystemIO {
  log: (line: string) => void;
  write: (text: string) => void;
}

export const consoleIO: SystemIO = {
  log: (line) => console.log(line),
  write: (text) => process.stdout.write(text),
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface OrphansOptions {
  scan?: boolean;
  limit?: number;
  pollInterval?: number;
  json?: boolean;
}

/** The orphan report as lines: a summary, then a page of each list. */
export function formatOrphans(result: OrphansResponse): string[] {
  const { last_scan: scan } = result;
  if (!scan) return [chalk.yellow("No orphan scan yet. Run with --scan.")];
  const lines = [
    chalk.bold("Orphans") +
      chalk.gray(` — scanned ${scan.scanned_at}, took ${(scan.duration_ms / 1000).toFixed(1)}s`),
  ];
  if (result.last_error) lines.push(chalk.red(`  last scan failed: ${result.last_error}`));
  lines.push(
    `  Files with no track: ${scan.orphan_file_count} (${formatBytes(scan.orphan_file_bytes)})`,
  );
  for (const file of result.files.items)
    lines.push(`    ${file.path}  ${chalk.gray(formatBytes(file.size_bytes))}`);
  if (result.files.total > result.files.items.length)
    lines.push(chalk.gray(`    … ${result.files.total - result.files.items.length} more`));
  lines.push(
    `  Audio for passed albums: ${scan.passed_album_count} albums, ${scan.passed_file_count} files (${formatBytes(scan.passed_bytes)})`,
  );
  for (const album of result.passed_albums.items) {
    const flag = album.playlist_track_count
      ? chalk.yellow(`  in ${album.playlist_track_count} playlist track(s)`)
      : "";
    lines.push(
      `    ${album.artist} — ${album.title}  ${chalk.gray(`${album.file_count} files, ${formatBytes(album.size_bytes)}`)}${flag}`,
    );
  }
  if (result.passed_albums.total > result.passed_albums.items.length)
    lines.push(
      chalk.gray(`    … ${result.passed_albums.total - result.passed_albums.items.length} more`),
    );
  lines.push(`  Tracks pointing at missing files: ${scan.missing_track_count}`);
  for (const track of result.tracks.items)
    lines.push(`    ${track.artist} — ${track.title}  ${chalk.gray(track.local_audio_url)}`);
  if (result.tracks.total > result.tracks.items.length)
    lines.push(chalk.gray(`    … ${result.tracks.total - result.tracks.items.length} more`));
  return lines;
}

export async function runOrphans(
  client: Pick<GroovenetClient, "getStorageOrphans" | "startStorageOrphanScan">,
  opts: OrphansOptions,
  io: SystemIO = consoleIO,
): Promise<number> {
  const query = { limit: opts.limit };
  if (opts.scan) {
    await client.startStorageOrphanScan();
    // Poll until the scan the server is running (ours, or one already going) ends.
    let result = await client.getStorageOrphans(query);
    while (result.running) {
      await sleep(opts.pollInterval ?? 1000);
      result = await client.getStorageOrphans(query);
    }
    return print(result, opts, io);
  }
  return print(await client.getStorageOrphans(query), opts, io);
}

function print(result: OrphansResponse, opts: OrphansOptions, io: SystemIO): number {
  if (opts.json) {
    io.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  }
  for (const line of formatOrphans(result)) io.log(line);
  return 0;
}

export interface TrashOrphansOptions {
  passed?: boolean;
  unmatched?: boolean;
  all?: boolean;
  /** Really move the files. Without it the command only reports what it would do. */
  apply?: boolean;
  json?: boolean;
}

/** One line per outcome of a move, dry run or real. */
export function formatTrashResult(result: TrashResponse): string[] {
  const lines = [
    chalk.bold(result.dry_run ? "Would move to trash" : "Moved to trash") +
      `: ${result.files} files (${formatBytes(result.size_bytes)})` +
      (result.albums ? `, ${result.albums} albums, ${result.tracks_unlinked} tracks unlinked` : ""),
  ];
  if (result.dry_run) lines.push(chalk.gray("  Nothing moved. Add --apply to do it."));
  for (const skip of result.skipped)
    lines.push(chalk.yellow(`  skipped ${skip.target}: ${skip.reason}`));
  return lines;
}

/**
 * `system orphans --trash`: move every unmatched file, or every passed album's
 * audio, to the trash folder. A dry run unless `apply` is set (#1719).
 */
export async function runTrashOrphans(
  client: Pick<GroovenetClient, "trashStorageOrphans">,
  opts: TrashOrphansOptions,
  io: SystemIO = consoleIO,
): Promise<number> {
  if (opts.passed === opts.unmatched) {
    io.log(chalk.red("Choose exactly one of --passed or --unmatched."));
    return 1;
  }
  if (!opts.all) {
    io.log(chalk.red("Add --all: the CLI moves a whole group, not single items."));
    return 1;
  }
  const result = await client.trashStorageOrphans({
    ...(opts.passed ? { all_passed: true as const } : { all_unmatched: true as const }),
    dry_run: !opts.apply,
  });
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatTrashResult(result)) io.log(line);
  return 0;
}

export interface TrashOptions {
  batch?: string;
  apply?: boolean;
  json?: boolean;
}

export function formatTrashList(result: TrashListResponse): string[] {
  const lines = [
    chalk.bold("Trash") +
      `: ${result.file_count} files (${formatBytes(result.size_bytes)}), purged after ${result.retention_days} days`,
  ];
  for (const batch of result.batches)
    lines.push(
      `  ${batch.id}  ${batch.file_count} files (${formatBytes(batch.size_bytes)})  ${chalk.gray(batch.created_at)}`,
    );
  return lines;
}

/** `system trash list|restore|empty`. Restore and empty change nothing without `apply`. */
export async function runTrash(
  client: Pick<GroovenetClient, "getStorageTrash" | "updateStorageTrash">,
  action: "list" | "restore" | "empty",
  opts: TrashOptions,
  io: SystemIO = consoleIO,
): Promise<number> {
  if (action === "list" || !opts.apply) {
    const list = await client.getStorageTrash();
    if (opts.json) io.write(JSON.stringify(list, null, 2) + "\n");
    else {
      for (const line of formatTrashList(list)) io.log(line);
      if (action !== "list")
        io.log(chalk.gray(`  Nothing changed. Add --apply to ${action} the trash.`));
    }
    return 0;
  }
  const done: TrashActionResponse = await client.updateStorageTrash(
    action === "restore" ? { action: "restore", batch_id: opts.batch } : { action: "empty" },
  );
  if (opts.json) io.write(JSON.stringify(done, null, 2) + "\n");
  else {
    io.log(
      `${action === "restore" ? "Restored" : "Removed"} ${done.files} files (${formatBytes(done.size_bytes)})` +
        (done.tracks_relinked ? `, ${done.tracks_relinked} tracks linked again` : ""),
    );
    for (const skip of done.skipped) io.log(chalk.yellow(`  skipped ${skip.path}: ${skip.reason}`));
  }
  return 0;
}

export function addSystemCommands(program: Command): void {
  const system = program.command("system").description("Server storage and system reports");

  system
    .command("orphans")
    .description(
      "Audio files no track points at, tracks pointing at missing files, and passed albums' audio. --trash moves a whole group to the trash folder (a dry run unless --apply)",
    )
    .option("--scan", "run a new scan first and wait for it")
    .option("--trash", "move files to the trash folder instead of listing")
    .option("--passed", "with --trash: the audio of passed albums")
    .option("--unmatched", "with --trash: files no track points at")
    .option("--all", "with --trash: every item of the chosen group")
    .option("--dry-run", "with --trash: only report (the default)")
    .option("--apply", "with --trash: really move the files")
    .option("--limit <n>", "entries to list per kind", intOption, 10)
    .option("--poll-interval <ms>", "how often to poll a running scan", intOption, 1000)
    .option("--json", "Output as JSON")
    .action(async (opts: OrphansOptions & TrashOrphansOptions & { trash?: boolean }) => {
      try {
        process.exitCode = opts.trash
          ? await runTrashOrphans(makeClient(), opts)
          : await runOrphans(makeClient(), opts);
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  system
    .command("trash [action] [batch]")
    .description(
      "The audio trash: list (default), restore [batch] or empty. Restore and empty need --apply",
    )
    .option("--apply", "really restore or empty (otherwise only the trash is listed)")
    .option("--json", "Output as JSON")
    .action(async (action: string | undefined, batch: string | undefined, opts: TrashOptions) => {
      try {
        if (action && !["list", "restore", "empty"].includes(action)) {
          printError(`Unknown trash action "${action}": use list, restore or empty.`);
          process.exit(1);
          return;
        }
        process.exitCode = await runTrash(
          makeClient(),
          (action as "list" | "restore" | "empty" | undefined) ?? "list",
          { ...opts, batch },
        );
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });
}
