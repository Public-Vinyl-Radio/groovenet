import { Command, InvalidArgumentError } from "commander";
import chalk from "chalk";
import type {
  DiscogsCommunity,
  DiscogsDiscographyResponse,
  DiscogsExploreOptions,
  DiscogsExploreSource,
  DiscogsLabelResponse,
  DiscogsLibraryStatus,
  DiscogsMasterResponse,
  DiscogsSearchResponse,
  DiscogsSearchSort,
  GroovenetClient,
} from "@groovenet/client";
import { DISCOGS_SEARCH_SORTS } from "@groovenet/contracts";
import { boundedIntOption, intOption } from "../options.js";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet discogs …` (#1418): explore Discogs beyond the library — an
 * artist's discography, a label's catalogue, a style search, a master — with
 * every result marked owned / wanted / passed. The server caches each answer
 * (`--refresh` asks Discogs again) and needs its Discogs token. Owner profile.
 */

type IO = FingerprintLibraryIO;

/** "12.3k" for a big count, the number otherwise, "-" when Discogs gave none. */
export function compactCount(n: number | null): string {
  if (n === null) return "-";
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0).replace(/\.0$/, "")}k`;
}

export function communityText(c: DiscogsCommunity): string {
  return `have ${compactCount(c.have)} · want ${compactCount(c.want)}`;
}

/** The library marker on a result row: "[owned]", "[wanted]", "[passed]", or nothing. */
export function libraryTag(library: DiscogsLibraryStatus, dismissed?: boolean): string {
  const tags: string[] = [];
  if (library.status === "owned") tags.push(chalk.green("[owned]"));
  if (library.status === "wanted") tags.push(chalk.cyan("[wanted]"));
  if (library.status === "passed") tags.push(chalk.gray("[passed]"));
  if (dismissed) tags.push(chalk.gray("[dismissed]"));
  return tags.join(" ");
}

/** "from cache, fetched 2026-12-01 · 5 pages · more on Discogs (--max-pages)". */
export function sourceLine(source: DiscogsExploreSource): string {
  const parts = [
    `${source.cached ? "from cache, fetched" : "fetched"} ${source.fetched_at.slice(0, 10)}`,
    `${source.pages_fetched} page${source.pages_fetched === 1 ? "" : "s"}`,
  ];
  if (source.total_items !== null) parts.push(`${source.total_items} on Discogs`);
  if (source.truncated) parts.push(chalk.yellow("truncated: more pages exist (--max-pages)"));
  return chalk.gray(parts.join(" · "));
}

function hiddenLine(hidden: { formats: number; owned: number; years?: number }): string | null {
  const parts = [
    hidden.formats ? `${hidden.formats} not albums (--all-formats)` : null,
    hidden.owned ? `${hidden.owned} owned` : null,
    hidden.years ? `${hidden.years} outside the years` : null,
  ].filter(Boolean);
  return parts.length > 0 ? chalk.gray(`Hidden: ${parts.join(", ")}`) : null;
}

const row = (...cells: (string | null | undefined)[]) =>
  `  ${cells.filter((c) => c !== null && c !== undefined && c !== "").join("  ")}`;

const yearText = (year: number | null) => (year === null ? "----" : String(year));

export function formatDiscography(r: DiscogsDiscographyResponse): string[] {
  const counts = r.artist.library;
  const lines = [
    chalk.bold(`${r.artist.name ?? `Artist ${r.artist.id}`} (Discogs artist ${r.artist.id})`),
    chalk.gray(
      `In your library: ${counts.owned} owned, ${counts.wanted} wanted, ${counts.passed} passed`,
    ),
  ];
  if (r.items.length === 0) lines.push("  No releases to show.");
  for (const i of r.items) {
    lines.push(
      row(
        yearText(i.year),
        i.title,
        chalk.gray(`${i.kind} ${i.id}`),
        i.format ? chalk.gray(i.format) : null,
        chalk.gray(communityText(i.community)),
        libraryTag(i.library, i.dismissed),
      ),
    );
  }
  const hidden = hiddenLine(r.hidden);
  if (hidden) lines.push(hidden);
  lines.push(sourceLine(r.source));
  return lines;
}

export function formatLabel(r: DiscogsLabelResponse): string[] {
  const lines = [chalk.bold(`${r.label.name ?? "Label"} (Discogs label ${r.label.id})`)];
  if (r.items.length === 0) lines.push("  No releases to show.");
  for (const i of r.items) {
    const pressings = i.releases.length > 1 ? `${i.releases.length} releases` : null;
    lines.push(
      row(
        yearText(i.year),
        i.artist ? `${i.artist} – ${i.title}` : i.title,
        chalk.gray(`${i.kind} ${i.id}`),
        i.catno ? chalk.gray(i.catno) : null,
        pressings ? chalk.gray(pressings) : null,
        libraryTag(i.library, i.dismissed),
      ),
    );
  }
  const hidden = hiddenLine(r.hidden);
  if (hidden) lines.push(hidden);
  lines.push(sourceLine(r.source));
  return lines;
}

