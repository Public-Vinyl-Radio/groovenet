import chalk from "chalk";
import type { GroovenetClient } from "@groovenet/client";
import type { AlbumAbout, AlbumAboutBackfillRun, AlbumPressing } from "@groovenet/client";

// `albums about` and `albums about-backfill` (#1331).

export interface AboutIO {
  log(line: string): void;
  write(text: string): void;
}

const consoleIO: AboutIO = {
  log: (line) => console.log(line),
  write: (text) => process.stdout.write(text),
};

const CLASS_LABELS: Record<AlbumAbout["credits"][number]["class"], string> = {
  instrument: "Musicians",
  vocal: "Vocals",
  production: "Production",
  other: "Other credits",
};

/** "1998 reissue of the 1974 original", "Reissue", "1974", or null when there is nothing to say. */
export function pressingLine(p: AlbumPressing | null): string | null {
  if (!p) return null;
  if (p.is_reissue && p.original_year && p.release_year) {
    return `${p.release_year} reissue of the ${p.original_year} original`;
  }
  if (p.is_reissue) {
    const words = p.reissue_format.length ? p.reissue_format.join(", ") : "Reissue";
    return p.release_year ? `${words} · ${p.release_year}` : words;
  }
  if (p.original_year) return `Original release ${p.original_year}`;
  return p.release_year ? `Released ${p.release_year}` : null;
}

/** The facts as plain lines: pressing, credits by class (who played what), companies, notes. */
export function formatAbout(about: AlbumAbout): string[] {
  if (!about.parsed) {
    return [chalk.gray("Not read yet: run `groovenet albums about-backfill`.")];
  }
  const lines: string[] = [];
  const pressing = pressingLine(about.pressing);
  if (pressing) lines.push(chalk.bold(pressing));
  for (const group of about.credits) {
    lines.push("", chalk.cyan(CLASS_LABELS[group.class]));
    for (const person of group.people) {
      const roles = person.roles
        .map((r) => {
          const detail = r.detail ? ` [${r.detail}]` : "";
          const tracks = r.tracks ? chalk.gray(` (${r.tracks.join(", ")})`) : "";
          return `${r.role}${detail}${tracks}`;
        })
        .join(", ");
      const name =
        person.credited_as !== person.name ? `${person.credited_as} (${person.name})` : person.name;
      const link = person.artist ? chalk.gray(` → /artists/${person.artist.slug}`) : "";
      lines.push(`  ${name} — ${roles}${link}`);
    }
  }
  if (about.companies.length) {
    lines.push("", chalk.cyan("Companies"));
    for (const group of about.companies) {
      lines.push(`  ${group.type}: ${group.companies.map((c) => c.name).join(", ")}`);
    }
  }
  if (about.notes) lines.push("", chalk.cyan("Notes"), about.notes.text);
  if (lines.length === 0)
    lines.push(chalk.gray("Discogs has no credits, notes or companies for this release."));
  return lines;
}

export async function runAlbumAbout(
  client: Pick<GroovenetClient, "getAlbumAbout">,
  releaseId: string,
  opts: { friendId: number; json?: boolean },
  io: AboutIO = consoleIO,
): Promise<void> {
  const about = await client.getAlbumAbout(releaseId, opts.friendId);
  if (opts.json) {
    io.write(JSON.stringify(about, null, 2) + "\n");
    return;
  }
  for (const line of formatAbout(about)) io.log(line);
}

export interface AboutBackfillOptions {
  friendId?: number;
  force?: boolean;
  /** commander's `--no-masters` sets this false. */
  masters?: boolean;
  masterLimit?: number;
  wait?: boolean;
  json?: boolean;
  /** Milliseconds between polls. */
  pollInterval?: number;
}

export function aboutSettled(run: AlbumAboutBackfillRun): number {
  return run.parsed + run.unchanged + run.missing_files + run.failed;
}

/** `parsing  120/415` or `masters  12/342`, rewritten in place. */
export function formatAboutProgress(run: AlbumAboutBackfillRun): string {
  if (run.phase === "masters") {
    const m = run.masters;
    return `  master years  ${m.fetched + m.not_found + m.failed}/${m.total}`;
  }
  return `  parsing  ${aboutSettled(run)}/${run.total}`;
}

export function formatAboutReport(run: AlbumAboutBackfillRun): string[] {
  const m = run.masters;
  const masters =
    m.skipped === "no_token"
      ? chalk.yellow("skipped: the server has no Discogs token")
      : m.skipped === "disabled"
        ? chalk.gray("skipped (--no-masters)")
        : `${m.fetched} fetched, ${m.not_found} not found, ${m.failed} failed of ${m.total}`;
  return [
    `  ${[
      chalk.green(`✓ ${run.parsed} parsed`),
      chalk.gray(`⤼ ${run.unchanged} unchanged`),
      run.missing_files > 0
        ? chalk.yellow(`– ${run.missing_files} without a release file`)
        : chalk.gray("– 0 without a release file"),
      run.failed > 0 ? chalk.red(`✗ ${run.failed} failed`) : chalk.gray("✗ 0 failed"),
    ].join("   ")}`,
    `  credits ${run.with_credits}   companies ${run.with_companies}   notes ${run.with_notes}   reissue in format ${run.reissue_format}`,
    `  master years: ${masters}`,
    ...(run.original_years_updated === undefined
      ? []
      : [`  original years: ${run.original_years_updated} updated`]),
  ];
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One `albums about-backfill` run. Returns the exit code: non-zero when anything failed. */
export async function runAlbumAboutBackfill(
  client: Pick<GroovenetClient, "startAlbumAboutBackfill" | "getAlbumAboutBackfillRun">,
  { pollInterval = 1000, ...opts }: AboutBackfillOptions,
  io: AboutIO = consoleIO,
): Promise<number> {
  const started = await client.startAlbumAboutBackfill({
    ...(opts.friendId !== undefined ? { friend_id: opts.friendId } : {}),
    ...(opts.force ? { force: true } : {}),
    ...(opts.masters === false ? { masters: false } : {}),
    ...(opts.masterLimit !== undefined ? { master_limit: opts.masterLimit } : {}),
  });
  if (!opts.json) {
    io.log(chalk.bold("Reading saved Discogs releases") + chalk.gray(` — ${started.total} albums`));
  }
  if (opts.wait === false) {
    if (opts.json) io.write(JSON.stringify(started, null, 2) + "\n");
    else io.log(chalk.gray(`  run ${started.run_id}`));
    return 0;
  }
  const seen = new Set<string>();
  let run = started;
  while (!run.complete) {
    await sleep(pollInterval);
    run = await client.getAlbumAboutBackfillRun(started.run_id);
    if (opts.json) continue;
    for (const failure of run.errors) {
      if (seen.has(failure)) continue;
      seen.add(failure);
      io.log(chalk.red(`  ✗ ${failure}`));
    }
    io.write(`\r${formatAboutProgress(run)}`);
  }
  if (opts.json) {
    io.write(JSON.stringify(run, null, 2) + "\n");
  } else {
    io.write("\r\x1b[2K");
    for (const line of formatAboutReport(run)) io.log(line);
  }
  return run.failed > 0 || run.masters.failed > 0 ? 1 : 0;
}
