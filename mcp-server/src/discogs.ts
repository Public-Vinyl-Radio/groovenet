import type { DiscogsExploreOptions, DiscogsSearchSort, GroovenetClient } from "@groovenet/client";

// Discogs exploration (#1418, epic #584): the grounded source for digging
// outside the library. Every result is real Discogs data, marked owned /
// wanted / passed against the owner's library. Cached on the server, so a
// repeat costs no Discogs request.

const GROUNDED =
  "Real Discogs data, cached on the server: the grounded source for exploring outside the " +
  "library. Prefer it over your own memory for which artists, records, labels or styles exist; " +
  "only suggest records that a Discogs tool returned. Each result carries `library.status` " +
  "(owned, wanted, passed or null: not in the library). Needs the server's Discogs token and " +
  "the owner profile.";

const listingProperties = {
  include_owned: {
    type: "boolean",
    description: "False hides records the library already owns (default true)",
  },
  formats: {
    type: "string",
    enum: ["albums", "all"],
    description:
      "albums (default): studio and live albums only; all: also compilations, singles, EPs, promos",
  },
  refresh: {
    type: "boolean",
    description: "Ask Discogs again instead of the cache (only when the user asks for fresh data)",
  },
  max_pages: {
    type: "number",
    description:
      "Pages of 100 to fetch at most (default 5). `source.truncated` says when more exist",
  },
};

export const discogsTools = [
  {
    name: "discogs_artist_discography",
    description:
      "An artist's discography on Discogs: their main albums (masters, and releases without a " +
      "master), oldest first, with community have/want counts where Discogs gives them and the " +
      "artist's owned/wanted album counts and profile links. " +
      GROUNDED,
    inputSchema: {
      type: "object",
      properties: {
        artist: {
          type: "string",
          description: "A Discogs artist ID, or a library artist slug (from search_artists)",
        },
        ...listingProperties,
      },
      required: ["artist"],
    },
  },
  {
    name: "discogs_label_releases",
    description:
      "A label's catalogue on Discogs, grouped to masters where known, with artist, year, format " +
      "and catalogue number. Use it to find artists linked by label. " +
      GROUNDED,
    inputSchema: {
      type: "object",
      properties: {
        label: {
          type: "string",
          description: "A Discogs label ID, or a label name or slug from the owner's library",
        },
        ...listingProperties,
      },
      required: ["label"],
    },
  },
  {
    name: "discogs_search",
    description:
      "Search Discogs masters by style and/or genre (Discogs' own names, e.g. style " +
      '"Afrobeat", genre "Funk / Soul"), with an optional year range and country, sorted by ' +
      "community want or have, year or title. Returns styles, genres, country and have/want. " +
      GROUNDED,
    inputSchema: {
      type: "object",
      properties: {
        style: { type: "string", description: "A Discogs style" },
        genre: { type: "string", description: "A Discogs genre" },
        year_from: { type: "number", description: "Earliest year" },
        year_to: { type: "number", description: "Latest year" },
        country: { type: "string", description: 'Country of release, e.g. "Nigeria"' },
        sort: {
          type: "string",
          enum: ["relevance", "want", "have", "year", "title"],
          description: "Order (default relevance, Discogs' own)",
        },
        ...listingProperties,
      },
    },
  },
  {
    name: "discogs_master",
    description:
      "A Discogs master's detail: artists (with their owned/wanted counts), year, genres, styles, " +
      "tracklist, main release, community counts, and optionally its vinyl pressings, each marked " +
      "against the library. Use the main release ID with add_to_wantlist. " +
      GROUNDED,
    inputSchema: {
      type: "object",
      properties: {
        master_id: { type: "string", description: "The Discogs master ID (digits)" },
        include_versions: {
          type: "boolean",
          description: "Also list its vinyl pressings, newest first (up to 100)",
        },
        refresh: { type: "boolean", description: "Ask Discogs again instead of the cache" },
      },
      required: ["master_id"],
    },
  },
];

export const DISCOGS_TOOL_NAMES = discogsTools.map((t) => t.name);

type Args = Record<string, unknown>;

function text(args: Args, key: string, required = false): string | undefined {
  const value = args[key];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string" && value.trim()) return value.trim();
  if (required) throw new Error(`${key} is required`);
  return undefined;
}

function int(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new Error(`${key} must be an integer`);
  }
  return value;
}

function bool(args: Args, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new Error(`${key} must be true or false`);
  return value;
}

/** The listing flags, sending only those given. */
export function listingOptions(args: Args): DiscogsExploreOptions {
  const formats = text(args, "formats");
  if (formats !== undefined && formats !== "albums" && formats !== "all") {
    throw new Error('formats must be "albums" or "all"');
  }
  const options: DiscogsExploreOptions = {};
  const includeOwned = bool(args, "include_owned");
  const refresh = bool(args, "refresh");
  const maxPages = int(args, "max_pages");
  if (includeOwned !== undefined) options.includeOwned = includeOwned;
  if (formats) options.formats = formats;
  if (refresh !== undefined) options.refresh = refresh;
  if (maxPages !== undefined) options.maxPages = maxPages;
  return options;
}

const json = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

export async function handleDiscogsTool(
  name: string,
  args: Args,
  client: Pick<
    GroovenetClient,
    "getDiscogsDiscography" | "getDiscogsLabelReleases" | "searchDiscogs" | "getDiscogsMaster"
  >,
) {
  switch (name) {
    case "discogs_artist_discography":
      return json(
        await client.getDiscogsDiscography(text(args, "artist", true)!, listingOptions(args)),
      );
    case "discogs_label_releases":
      return json(
        await client.getDiscogsLabelReleases(text(args, "label", true)!, listingOptions(args)),
      );
    case "discogs_search": {
      const style = text(args, "style");
      const genre = text(args, "genre");
      if (!style && !genre) throw new Error("style or genre is required");
      const yearFrom = int(args, "year_from");
      const yearTo = int(args, "year_to");
      const country = text(args, "country");
      const sort = text(args, "sort") as DiscogsSearchSort | undefined;
      return json(
        await client.searchDiscogs(
          {
            ...(style ? { style } : {}),
            ...(genre ? { genre } : {}),
            ...(yearFrom !== undefined ? { year_from: yearFrom } : {}),
            ...(yearTo !== undefined ? { year_to: yearTo } : {}),
            ...(country ? { country } : {}),
            ...(sort ? { sort } : {}),
          },
          listingOptions(args),
        ),
      );
    }
    case "discogs_master": {
      const masterId = text(args, "master_id", true)!;
      if (!/^\d+$/.test(masterId)) throw new Error("master_id must be digits");
      const includeVersions = bool(args, "include_versions");
      const refresh = bool(args, "refresh");
      return json(
        await client.getDiscogsMaster(masterId, {
          ...(includeVersions !== undefined ? { includeVersions } : {}),
          ...(refresh !== undefined ? { refresh } : {}),
        }),
      );
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
