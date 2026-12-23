import { Command } from "commander";
import { GroovenetClient, loadConfig } from "@groovenet/client";
import type { Album, AlbumOwnership } from "@groovenet/client";
import Table from "cli-table3";
import chalk from "chalk";
import { albumYears, printJson, printSuccess, printError, printTracks } from "../output.js";
import { collectOption, intOption, ownershipOption } from "../options.js";
import { readlineAsk, type Ask } from "./setsReview.js";
import { runAlbumAbout, runAlbumAboutBackfill } from "./albumsAbout.js";
import { marketCell, runAlbumMarket } from "./albumsMarket.js";
import { addAlbumContextCommands } from "./albumsContext.js";
import { addAlbumFactsCommands } from "./albumsFacts.js";
import { addAlbumPromotionCommands } from "./albumsPromotions.js";
import { addAlbumWantlistCommands } from "./albumsWantlist.js";
import { addAlbumsOfTheDayCommand } from "./albumsOfTheDay.js";

function makeClient(): GroovenetClient {
  const cfg = loadConfig();
  return new GroovenetClient({
    baseUrl: cfg.api_base,
    apiKey: cfg.api_key,
    caCert: cfg.ca_cert,
    clientName: "cli",
  });
}

function defaultFriendId(): number {
  return loadConfig().default_friend_id;
}

function printAlbums(albums: Album[], json: boolean): void {
  if (json) {
    printJson(albums);
    return;
  }
  if (albums.length === 0) {
    console.log(chalk.yellow("No albums found."));
    return;
  }
  // Discogs prices (#1396) only for lists that have some: wanted albums in a library that tracks them.
  const showPrice = albums.some((a) => a.market != null);
  const table = new Table({
    head: [
      chalk.cyan("Release ID"),
      chalk.cyan("Title"),
      chalk.cyan("Artist"),
      chalk.cyan("Year"),
      chalk.cyan("Pressing"),
      chalk.cyan("Tracks"),
      chalk.cyan("Rating"),
      chalk.cyan("Ownership"),
      ...(showPrice ? [chalk.cyan("Price")] : []),
    ],
    colWidths: [12, 32, 22, 6, 10, 7, 7, 11, ...(showPrice ? [34] : [])],
    wordWrap: true,
  });
  for (const a of albums) {
    // The original year (#1338); the pressing only when it differs.
    const { year, pressing } = albumYears(a);
    table.push([
      a.release_id,
      a.title,
      a.artist,
      year ?? "-",
      pressing ?? "",
      a.track_count,
      a.album_rating != null ? `★${a.album_rating}` : "-",
      a.ownership ?? "",
      ...(showPrice ? [marketCell(a.market)] : []),
    ]);
  }
  console.log(table.toString());
}

export interface DeleteAlbumOptions {
  friendId?: number;
  yes?: boolean;
}

/**
 * `albums delete`: permanently removes an album and its tracks. Asks first
 * unless `--yes`, and refuses to guess without a terminal to ask on.
 */
export async function runDeleteAlbum(
  client: Pick<GroovenetClient, "deleteAlbum">,
  releaseId: string,
  opts: DeleteAlbumOptions,
  isTTY: boolean,
  ask: Ask = readlineAsk(),
): Promise<void> {
  const friendId = opts.friendId ?? defaultFriendId();
  if (!opts.yes) {
    if (!isTTY) {
      throw new Error("Deleting an album is permanent: pass --yes to delete without a terminal.");
    }
    const raw = await ask(
      `Permanently delete album ${releaseId} and its tracks? If it came from Discogs, the next full ` +
        `sync will re-add it unless you also remove it from your Discogs collection. [y/N] `,
    );
    const answer = raw.trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") {
      console.log(chalk.gray("Not deleted."));
      return;
    }
  }
  await client.deleteAlbum(releaseId, friendId);
  printSuccess(`✓ Deleted album ${releaseId}.`);
}

