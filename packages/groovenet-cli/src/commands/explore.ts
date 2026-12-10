import { Command, InvalidArgumentError } from "commander";
import chalk from "chalk";
import type {
  ExplorationEvent,
  ExplorationEventInput,
  ExplorationKind,
  ExplorationTopicSummary,
  ExplorePick,
  ExploreResponse,
  GroovenetClient,
} from "@groovenet/client";
import { EXPLORATION_KINDS } from "@groovenet/contracts";
import { boundedIntOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet explore` (#1437): the exploration log. `log` records a step of a
 * dig (a pass, a "not interested", a note); `history` reads it back; `topics`
 * says what has been explored. Wants and unwants are logged by
 * `groovenet albums want|unwant --topic` themselves. `genre` (#1438) lists the
 * Explore picks for a genre or a Discogs style, ranked by your taste there.
 */

type IO = FingerprintLibraryIO;

export function kindOption(value: string): ExplorationKind {
  if (!(EXPLORATION_KINDS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`expected one of: ${EXPLORATION_KINDS.join(", ")}`);
  }
  return value as ExplorationKind;
}

export function kindsOption(value: string): ExplorationKind[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map(kindOption);
}

export function idOption(value: string): number {
  if (!/^[1-9]\d{0,15}$/.test(value.trim())) {
    throw new InvalidArgumentError("expected a Discogs ID (digits)");
  }
  return Number(value.trim());
}

/** `7d`, `12h`, a date (`2026-12-01`) or an ISO time, as an ISO time. */
export function sinceOption(value: string, now: () => Date = () => new Date()): string {
  const text = value.trim();
  const relative = /^(\d+)([dh])$/.exec(text);
  if (relative) {
    const ms = Number(relative[1]) * (relative[2] === "d" ? 86_400_000 : 3_600_000);
    return new Date(now().getTime() - ms).toISOString();
  }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00Z` : text;
  const parsed = Date.parse(date);
  if (Number.isNaN(parsed) || !/^\d{4}-\d{2}-\d{2}/.test(text)) {
    throw new InvalidArgumentError("expected 7d, 12h, a date (2026-12-01) or an ISO time");
  }
  return new Date(parsed).toISOString();
}

