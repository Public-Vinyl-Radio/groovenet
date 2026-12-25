import { Command } from "commander";
import type { GroovenetClient, ProviderStatus } from "@groovenet/client";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet providers list` (#1676, epic #1665): the download providers that have
 * registered, with their health. Exits 1 when one that is enabled is not routable, so a
 * script can wait on it.
 */

type IO = FingerprintLibraryIO;

/** One line per provider, then its detail and the checks it reports. */
export function formatProviders(providers: ProviderStatus[]): string[] {
  if (providers.length === 0) return ["No download provider has registered."];
  const lines: string[] = [];
  for (const p of providers) {
    const flags = [p.routable ? "routable" : "not routed", ...(p.enabled ? [] : ["disabled"])];
    lines.push(
      `${p.id}  ${p.name} ${p.version}  ${p.state.toUpperCase()}  (${flags.join(", ")})  heartbeat ${p.heartbeat_age_seconds}s ago  queue ${p.queue_depth}`,
    );
    if (p.detail) lines.push(`  ${p.detail}`);
    for (const check of p.health.checks ?? []) {
      lines.push(`  ${check.label}: ${check.state.replace(/_/g, " ")}`);
    }
  }
  return lines;
}

export async function runProvidersList(
  client: Pick<GroovenetClient, "listDownloadProviders">,
  opts: { json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  const { providers } = await client.listDownloadProviders();
  if (opts.json) io.write(JSON.stringify({ providers }, null, 2) + "\n");
  else for (const line of formatProviders(providers)) io.log(line);
  return providers.some((p) => p.enabled && !p.routable) ? 1 : 0;
}

export function addProvidersCommands(
  program: Command,
  client: () => GroovenetClient = makeClient,
): void {
  const providers = program.command("providers").description("Download providers");
  providers
    .command("list")
    .description("List the registered download providers and their health")
    .option("--json", "Output JSON")
    .action(async (opts: { json?: boolean }) => {
      try {
        process.exitCode = await runProvidersList(client(), opts);
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
}
