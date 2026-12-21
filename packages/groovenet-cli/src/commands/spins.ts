import { Command } from "commander";
import type { GroovenetClient, SpinCreateResponse } from "@groovenet/client";
import { loadConfig } from "@groovenet/client";
import { printError } from "../output.js";
import { intOption } from "../options.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet spins log` (#1446): log one play by hand against a track's
 * release. Detection and the server player log spins on their own, so this is
 * for the odd one they missed. It writes real data: point it at a local or
 * worktree stack when testing, never at production.
 */

type IO = FingerprintLibraryIO;
export type SpinMedium = "vinyl" | "digital";

export interface SpinLogOptions {
  friendId?: number;
  at?: string;
  medium?: string;
  json?: boolean;
}

/** `--at` as an ISO instant; unset means now. */
export function parsePlayedAt(at: string | undefined, now: Date = new Date()): string {
  if (at === undefined) return now.toISOString();
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`"${at}" is not a time; use an ISO date like 2026-12-20T21:30`);
  }
  return parsed.toISOString();
}

export function parseMedium(medium: string | undefined): SpinMedium {
  if (medium === undefined) return "vinyl";
  if (medium === "vinyl" || medium === "digital") return medium;
  throw new Error(`--medium must be vinyl or digital, not "${medium}"`);
}

export function formatSpinLogged(
  result: SpinCreateResponse,
  track: { title: string; artist: string },
): string[] {
  const { session } = result;
  return [
    `Logged spin ${session.id}: ${track.artist} - ${track.title} (${session.medium}, ${session.played_at}).`,
  ];
}

export async function runSpinsLog(
  client: Pick<GroovenetClient, "getTrack" | "createSpin">,
  trackId: string,
  opts: SpinLogOptions,
  defaultFriendId: number | undefined,
  io: IO = consoleIO,
  now: Date = new Date(),
): Promise<number> {
  const friendId = opts.friendId ?? defaultFriendId;
  if (friendId === undefined) {
    throw new Error("Pass --friend-id, or set default_friend_id with `groovenet config set`");
  }
  const medium = parseMedium(opts.medium);
  const playedAt = parsePlayedAt(opts.at, now);

  const track = await client.getTrack(trackId, friendId);
  if (!track.release_id) {
    throw new Error(`Track ${trackId} has no release, so a spin cannot be logged against it`);
  }
  const result = await client.createSpin({
    friend_id: friendId,
    release_id: track.release_id,
    played_at: playedAt,
    medium,
    track_refs: [{ track_id: trackId, friend_id: friendId }],
  });
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatSpinLogged(result, track)) io.log(line);
  return 0;
}

export function addSpinsCommands(
  program: Command,
  client: () => GroovenetClient = makeClient,
): void {
  const spins = program.command("spins").description("Log plays by hand");
  spins
    .command("log <track_id>")
    .description(
      "Log a spin of one track against its release (writes real data; use a local stack to test)",
    )
    .option(
      "--friend-id <id>",
      "The library the track is in (default: default_friend_id)",
      intOption,
    )
    .option("--at <time>", "When it was played, e.g. 2026-12-20T21:30 (default: now)")
    .option("--medium <medium>", "vinyl or digital", "vinyl")
    .option("--json", "Output JSON")
    .action(async (trackId: string, opts: SpinLogOptions) => {
      try {
        process.exitCode = await runSpinsLog(
          client(),
          trackId,
          opts,
          loadConfig().default_friend_id,
        );
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