export function addAlbumsCommands(program: Command): void {
  const albums = program.command("albums").description("Browse and manage albums");

  albums
    .command("list")
    .description("Search/list albums")
    .argument("[query]", "Search query", "")
    .option(
      "--sort <s>",
      "Sort (created_at:desc, date_added:desc, year:desc, year:asc, title:asc, album_rating:desc, " +
        "lowest_price:asc, num_for_sale:desc); year sorts by the original year, else the pressing " +
        "year; the price sorts apply to wanted albums in a library that tracks Discogs prices",
      "created_at:desc",
    )
    .option(
      "--year-min <year>",
      "Earliest original year, inclusive (else the pressing year)",
      intOption,
    )
    .option(
      "--year-max <year>",
      "Latest original year, inclusive (else the pressing year)",
      intOption,
    )
    .option("--limit <n>", "Number of results", intOption, 20)
    .option("--offset <n>", "Offset", intOption, 0)
    .option("--friend-id <n>", "Friend ID", intOption)
    .option(
      "--genre <genre>",
      "Genre slug or name, including its subgenres; repeat for several (any of them)",
      collectOption,
    )
    .option(
      "--ownership <list>",
      "Comma list of owned, wanted (on your Discogs wantlist) and passed; default owned,wanted",
      ownershipOption,
    )
    .option("--json", "Output as JSON")
    .action(
      async (
        query: string,
        opts: {
          sort: string;
          limit: number;
          offset: number;
          friendId?: number;
          genre?: string[];
          yearMin?: number;
          yearMax?: number;
          ownership?: AlbumOwnership[];
          json?: boolean;
        },
      ) => {
        try {
          const client = makeClient();
          const result = await client.searchAlbums({
            year_min: opts.yearMin,
            year_max: opts.yearMax,
            q: query,
            sort: opts.sort,
            limit: opts.limit,
            offset: opts.offset,
            friend_id: opts.friendId,
            genre: opts.genre,
            ownership: opts.ownership,
          });
          if (opts.json) {
            printJson(result);
          } else {
            console.log(
              `Found ${result.hits.length} album(s)` +
                (result.estimatedTotalHits > result.hits.length
                  ? ` (${result.estimatedTotalHits} total)`
                  : ""),
            );
            printAlbums(result.hits, false);
          }
        } catch (err: unknown) {
          printError(err instanceof Error ? err.message : String(err));
          process.exit(1);
        }
      },
    );

  albums
    .command("show <release-id>")
    .description("Show album details and track list")
    .option("--friend-id <n>", "Friend ID", intOption)
    .option("--json", "Output as JSON")
    .action(async (releaseId: string, opts: { friendId?: number; json?: boolean }) => {
      try {
        const client = makeClient();
        const friendId = opts.friendId ?? defaultFriendId();
        const detail = await client.getAlbum(releaseId, friendId);
        if (opts.json) {
          printJson(detail);
          return;
        }
        const a = detail.album;
        console.log(chalk.bold(a.title) + chalk.gray(` — ${a.artist}`));
        // Wanted or passed (#1384): on, or taken off, the Discogs wantlist.
        if (a.ownership) console.log(`Ownership: ${a.ownership}`);
        const { year, pressing } = albumYears(a);
        if (year) {
          const manual = a.original_year_source === "manual" ? " (set by hand)" : "";
          const suffix = pressing ? ` · this pressing ${pressing}` : "";
          console.log(chalk.gray(`Year: ${year}${manual}${suffix}`));
        }
        if (a.genres?.length) console.log(chalk.gray(`Genres: ${a.genres.join(", ")}`));
        if (a.styles?.length) console.log(chalk.gray(`Styles: ${a.styles.join(", ")}`));
        if (a.album_rating != null) console.log(`Rating: ★${a.album_rating}/5`);
        if (a.album_notes) console.log(`Notes: ${a.album_notes}`);
        if (a.condition) console.log(`Condition: ${a.condition}`);
        if (a.purchase_price != null) console.log(`Purchase price: $${a.purchase_price}`);
        if (a.library_identifier) console.log(`Library ID: ${a.library_identifier}`);
        console.log();
        console.log(`Tracks (${detail.tracks.length}):`);
        printTracks(detail.tracks, false);
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  albums
    .command("about <release-id>")
    .description(
      "About this record: credits by role, original year vs. this pressing, notes and companies",
    )
    .option("--friend-id <n>", "Friend ID", intOption)
    .option("--json", "Output as JSON")
    .action(async (releaseId: string, opts: { friendId?: number; json?: boolean }) => {
      try {
        await runAlbumAbout(makeClient(), releaseId, {
          friendId: opts.friendId ?? defaultFriendId(),
          json: opts.json,
        });
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  albums
    .command("market <release-id>")
    .description(
      "Where to buy a wanted album: Discogs prices for this pressing and the cheapest other " +
        "vinyl pressing, and the unofficial Bandcamp lookup when the library has it on " +
        "(stored; --refresh asks for new ones)",
    )
    .option("--friend-id <n>", "Friend ID", intOption)
    .option("--refresh", "Refresh from Discogs and Bandcamp now and wait for the result")
    .option("--json", "Output as JSON")
    .action(
      async (releaseId: string, opts: { friendId?: number; refresh?: boolean; json?: boolean }) => {
        try {
          await runAlbumMarket(makeClient(), releaseId, {
            friendId: opts.friendId ?? defaultFriendId(),
            refresh: opts.refresh,
            json: opts.json,
          });
        } catch (err: unknown) {
          printError(err instanceof Error ? err.message : String(err));
          process.exit(1);
        }
      },
    );

  albums
    .command("about-backfill")
    .description(
      "Parse every saved Discogs release into album facts, then fetch missing master years " +
        "(about one Discogs request a second; skipped without a server token), then recompute " +
        "every album's original year from the stored master years (--no-masters: no Discogs calls)",
    )
    .option("--friend-id <n>", "Only this library", intOption)
    .option("--force", "Rewrite albums whose facts are unchanged")
    .option("--no-masters", "Skip the master-year step (no Discogs calls at all)")
    .option("--master-limit <n>", "Fetch at most this many master years", intOption)
    .option("--no-wait", "Start the run and return its id")
    .option("--json", "Output as JSON")
    .action(
      async (opts: {
        friendId?: number;
        force?: boolean;
        masters?: boolean;
        masterLimit?: number;
        wait?: boolean;
        json?: boolean;
      }) => {
        try {
          process.exitCode = await runAlbumAboutBackfill(makeClient(), opts);
        } catch (err: unknown) {
          printError(err instanceof Error ? err.message : String(err));
          process.exit(1);
        }
      },
    );

  addAlbumContextCommands(albums);
  addAlbumFactsCommands(albums);
  addAlbumPromotionCommands(albums);
  addAlbumWantlistCommands(albums);
  addAlbumsOfTheDayCommand(albums);

  albums
    .command("update <release-id>")
    .description("Update album metadata")
    .option("--friend-id <n>", "Friend ID", intOption)
    .option("--rating <n>", "Album rating (0-5)", parseFloat)
    .option("--notes <text>", "Album notes")
    .option("--price <n>", "Purchase price", parseFloat)
    .option("--condition <s>", "Condition (e.g. VG+, NM)")
    .option("--library-id <s>", "Library identifier (e.g. LP001)")
    .action(
      async (
        releaseId: string,
        opts: {
          friendId?: number;
          rating?: number;
          notes?: string;
          price?: number;
          condition?: string;
          libraryId?: string;
        },
      ) => {
        try {
          const client = makeClient();
          const friendId = opts.friendId ?? defaultFriendId();
          const updates: Record<string, string | number | null> = {};
          if (opts.rating != null) updates.album_rating = opts.rating;
          if (opts.notes != null) updates.album_notes = opts.notes;
          if (opts.price != null) updates.purchase_price = opts.price;
          if (opts.condition != null) updates.condition = opts.condition;
          if (opts.libraryId != null) updates.library_identifier = opts.libraryId;

          if (Object.keys(updates).length === 0) {
            printError(
              "No fields to update. Use --rating, --notes, --price, --condition, or --library-id.",
            );
            process.exit(2);
          }

          await client.updateAlbum(releaseId, friendId, updates);
          printSuccess("✓ Album updated.");
        } catch (err: unknown) {
          printError(err instanceof Error ? err.message : String(err));
          process.exit(1);
        }
      },
    );

  albums
    .command("download <release-id>")
    .description("Queue all missing tracks in an album for download")
    .option("--friend-id <n>", "Friend ID", intOption)
    .action(async (releaseId: string, opts: { friendId?: number }) => {
      try {
        const client = makeClient();
        const friendId = opts.friendId ?? defaultFriendId();
        const result = await client.downloadAlbum(releaseId, friendId);
        if (result.tracksQueued === 0) {
          console.log("No tracks need downloading (all already have audio files).");
        } else {
          printSuccess(`✓ Queued ${result.tracksQueued} track(s) for download.`);
        }
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });

  albums
    .command("delete <release-id>")
    .description("Permanently delete an album and its tracks")
    .option("--friend-id <n>", "Friend ID", intOption)
    .option("--yes", "Delete without asking")
    .action(async (releaseId: string, opts: { friendId?: number; yes?: boolean }) => {
      try {
        await runDeleteAlbum(makeClient(), releaseId, opts, Boolean(process.stdin.isTTY));
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });
}
