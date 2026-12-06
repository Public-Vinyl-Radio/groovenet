import { Command } from "commander";
import chalk from "chalk";
import type {
  AlbumPromotion,
  AlbumPromotionAlbum,
  AlbumPromotionDetail,
  AlbumPromotionMapping,
  AlbumPromotionPairOverride,
  AlbumPromotionPromoteResponse,
  AlbumPromotionStatus,
  AlbumPromotionTrack,
  GroovenetClient,
} from "@groovenet/client";
import { boundedIntOption, collectOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";
import { resolveFriendId, type FriendScopeOptions } from "./friendScope.js";

/**
 * `groovenet albums promotions` (#1387): wanted albums bought as another
 * pressing. `list` the pending ones, `show` one with its track mapping,
 * `promote` it (moving audio, ratings, plays, notes and playlist entries to the
 * owned pressing) or `keep` both.
 */

type IO = FingerprintLibraryIO;

/** "Artist – Title (1990, Label, UK)". */
export function albumName(album: AlbumPromotionAlbum): string {
  const details = [album.year, album.label, album.country].filter(Boolean).join(", ");
  return `${album.artist} – ${album.title}${details ? ` (${details})` : ""}`;
}

const trackName = (t: AlbumPromotionTrack) =>
  `${t.position ? `${t.position} ` : ""}${t.title}${t.has_audio ? chalk.gray(" [audio]") : ""}`;

export function formatPromotions(
  promotions: AlbumPromotion[],
  status: AlbumPromotionStatus,
): string[] {
  if (promotions.length === 0) return [chalk.yellow(`No ${status} promotions.`)];
  return promotions.flatMap((p) => [
    `${chalk.bold(`#${p.id}`)} ${albumName(p.wanted)}`,
    `     bought as ${albumName(p.owned)} ${chalk.gray(`· release ${p.owned.release_id}`)}`,
  ]);
}

const METHOD_LABEL: Record<string, string> = {
  manual: "your fix",
  position: "position",
  title: "title",
  position_only: "position only, titles differ",
};

const AUDIO_LABEL: Record<string, string> = {
  moves: "audio moves",
  stays: "both have audio; the wanted copy keeps its own",
  none: "",
};

export function formatMapping(mapping: AlbumPromotionMapping): string[] {
  const lines = [chalk.bold("Track mapping (wanted → bought)")];
  for (const pair of mapping.pairs) {
    const notes = [METHOD_LABEL[pair.method], AUDIO_LABEL[pair.audio]].filter(Boolean).join(" · ");
    const line = `  ${pair.from.track_id}  ${trackName(pair.from)} → ${trackName(pair.to)}  ${chalk.gray(notes)}`;
    lines.push(pair.method === "position_only" ? chalk.yellow(line) : line);
  }
  if (mapping.pairs.length === 0) lines.push(chalk.yellow("  No tracks matched."));
  if (mapping.unmatched_wanted.length > 0) {
    lines.push(chalk.bold("Not matched on the wanted album (their data stays there)"));
    for (const t of mapping.unmatched_wanted) lines.push(`  ${t.track_id}  ${trackName(t)}`);
  }
  if (mapping.unmatched_owned.length > 0) {
    lines.push(chalk.bold("Only on the bought pressing"));
    for (const t of mapping.unmatched_owned) lines.push(`  ${t.track_id}  ${trackName(t)}`);
  }
  return lines;
}

export function formatDetail(detail: AlbumPromotionDetail): string[] {
  const p = detail.promotion;
  const lines = [
    `${chalk.bold(`Promotion #${p.id}`)} · ${p.status}${p.decided_at ? ` ${p.decided_at}` : ""}`,
    `Wanted: ${albumName(p.wanted)} · release ${p.wanted.release_id}${p.wanted.ownership ? "" : " (removed)"}`,
    `Bought: ${albumName(p.owned)} · release ${p.owned.release_id}`,
  ];
  if (detail.mapping) {
    lines.push(...formatMapping(detail.mapping));
    lines.push(
      chalk.gray(
        `Promote with: groovenet albums promotions promote ${p.id} (fix a pair with --pair FROM=TO, or FROM= to leave it)`,
      ),
    );
  }
  return lines;
}

export function formatPromoteResult(response: AlbumPromotionPromoteResponse): string[] {
  const { result, promotion } = response;
  if (!result) return response.mapping ? formatMapping(response.mapping) : [];
  const moved = Object.entries(result.moved)
    .filter(([, n]) => n > 0)
    .map(([table, n]) => `${table} ${n}`)
    .join(", ");
  return [
    response.already_promoted
      ? chalk.yellow(`Already promoted; nothing moved this time.`)
      : chalk.green(`Promoted #${promotion.id}: ${result.pairs} tracks mapped.`),
    `Moved: ${moved || "nothing"}`,
    result.wanted_album === "removed"
      ? "The wanted album had nothing left and was removed."
      : "The wanted album is now passed; what didn't move stays on it.",
  ];
}

/** `--pair FROM=TO` → an override; `FROM=` leaves FROM unmatched. */
export function parsePair(value: string): AlbumPromotionPairOverride {
  const at = value.indexOf("=");
  if (at <= 0) throw new Error(`--pair takes FROM=TO (or FROM= to leave it): ${value}`);
  const to = value.slice(at + 1).trim();
  return { from: value.slice(0, at).trim(), to: to || null };
}

export async function runPromotionsList(
  client: Pick<GroovenetClient, "listAlbumPromotions">,
  opts: FriendScopeOptions & { status?: AlbumPromotionStatus; release?: string; json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const status = opts.status ?? "pending";
  const friendId = resolveFriendId(opts);
  const promotions = await client.listAlbumPromotions({
    status,
    ...(friendId === undefined ? {} : { friend_id: friendId }),
    ...(opts.release ? { release_id: opts.release } : {}),
  });
  if (opts.json) io.write(JSON.stringify(promotions, null, 2) + "\n");
  else for (const line of formatPromotions(promotions, status)) io.log(line);
  return 0;
}

export async function runPromotionShow(
  client: Pick<GroovenetClient, "getAlbumPromotion">,
  id: number,
  opts: { json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const detail = await client.getAlbumPromotion(id);
  if (opts.json) io.write(JSON.stringify(detail, null, 2) + "\n");
  else for (const line of formatDetail(detail)) io.log(line);
  return 0;
}

export async function runPromote(
  client: Pick<GroovenetClient, "promoteAlbumPromotion">,
  id: number,
  opts: { pair?: string[]; dryRun?: boolean; json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const response = await client.promoteAlbumPromotion(id, {
    pairs: (opts.pair ?? []).map(parsePair),
    dry_run: Boolean(opts.dryRun),
  });
  if (opts.json) io.write(JSON.stringify(response, null, 2) + "\n");
  else for (const line of formatPromoteResult(response)) io.log(line);
  return 0;
}

export async function runKeep(
  client: Pick<GroovenetClient, "keepAlbumPromotion">,
  id: number,
  opts: { json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const { promotion } = await client.keepAlbumPromotion(id);
  if (opts.json) io.write(JSON.stringify(promotion, null, 2) + "\n");
  else
    io.log(
      `Kept both: ${albumName(promotion.wanted)} stays wanted; #${promotion.id} won't be offered again.`,
    );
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

const STATUSES = ["pending", "promoted", "kept"];

function statusOption(value: string): AlbumPromotionStatus {
  if (!STATUSES.includes(value)) throw new Error(`--status is one of ${STATUSES.join(", ")}`);
  return value as AlbumPromotionStatus;
}

export function addAlbumPromotionCommands(
  albums: Command,
  client: () => GroovenetClient = makeClient,
) {
  const promotions = albums
    .command("promotions")
    .description(
      "Wanted albums you bought as another pressing: list, show the track mapping, promote or keep both",
    );
  promotions
    .command("list", { isDefault: true })
    .description("Pending promotions (or --status promoted|kept)")
    .option("--friend-id <n>", "Library (defaults to config)", boundedIntOption(1))
    .option("--all-friends", "Every library")
    .option("--status <status>", "pending, promoted or kept", statusOption)
    .option("--release <release-id>", "Only promotions for this wanted or owned release")
    .option("--json", "Output JSON")
    .action((opts: Parameters<typeof runPromotionsList>[1]) =>
      action(() => runPromotionsList(client(), opts))(),
    );
  promotions
    .command("show <id>")
    .description("One promotion with its track mapping and unmatched tracks")
    .option("--json", "Output JSON")
    .action((id: string, opts: { json?: boolean }) =>
      action(() => runPromotionShow(client(), boundedIntOption(1)(id), opts))(),
    );
  promotions
    .command("promote <id>")
    .description(
      "Move the wanted album's audio, ratings, plays, notes and playlist entries to the bought " +
        "pressing; the wanted album becomes passed, or is removed when nothing is left",
    )
    .option(
      "--pair <from=to>",
      "Fix a pair by track ID; FROM= leaves FROM unmatched",
      collectOption,
    )
    .option("--dry-run", "Show the mapping these fixes give and move nothing")
    .option("--json", "Output JSON")
    .action((id: string, opts: { pair?: string[]; dryRun?: boolean; json?: boolean }) =>
      action(() => runPromote(client(), boundedIntOption(1)(id), opts))(),
    );
  promotions
    .command("keep <id>")
    .description("Keep both: the wanted album stays wanted and this pair is never offered again")
    .option("--json", "Output JSON")
    .action((id: string, opts: { json?: boolean }) =>
      action(() => runKeep(client(), boundedIntOption(1)(id), opts))(),
    );
}