export function subjectText(e: {
  discogs_master_id?: number | null;
  discogs_release_id?: number | null;
  discogs_artist_id?: number | null;
  discogs_label_id?: number | null;
}): string {
  return [
    e.discogs_master_id ? `master ${e.discogs_master_id}` : null,
    e.discogs_release_id ? `release ${e.discogs_release_id}` : null,
    e.discogs_artist_id ? `artist ${e.discogs_artist_id}` : null,
    e.discogs_label_id ? `label ${e.discogs_label_id}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const KIND_COLOUR: Partial<Record<ExplorationKind, (s: string) => string>> = {
  wanted: chalk.green,
  passed: chalk.yellow,
  not_interested: chalk.red,
  unwanted: chalk.yellow,
};

export function formatEvent(e: ExplorationEvent): string {
  const when = e.created_at.slice(0, 16).replace("T", " ");
  const kind = (KIND_COLOUR[e.kind] ?? ((s: string) => s))(e.kind.padEnd(14));
  const note = typeof e.evidence?.note === "string" ? `  "${e.evidence.note}"` : "";
  const topic = e.topic ? chalk.cyan(` [${e.topic}]`) : "";
  return `${chalk.dim(when)}  ${kind} ${subjectText(e) || "—"}${topic} ${chalk.dim(e.source)}${note}`;
}

export function formatHistory(events: ExplorationEvent[]): string[] {
  return events.length === 0 ? ["Nothing logged yet."] : events.map(formatEvent);
}

export function formatTopics(topics: ExplorationTopicSummary[]): string[] {
  if (topics.length === 0) return ["No topics explored yet."];
  return topics.map((t) => {
    const counts = Object.entries(t.counts)
      .map(([kind, n]) => `${n} ${kind}`)
      .join(", ");
    return `${chalk.bold(t.topic)}  ${counts}  ${chalk.dim(`last ${t.last_at.slice(0, 10)}`)}`;
  });
}

export interface ExploreLogFlags {
  topic?: string;
  master?: number;
  release?: number;
  artist?: number;
  label?: number;
  note?: string;
  json?: boolean;
}

/** One event from the flags; the server refuses an action with no Discogs id. */
export function eventFromFlags(
  kind: ExplorationKind,
  flags: ExploreLogFlags,
): ExplorationEventInput {
  const event: ExplorationEventInput = {
    kind,
    ...(flags.topic ? { topic: flags.topic } : {}),
    ...(flags.master ? { discogs_master_id: flags.master } : {}),
    ...(flags.release ? { discogs_release_id: flags.release } : {}),
    ...(flags.artist ? { discogs_artist_id: flags.artist } : {}),
    ...(flags.label ? { discogs_label_id: flags.label } : {}),
    ...(flags.note ? { note: flags.note } : {}),
  };
  if (kind !== "note" && !subjectText(event)) {
    throw new Error("Give --master, --release, --artist or --label");
  }
  if (kind === "note" && !flags.note) throw new Error("A note needs --note <text>");
  return event;
}

export async function runLog(
  client: Pick<GroovenetClient, "logExplorations">,
  kind: ExplorationKind,
  flags: ExploreLogFlags,
  io: IO = consoleIO,
): Promise<void> {
  const event = eventFromFlags(kind, flags);
  const result = await client.logExplorations([event]);
  if (flags.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else io.log(`Logged ${kind}${subjectText(event) ? ` for ${subjectText(event)}` : ""}.`);
}

export interface ExploreHistoryFlags {
  topic?: string;
  kind?: ExplorationKind[];
  since?: string;
  limit?: number;
  json?: boolean;
}

export async function runHistory(
  client: Pick<GroovenetClient, "getExplorations">,
  flags: ExploreHistoryFlags,
  io: IO = consoleIO,
): Promise<void> {
  const result = await client.getExplorations({
    ...(flags.topic ? { topic: flags.topic } : {}),
    ...(flags.kind?.length ? { kind: flags.kind } : {}),
    ...(flags.since ? { since: flags.since } : {}),
    ...(flags.limit !== undefined ? { limit: flags.limit } : {}),
  });
  if (flags.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatHistory(result.events)) io.log(line);
}

export async function runTopics(
  client: Pick<GroovenetClient, "getExplorationTopics">,
  flags: { json?: boolean },
  io: IO = consoleIO,
): Promise<void> {
  const result = await client.getExplorationTopics();
  if (flags.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatTopics(result.topics)) io.log(line);
}

// ─── explore genre (#1438) ────────────────────────────────────────────────────

const KIND_LABEL: Record<ExplorePick["kind"], string> = {
  artist: "Artist you like",
  label: "Label",
  people: "People",
  scene: "Scene",
};

export function formatPick(p: ExplorePick, index: number): string[] {
  const year = p.year ? ` (${p.year})` : "";
  const styles = p.styles.length > 0 ? chalk.dim(`  ${p.styles.slice(0, 3).join(", ")}`) : "";
  return [
    `${String(index).padStart(3)}. ${chalk.bold(p.artist)} — ${p.title}${year}  ${chalk.cyan(
      `[${KIND_LABEL[p.kind]}]`,
    )}  ${chalk.dim(`score ${p.score.toFixed(2)}`)}${styles}`,
    `     ${p.reason}`,
    `     ${chalk.dim(p.discogs_url)}`,
  ];
}

const EMPTY: Record<Exclude<ExploreResponse["state"], "ready">, string> = {
  not_built: "Nothing built yet: run again with --refresh.",
  no_style: "Explore needs a Discogs style for this genre. Try --style <Discogs style>.",
  no_taste: "Own or rate a few records in this genre first.",
};

export function formatExplore(r: ExploreResponse): string[] {
  const lines = [`${chalk.bold(r.topic)}  ${chalk.dim(r.styles.join(", "))}`];
  if (r.build) {
    const skipped = Object.entries(r.build.skipped)
      .filter(([, n]) => n > 0)
      .map(([kind, n]) => `${n} ${kind}`)
      .join(", ");
    lines.push(
      chalk.dim(
        `Built ${r.build.built_at?.slice(0, 16).replace("T", " ") ?? "—"} · ${r.build.requests}/${r.build.request_cap} Discogs requests` +
          (skipped ? ` · left for the next refresh: ${skipped}` : ""),
      ),
    );
  }
  if (r.state !== "ready") return [...lines, EMPTY[r.state]];
  if (r.picks.length === 0)
    return [...lines, "No picks left: everything was wanted, owned or passed."];
  r.picks.forEach((p, i) => lines.push(...formatPick(p, r.offset + i + 1)));
  if (r.has_more)
    lines.push(
      chalk.dim(
        `${r.total - r.offset - r.picks.length} more: --offset ${r.offset + r.picks.length}`,
      ),
    );
  return lines;
}

export interface ExploreGenreFlags {
  style?: boolean;
  refresh?: boolean;
  limit?: number;
  offset?: number;
  json?: boolean;
}

export async function runExploreGenre(
  client: Pick<GroovenetClient, "exploreGenre">,
  name: string,
  flags: ExploreGenreFlags,
  io: IO = consoleIO,
): Promise<void> {
  const result = await client.exploreGenre(flags.style ? { style: name } : { genre: name }, {
    ...(flags.refresh ? { refresh: true } : {}),
    ...(flags.limit !== undefined ? { limit: flags.limit } : {}),
    ...(flags.offset !== undefined ? { offset: flags.offset } : {}),
  });
  if (flags.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatExplore(result)) io.log(line);
}

const action =
  <A extends unknown[]>(run: (...args: A) => Promise<void>) =>
  async (...args: A): Promise<void> => {
    try {
      await run(...args);
    } catch (error) {
      printError(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  };

export function addExploreCommands(program: Command, client: () => GroovenetClient = makeClient) {
  const explore = program
    .command("explore")
    .description(
      "The exploration log: what you were shown, passed, wanted or noted while digging, per profile",
    );

  explore
    .command("log <kind>")
    .description(
      `Log a step of a dig (owner profile). <kind>: ${EXPLORATION_KINDS.join(", ")}. ` +
        "Every kind but note needs a Discogs ID",
    )
    .option("--topic <name>", 'The dig, e.g. "Afrobeat"')
    .option("--master <id>", "Discogs master ID", idOption)
    .option("--release <id>", "Discogs release ID", idOption)
    .option("--artist <id>", "Discogs artist ID", idOption)
    .option("--label <id>", "Discogs label ID", idOption)
    .option("--note <text>", "Free text (required for note)")
    .option("--json", "Output JSON")
    .action(
      action((kind: string, flags: ExploreLogFlags) => runLog(client(), kindOption(kind), flags)),
    );

  explore
    .command("history")
    .description("Recent exploration events, newest first")
    .option("--topic <name>", "Only this dig")
    .option("--kind <kinds>", "Only these kinds, comma-separated", kindsOption)
    .option("--since <when>", "7d, 12h, a date or an ISO time", (v: string) => sinceOption(v))
    .option("--limit <n>", "At most this many (default 50, max 500)", boundedIntOption(1))
    .option("--json", "Output JSON")
    .action(action((flags: ExploreHistoryFlags) => runHistory(client(), flags)));

  explore
    .command("genre <genre>")
    .description(
      "Albums you don't have, by artists you like or new artists linked to records you love, " +
        "ranked by your taste in a genre (slug or id). Builds on first use or with --refresh " +
        "(Discogs requests capped and cached); logs the picks shown (owner profile)",
    )
    .option("--style", '<genre> is a Discogs style ("Afrobeat"), not a taxonomy genre')
    .option("--refresh", "Rebuild from Discogs (cached data is re-used)")
    .option("--limit <n>", "Picks to show (default 24, max 100)", boundedIntOption(1))
    .option("--offset <n>", "Picks to skip", boundedIntOption(0))
    .option("--json", "Output JSON")
    .action(
      action((name: string, flags: ExploreGenreFlags) => runExploreGenre(client(), name, flags)),
    );

  explore
    .command("topics")
    .description("Each topic you explored, with counts by kind and last activity")
    .option("--json", "Output JSON")
    .action(action((flags: { json?: boolean }) => runTopics(client(), flags)));
}
