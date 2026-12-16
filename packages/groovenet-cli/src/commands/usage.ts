import { Command, InvalidArgumentError } from "commander";
import { GroovenetClient } from "@groovenet/client";
import type { UsageResponse, UsageRow } from "@groovenet/client";
import chalk from "chalk";
import { printError } from "../output.js";
import { makeClient } from "./fingerprintLibrary.js";
import { consoleIO, type SystemIO } from "./system.js";

export const USAGE_BY = ["provider", "op", "source"] as const;
export type UsageBy = (typeof USAGE_BY)[number];

export interface UsageOptions {
  since?: string;
  by?: UsageBy;
  ai?: boolean;
  json?: boolean;
}

const HOUR_MS = 3_600_000;

/** `24h`, `7d`, `30d` (any whole number of hours or days) as milliseconds. */
export function parseSince(value: string): number {
  const match = /^(\d+)([hd])$/.exec(value);
  const amount = match ? Number(match[1]) : 0;
  if (!match || amount <= 0) {
    throw new InvalidArgumentError("expected a window such as 24h, 7d or 30d");
  }
  return amount * (match[2] === "h" ? HOUR_MS : 24 * HOUR_MS);
}

function byOption(value: string): UsageBy {
  if ((USAGE_BY as readonly string[]).includes(value)) return value as UsageBy;
  throw new InvalidArgumentError(`expected one of ${USAGE_BY.join(", ")}`);
}

export interface UsageLine {
  key: string;
  count: number;
  error_count: number;
  total_ms: number;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
}

const emptyLine = (key: string): UsageLine => ({
  key,
  count: 0,
  error_count: 0,
  total_ms: 0,
  tokens_in: 0,
  tokens_out: 0,
  cost_usd: 0,
});

function add(into: UsageLine, row: Omit<UsageLine, "key">): UsageLine {
  into.count += row.count;
  into.error_count += row.error_count;
  into.total_ms += row.total_ms;
  into.tokens_in += row.tokens_in;
  into.tokens_out += row.tokens_out;
  into.cost_usd += row.cost_usd;
  return into;
}

/** Add the per-bucket rows up into one line per key, busiest first. */
export function sumByKey(rows: UsageRow[]): UsageLine[] {
  const lines = new Map<string, UsageLine>();
  for (const row of rows) {
    const line = lines.get(row.key) ?? emptyLine(row.key);
    lines.set(row.key, add(line, row));
  }
  return [...lines.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

const isAi = (line: UsageLine) => line.tokens_in + line.tokens_out > 0 || line.cost_usd > 0;

const pct = (line: UsageLine) => `${((line.error_count / line.count) * 100).toFixed(1)}%`;
const avg = (line: UsageLine) => `${Math.round(line.total_ms / line.count)} ms`;
const cost = (n: number) => (n === 0 ? "—" : `$${n.toFixed(n < 1 ? 4 : 2)}`);

function table(header: string[], body: string[][]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...body.map((r) => r[i].length)));
  const fmt = (cells: string[]) =>
    cells.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join("  ");
  return [chalk.bold(fmt(header)), ...body.map(fmt)];
}

/** The usage table, or a one-line empty state. */
export function formatUsage(result: UsageResponse, opts: Pick<UsageOptions, "ai"> = {}): string[] {
  let lines = sumByKey(result.rows).filter((l) => l.count > 0);
  if (opts.ai) lines = lines.filter(isAi);
  if (lines.length === 0) {
    return [chalk.yellow(opts.ai ? "No AI usage in this window." : "No API usage in this window.")];
  }
  const total = lines.reduce((sum, l) => add(sum, l), emptyLine("total"));
  const header = [result.group_by, "calls", "errors", "avg"];
  if (opts.ai) header.push("tokens in", "tokens out", "cost");
  const row = (l: UsageLine) => {
    const cells = [l.key, String(l.count), pct(l), avg(l)];
    if (opts.ai) cells.push(String(l.tokens_in), String(l.tokens_out), cost(l.cost_usd));
    return cells;
  };
  return [
    chalk.gray(`${result.from} → ${result.to}`),
    ...table(header, [...lines.map(row), row(total)]),
  ];
}

export async function runUsage(
  client: Pick<GroovenetClient, "getApiUsage">,
  opts: UsageOptions = {},
  io: SystemIO = consoleIO,
  now: Date = new Date(),
): Promise<number> {
  const windowMs = parseSince(opts.since ?? "24h");
  const result = await client.getApiUsage({
    from: new Date(now.getTime() - windowMs).toISOString(),
    to: now.toISOString(),
    groupBy: opts.by ?? "provider",
    // Hourly rows past two days are more detail than a terminal table needs.
    granularity: windowMs > 48 * HOUR_MS ? "day" : "hour",
  });
  if (opts.json) {
    io.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  }
  for (const line of formatUsage(result, opts)) io.log(line);
  return 0;
}

export function addUsageCommand(program: Command): void {
  program
    .command("usage")
    .description("Outbound API calls and AI spend recorded by this install")
    .option("--since <window>", "how far back to look: 24h, 7d, 30d …", "24h")
    .option("--by <field>", `group by ${USAGE_BY.join(", ")}`, byOption, "provider")
    .option("--ai", "only AI usage, with tokens and cost")
    .option("--json", "Output as JSON")
    .action(async (opts: UsageOptions) => {
      try {
        process.exitCode = await runUsage(makeClient(), opts);
      } catch (err: unknown) {
        printError(err instanceof Error ? err.message : String(err));
        process.exit(1);
      }
    });
}
