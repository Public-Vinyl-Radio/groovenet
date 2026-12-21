import { Command } from "commander";
import type {
  GroovenetClient,
  NotificationPreferencesResponse,
  NotificationTestResponse,
} from "@groovenet/client";
import { printError } from "../output.js";
import { consoleIO, makeClient, type FingerprintLibraryIO } from "./fingerprintLibrary.js";

/**
 * `groovenet notify test ["message"]` (#1577): queue a test banner for your
 * own profile's iPhones, to check notifications end to end. Owner profile
 * only. It shows a real banner on a real phone, so mind where it points.
 */

type IO = FingerprintLibraryIO;

export interface NotifyTestOptions {
  title?: string;
  json?: boolean;
}

/** What happened, and what to fix when the banner can't arrive. */
export function formatNotifyTest(result: NotificationTestResponse): string[] {
  const devices = `${result.targets} device${result.targets === 1 ? "" : "s"}`;
  const lines = [
    result.created
      ? `Queued test notification ${result.notification_id} for ${devices}.`
      : `A test notification is already waiting (${result.notification_id}).`,
  ];
  if (result.delivery === "off") {
    lines.push("The server has no APNs key (APNS_*), so it can't send banners.");
  }
  if (result.targets === 0) {
    lines.push("No device is registered: turn on Notifications in the iOS app's Settings.");
  }
  return lines;
}

export async function runNotifyTest(
  client: Pick<GroovenetClient, "sendTestNotification">,
  message: string | undefined,
  opts: NotifyTestOptions,
  io: IO = consoleIO,
): Promise<number> {
  const body = message?.trim();
  const title = opts.title?.trim();
  const result = await client.sendTestNotification({
    ...(title ? { title } : {}),
    ...(body ? { body } : {}),
  });
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatNotifyTest(result)) io.log(line);
  return result.delivery === "off" || result.targets === 0 ? 1 : 0;
}

/** One line per category: a tick or a dash, its id and label. */
export function formatNotifyPrefs(result: NotificationPreferencesResponse): string[] {
  return result.preferences.map((p) => `${p.enabled ? "on " : "off"}  ${p.category}  ${p.label}`);
}

/**
 * `notify prefs [category] [on|off]` (#1579): list which banner categories
 * your profile receives, or switch one. Changes no banner by itself.
 */
export async function runNotifyPrefs(
  client: Pick<GroovenetClient, "getNotificationPreferences" | "updateNotificationPreferences">,
  category: string | undefined,
  state: string | undefined,
  opts: { json?: boolean },
  io: IO = consoleIO,
): Promise<number> {
  if (category && state !== "on" && state !== "off") {
    throw new Error('Say "on" or "off" after the category');
  }
  const result = category
    ? await client.updateNotificationPreferences([{ category, enabled: state === "on" }])
    : await client.getNotificationPreferences();
  if (opts.json) io.write(JSON.stringify(result, null, 2) + "\n");
  else for (const line of formatNotifyPrefs(result)) io.log(line);
  return 0;
}

export function addNotifyCommands(
  program: Command,
  client: () => GroovenetClient = makeClient,
): void {
  const notify = program.command("notify").description("Banner notifications on the iOS app");
  notify
    .command("test [message]")
    .description("Send a test banner to your profile's iPhones (owner only)")
    .option("--title <title>", 'The banner title (default: "Groovenet")')
    .option("--json", "Output JSON")
    .action(async (message: string | undefined, opts: NotifyTestOptions) => {
      try {
        process.exitCode = await runNotifyTest(client(), message, opts);
      } catch (error) {
        printError(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
    });
  notify
    .command("prefs [category] [state]")
    .description("List your banner categories, or switch one: prefs download_failed off")
    .option("--json", "Output JSON")
    .action(
      async (category: string | undefined, state: string | undefined, opts: { json?: boolean }) => {
        try {
          process.exitCode = await runNotifyPrefs(client(), category, state, opts);
        } catch (error) {
          printError(error instanceof Error ? error.message : String(error));
          process.exitCode = 1;
        }
      },
    );
}
