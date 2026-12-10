import type { GroovenetClient } from "@groovenet/client";

// An artist's Bandcamp discography (#1430, epic #584): expand a dig on Bandcamp,
// including releases that aren't on Discogs. Real data only, never a guess.

export const bandcampTools = [
  {
    name: "bandcamp_discography",
    description:
      "An artist's releases on Bandcamp (title, URL, cover, year if shown), each marked owned / " +
      "wanted / passed in the library by title, and whether it has a Discogs master (from the " +
      "cached Discogs discography; run discogs_artist_discography first for that) or is " +
      "Bandcamp-only, e.g. digital-only. Use it to expand a dig once an artist looks interesting. " +
      "Needs the artist's Bandcamp link on their Discogs profile and never guesses or searches " +
      "for an artist's page: with no link it answers state `no_link`, and it answers `disabled` " +
      "when the library's Bandcamp lookup is off (Settings → Libraries). Only suggest releases " +
      "this tool returned. Reads Bandcamp slowly (one paced request) and caches the list for a " +
      "week; owner profile only. Logs the artist as viewed in the exploration log.",
    inputSchema: {
      type: "object",
      properties: {
        artist: {
          type: "string",
          description:
            "A library artist slug (from search_artists), or a Discogs artist ID for an artist outside the library",
        },
        topic: {
          type: "string",
          description: 'The dig this belongs to, e.g. "Afrobeat" (exploration log)',
        },
        refresh: {
          type: "boolean",
          description: "Read Bandcamp again instead of the cache (only when the user asks)",
        },
      },
      required: ["artist"],
    },
  },
];

export const BANDCAMP_TOOL_NAMES = bandcampTools.map((t) => t.name);

type Args = Record<string, unknown>;

function optional(args: Args, key: string, type: "string" | "boolean") {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (type === "boolean") {
    if (typeof value !== "boolean") throw new Error(`${key} must be true or false`);
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") throw new Error(`${key} must be text`);
  return value.trim() || undefined;
}

export async function handleBandcampTool(
  name: string,
  args: Args,
  client: Pick<GroovenetClient, "getArtistBandcamp">,
) {
  if (name !== "bandcamp_discography") throw new Error(`Unknown tool: ${name}`);
  const artist = optional(args, "artist", "string") as string | undefined;
  if (!artist) throw new Error("artist is required");
  const topic = optional(args, "topic", "string") as string | undefined;
  const refresh = optional(args, "refresh", "boolean") as boolean | undefined;
  const result = await client.getArtistBandcamp(artist, {
    ...(topic ? { topic } : {}),
    ...(refresh !== undefined ? { refresh } : {}),
  });
  return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }] };
}