export function formatSearch(r: DiscogsSearchResponse): string[] {
  const q = r.query;
  const what = [
    q.style && `style ${q.style}`,
    q.genre && `genre ${q.genre}`,
    q.country && `from ${q.country}`,
    q.year_from !== null || q.year_to !== null ? `${q.year_from ?? "…"}–${q.year_to ?? "…"}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const lines = [chalk.bold(`Discogs masters: ${what} (sorted by ${q.sort})`)];
  if (r.items.length === 0) lines.push("  No masters to show.");
  for (const i of r.items) {
    lines.push(
      row(
        yearText(i.year),
        i.artist ? `${i.artist} – ${i.title}` : i.title,
        chalk.gray(`master ${i.master_id}`),
        i.styles.length > 0 ? chalk.gray(i.styles.join(", ")) : null,
        chalk.gray(communityText(i.community)),
        libraryTag(i.library, i.dismissed),
      ),
    );
  }
  const hidden = hiddenLine(r.hidden);
  if (hidden) lines.push(hidden);
  lines.push(sourceLine(r.source));
  return lines;
}

export function formatMaster(m: DiscogsMasterResponse): string[] {
  const lines = [
    `${chalk.bold(`${m.artist} – ${m.title}`)} ${libraryTag(m.library, m.dismissed)}`.trimEnd(),
    `  Master ${m.master_id}${m.year ? ` · ${m.year}` : ""}${m.main_release_id ? ` · main release ${m.main_release_id}` : ""}`,
  ];
  if (m.genres.length > 0 || m.styles.length > 0) {
    lines.push(`  ${[...m.genres, ...m.styles].join(", ")}`);
  }
  const counts =
    m.community.have !== null || m.community.want !== null
      ? `${communityText(m.community)}${m.community.seen_at ? ` (seen ${m.community.seen_at.slice(0, 10)})` : ""}`
      : "community counts not seen yet (a search or discography listing brings them)";
  lines.push(chalk.gray(`  ${counts}`));
  for (const a of m.artists) {
    if (a.id && a.library) {
      const { owned, wanted } = a.library;
      lines.push(chalk.gray(`  ${a.name}: ${owned} owned, ${wanted} wanted in your library`));
    }
  }
  if (m.tracklist.length > 0) {
    lines.push(chalk.bold("Tracklist"));
    for (const t of m.tracklist) {
      lines.push(
        t.type === "heading"
          ? `  ${chalk.underline(t.title)}`
          : row(t.position || "-", t.title, t.duration ? chalk.gray(t.duration) : null),
      );
    }
  }
  if (m.versions) {
    lines.push(chalk.bold(`Vinyl pressings (${m.versions.length})`));
    for (const v of m.versions) {
      lines.push(
        row(
          String(v.release_id),
          [v.released?.slice(0, 4), v.label, v.country, v.format].filter(Boolean).join(" · "),
          libraryTag(v.library),
        ),
      );
    }
  }
  lines.push(
    chalk.gray(
      `${m.source.cached ? "from cache, fetched" : "fetched"} ${m.source.fetched_at.slice(0, 10)}`,
    ),
  );
  return lines;
}

export interface DiscogsListingFlags {
  allFormats?: boolean;
  hideOwned?: boolean;
  refresh?: boolean;
  maxPages?: number;
  json?: boolean;
}

export function exploreOptions(flags: DiscogsListingFlags): DiscogsExploreOptions {
  return {
    ...(flags.allFormats ? { formats: "all" as const } : {}),
    ...(flags.hideOwned ? { includeOwned: false } : {}),
    ...(flags.refresh ? { refresh: true } : {}),
    ...(flags.maxPages !== undefined ? { maxPages: flags.maxPages } : {}),
  };
}

function print(io: IO, json: boolean | undefined, data: unknown, lines: () => string[]) {
  if (json) io.write(JSON.stringify(data, null, 2) + "\n");
  else for (const line of lines()) io.log(line);
}

export async function runDiscography(
  client: Pick<GroovenetClient, "getDiscogsDiscography">,
  artist: string,
  flags: DiscogsListingFlags,
  io: IO = consoleIO,
): Promise<void> {
  const result = await client.getDiscogsDiscography(artist, exploreOptions(flags));
  print(io, flags.json, result, () => formatDiscography(result));
}

export async function runLabel(
  client: Pick<GroovenetClient, "getDiscogsLabelReleases">,
  label: string,
  flags: DiscogsListingFlags,
  io: IO = consoleIO,
): Promise<void> {
  const result = await client.getDiscogsLabelReleases(label, exploreOptions(flags));
  print(io, flags.json, result, () => formatLabel(result));
}

export interface DiscogsSearchFlags extends DiscogsListingFlags {
  style?: string;
  genre?: string;
  yearFrom?: number;
  yearTo?: number;
  year?: number;
  country?: string;
  sort?: DiscogsSearchSort;
}

export async function runSearch(
  client: Pick<GroovenetClient, "searchDiscogs">,
  flags: DiscogsSearchFlags,
  io: IO = consoleIO,
): Promise<void> {
  if (!flags.style && !flags.genre) throw new Error("Give --style or --genre");
  const result = await client.searchDiscogs(
    {
      ...(flags.style ? { style: flags.style } : {}),
      ...(flags.genre ? { genre: flags.genre } : {}),
      ...((flags.yearFrom ?? flags.year) !== undefined
        ? { year_from: flags.yearFrom ?? flags.year }
        : {}),
      ...((flags.yearTo ?? flags.year) !== undefined
        ? { year_to: flags.yearTo ?? flags.year }
        : {}),
      ...(flags.country ? { country: flags.country } : {}),
      ...(flags.sort ? { sort: flags.sort } : {}),
    },
    exploreOptions(flags),
  );
  print(io, flags.json, result, () => formatSearch(result));
}

export async function runMaster(
  client: Pick<GroovenetClient, "getDiscogsMaster">,
  masterId: string,
  flags: { versions?: boolean; refresh?: boolean; json?: boolean },
  io: IO = consoleIO,
): Promise<void> {
  if (!/^\d+$/.test(masterId.trim())) throw new Error(`"${masterId}" is not a Discogs master ID`);
  const result = await client.getDiscogsMaster(masterId.trim(), {
    ...(flags.versions ? { includeVersions: true } : {}),
    ...(flags.refresh ? { refresh: true } : {}),
  });
  print(io, flags.json, result, () => formatMaster(result));
}

export function sortOption(value: string): DiscogsSearchSort {
  if (!(DISCOGS_SEARCH_SORTS as readonly string[]).includes(value)) {
    throw new InvalidArgumentError(`expected one of: ${DISCOGS_SEARCH_SORTS.join(", ")}`);
  }
  return value as DiscogsSearchSort;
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

function listingOptions(command: Command): Command {
  return command
    .option("--all-formats", "Also show compilations, singles, EPs and promos")
    .option("--hide-owned", "Hide what your library already owns")
    .option("--refresh", "Ask Discogs again instead of the server's cache")
    .option("--max-pages <n>", "Pages of 100 to fetch at most (default 5)", boundedIntOption(1))
    .option("--json", "Output JSON");
}

export function addDiscogsCommands(program: Command, client: () => GroovenetClient = makeClient) {
  const discogs = program
    .command("discogs")
    .description(
      "Explore Discogs beyond your library: discographies, label catalogues, style searches " +
        "and masters, each marked owned / wanted / passed (server needs a Discogs token)",
    );

  listingOptions(
    discogs
      .command("discography <artist>")
      .description("An artist's albums on Discogs (<artist>: library slug or Discogs artist ID)"),
  ).action(
    action((artist: string, flags: DiscogsListingFlags) => runDiscography(client(), artist, flags)),
  );

  listingOptions(
    discogs
      .command("label <label>")
      .description(
        "A label's catalogue on Discogs (<label>: Discogs label ID, or a label name or slug from your library)",
      ),
  ).action(action((label: string, flags: DiscogsListingFlags) => runLabel(client(), label, flags)));

  listingOptions(
    discogs
      .command("search")
      .description("Discogs masters by style and/or genre")
      .option("--style <name>", 'Discogs style, e.g. "Afrobeat"')
      .option("--genre <name>", 'Discogs genre, e.g. "Funk / Soul"')
      .option("--year <n>", "One year", intOption)
      .option("--year-from <n>", "Earliest year", intOption)
      .option("--year-to <n>", "Latest year", intOption)
      .option("--country <name>", 'Country, e.g. "Nigeria"')
      .option(
        "--sort <order>",
        `${DISCOGS_SEARCH_SORTS.join(", ")} (default relevance)`,
        sortOption,
      ),
  ).action(action((flags: DiscogsSearchFlags) => runSearch(client(), flags)));

  discogs
    .command("master <id>")
    .description("A Discogs master: styles, tracklist, year, community counts")
    .option("--versions", "Also list its vinyl pressings, marked against your library")
    .option("--refresh", "Ask Discogs again instead of the server's cache")
    .option("--json", "Output JSON")
    .action(
      action((id: string, flags: { versions?: boolean; refresh?: boolean; json?: boolean }) =>
        runMaster(client(), id, flags),
      ),
    );
}
