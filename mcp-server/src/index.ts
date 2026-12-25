#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import {
  GroovenetClient,
  type Track,
  type RecordActionInput,
  type RecordActionPrecision,
  type RecordCareCopyRef,
  type RecordCareStatus,
  type SleeveType,
  type CleaningMethod,
  type TrackSearchMode,
  type TrackSearchQuery,
  type PlaylistOptimizerMode,
  type ArtistPageResponse,
  type RankingRef,
  type RankingSurface,
} from "@groovenet/client";
import dotenv from "dotenv";
import { captureException, initSentry } from "./observability.js";
import { PLAYER_TOOL_NAMES, handlePlayerTool, playerTools } from "./player.js";
import { DISCOGS_TOOL_NAMES, discogsTools, handleDiscogsTool } from "./discogs.js";
import { BANDCAMP_TOOL_NAMES, bandcampTools, handleBandcampTool } from "./bandcamp.js";
import { EXPLORATION_TOOL_NAMES, explorationTools, handleExplorationTool } from "./explorations.js";

// Stdio is the MCP protocol channel; dotenv's startup banner must stay off it.
dotenv.config({ quiet: true });
initSentry();

const API_BASE = process.env.API_BASE || "http://localhost:3000/api";
const API_KEY = process.env.API_KEY;
const DEFAULT_FRIEND_ID = process.env.DEFAULT_FRIEND_ID
  ? parseInt(process.env.DEFAULT_FRIEND_ID, 10)
  : 1;

// Path to a PEM CA bundle (e.g. Caddy's local root CA); TLS verification stays on.
const CA_CERT = process.env.GROOVENET_CA_CERT?.trim() || undefined;

const client = new GroovenetClient({
  baseUrl: API_BASE,
  apiKey: API_KEY,
  caCert: CA_CERT,
  clientName: "mcp",
});

const PLAYLIST_MODES: readonly PlaylistOptimizerMode[] = ["genetic", "greedy", "cohesive_blocks"];

// Define tool schemas
const tools = [
  {
    name: "get_similar_genres",
    description:
      "Find ranked related genres to widen a genre choice for a playlist or explain a genre's neighbourhood. Returns the seed genre and related genres with scores and taxonomy/co-occurrence signals (sibling, parent or child; NPMI; shared albums). Computed across every collection; scores and signals can be absent in the taxonomy-sibling fallback.",
    inputSchema: {
      type: "object",
      properties: {
        slug: {
          type: "string",
          minLength: 1,
          description: "Genre slug (e.g. 'cumbia') or genre id",
        },
        limit: {
          type: "integer",
          minimum: 1,
          description:
            "Maximum related genres to return (server default: 20; fewer may be available)",
        },
      },
      required: ["slug"],
    },
  },
  {
    name: "search_artists",
    description:
      "Search artists by name or any alias they are credited under, with how many albums and tracks credit them. Artists are shared across friends; with a friend scope only that collection's artists are listed. Use the returned slug with get_artist or get_artist_albums.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Name or alias substring; exact matches rank first" },
        friend_id: {
          type: "integer",
          description: "Scope to this friend's collection (default: DEFAULT_FRIEND_ID)",
        },
        all_friends: {
          type: "boolean",
          description: "Read every friend's collection instead of one",
        },
        include_placeholders: {
          type: "boolean",
          description: "Include placeholder credits such as Various and Unknown Artist",
        },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Page size (default 50)" },
        offset: { type: "integer", minimum: 0, description: "Page offset" },
      },
    },
  },
  {
    name: "get_artist",
    description:
      "One artist by slug: counts (albums, appearances, tracks, spins, years), other spellings, genres, collaborators, their albums and top tracks in the chosen collection. Placeholders (Various) come back flagged with nothing listed.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Artist slug from search_artists" },
        friend_id: {
          type: "integer",
          description: "Scope to this friend's collection (default: DEFAULT_FRIEND_ID)",
        },
        all_friends: {
          type: "boolean",
          description: "Read every friend's collection instead of one",
        },
      },
      required: ["slug"],
    },
  },
  {
    name: "get_artist_albums",
    description:
      "Albums by an artist: albums credited to them first, then compilations they appear on, with the side positions of their tracks there and play counts.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", minLength: 1, description: "Artist slug from search_artists" },
        friend_id: {
          type: "integer",
          description: "Scope to this friend's collection (default: DEFAULT_FRIEND_ID)",
        },
        all_friends: {
          type: "boolean",
          description: "Read every friend's collection instead of one",
        },
      },
      required: ["slug"],
    },
  },
  {
    name: "search_tracks",
    description:
      "Search for tracks in your collection by title, artist, album, genre, or tags — or, with mode 'semantic' or 'hybrid', by a natural-language description of the sound (e.g. 'dusty 70s cumbia with brass'). Supports filtering by genre (including subgenres), BPM range, key, and star rating. The query may be empty to list by filters alone. Each result line ends with refs in the form `| track_id=… friend_id=… [duration=m:ss] [release_id=…]`: pass `track_id` (and `friend_id` for a friend's track) to create_playlist, get_track_details and generate_ai_playlist.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Search query (title, artist, album, genre, or tag), or a description of the music for semantic/hybrid mode",
        },
        mode: {
          type: "string",
          enum: ["lexical", "semantic", "hybrid"],
          description:
            "lexical (default) matches words; semantic matches meaning; hybrid fuses both, with exact title/artist/album matches first. Semantic and hybrid return at most 50 results.",
        },
        bpm_min: { type: "number", description: "Minimum BPM, inclusive" },
        bpm_max: { type: "number", description: "Maximum BPM, inclusive" },
        key: {
          type: "string",
          description: "Exact musical key, case-insensitive (e.g., 'A minor', 'C major')",
        },
        star_rating: {
          type: "number",
          description:
            "Minimum star rating (0-5), by your own ratings: the token's profile, else the household owner",
        },
        year_min: {
          type: "number",
          description: "Earliest original year of the album, inclusive (else the track's year)",
        },
        year_max: {
          type: "number",
          description: "Latest original year of the album, inclusive (else the track's year)",
        },
        genre: {
          type: "array",
          items: { type: "string" },
          description:
            "Genre slugs or names (e.g. 'cumbia', 'latin'); any of them matches, and each includes its subgenres. A track matches on its own genres, or its album's Discogs genres and styles when it has none. An unknown genre is an error.",
        },
        limit: { type: "number", description: "Number of results to return", default: 10 },
      },
    },
  },
  {
    name: "get_track_details",
    description:
      "Get detailed information about a specific track including audio analysis (BPM, key, mood scores, danceability)",
    inputSchema: {
      type: "object",
      properties: {
        track_id: { type: "string", description: "The track ID" },
        friend_id: {
          type: "number",
          description: "Friend ID (owner of the track, uses default if omitted)",
        },
      },
      required: ["track_id"],
    },
  },
  {
    name: "update_track",
    description:
      "Update track metadata (star rating, notes, tags, URLs, etc.). The rating is your own: the GROOVENET_TOKEN profile's, else the household owner's; other profiles' ratings are unchanged.",
    inputSchema: {
      type: "object",
      properties: {
        track_id: { type: "string", description: "Track ID" },
        star_rating: {
          type: "number",
          description: "Your star rating (0-5); 0 clears it. Ratings are per household profile",
        },
        notes: { type: "string", description: "Track notes" },
        local_tags: { type: "string", description: "Comma-separated tags" },
        apple_music_url: { type: "string", description: "Apple Music URL" },
        spotify_url: { type: "string", description: "Spotify URL" },
        youtube_url: { type: "string", description: "YouTube URL" },
        soundcloud_url: { type: "string", description: "SoundCloud URL" },
      },
      required: ["track_id"],
    },
  },
  {
    name: "get_missing_apple_music",
    description: "Get tracks that are missing Apple Music URLs",
    inputSchema: {
      type: "object",
      properties: {
        page: { type: "number", description: "Page number", default: 1 },
        pageSize: { type: "number", description: "Number of tracks per page", default: 50 },
        username: { type: "string", description: "Username (optional)" },
      },
    },
  },
  {
    name: "search_albums",
    description:
      "Search or list albums in the collection. Supports sorting by when added to Groovenet, Discogs date, year, title, or album_rating.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query (title, artist, genre)" },
        sort: {
          type: "string",
          description:
            "Sort order: created_at:desc (default), date_added:desc, date_added:asc, year:desc, year:asc, title:asc, album_rating:desc. year sorts by the original year (the Discogs master's), else the pressing year.",
        },
        year_min: {
          type: "number",
          description:
            "Earliest original year, inclusive: the Discogs master's year, else the pressing year",
        },
        year_max: {
          type: "number",
          description:
            "Latest original year, inclusive: the Discogs master's year, else the pressing year",
        },
        limit: { type: "number", description: "Number of results to return", default: 20 },
        friend_id: { type: "number", description: "Filter by friend ID" },
        genre: {
          type: "array",
          items: { type: "string" },
          description:
            "Genre slugs or names; any of them matches, and each includes its subgenres. An album matches on its Discogs genres and styles, or on any of its tracks' genres.",
        },
      },
    },
  },
  {
    name: "get_album",
    description: "Get details about a specific album including its full track list",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "The Discogs release ID" },
        friend_id: { type: "number", description: "Friend ID (owner of the album)" },
      },
      required: ["release_id", "friend_id"],
    },
  },
  {
    name: "get_album_about",
    description:
      "About this record, from the saved Discogs release: credits grouped by role class " +
      "(instrument, vocal, production, other) with who played what on which tracks, the " +
      "original year vs. this pressing (reissue or not, and which signal decided), cleaned " +
      "release notes, and the studios and plants that made it. Public Discogs data only.",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "The Discogs release ID" },
        friend_id: { type: "number", description: "Friend ID (owner of the album)" },
      },
      required: ["release_id", "friend_id"],
    },
  },
  {
    name: "update_album",
    description:
      "Update album metadata (rating, notes, purchase price, condition, library identifier)",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "The Discogs release ID" },
        friend_id: { type: "number", description: "Friend ID" },
        album_rating: { type: "number", description: "Album rating (0-5)" },
        album_notes: { type: "string", description: "Album notes" },
        purchase_price: { type: "number", description: "Purchase price" },
        condition: { type: "string", description: "Record condition (e.g. VG+, NM)" },
        library_identifier: { type: "string", description: "Library identifier (e.g. LP001)" },
      },
      required: ["release_id", "friend_id"],
    },
  },
  {
    name: "download_album",
    description: "Queue all missing tracks in an album for download via the background worker",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "The Discogs release ID" },
        friend_id: { type: "number", description: "Friend ID" },
      },
      required: ["release_id", "friend_id"],
    },
  },
  {
    name: "add_to_wantlist",
    description:
      "Add a release to the owner's real Discogs wantlist and make it a wanted album in Groovenet " +
      "now. This changes the owner's Discogs account, so only call it when the user asked for that " +
      "record. Owner profile only. Repeating it is safe. A record already in the collection is refused.",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "The Discogs release ID (digits only)" },
        notes: { type: "string", description: "A note to put on the Discogs want (optional)" },
        topic: {
          type: "string",
          description:
            'The dig this pick came from, e.g. "Afrobeat": logged in the exploration log and added to the want\'s notes',
        },
      },
      required: ["release_id"],
    },
  },
  {
    name: "remove_from_wantlist",
    description:
      "Remove a release from the owner's real Discogs wantlist and mark its album passed in " +
      "Groovenet now (notes, ratings and audio are kept). This changes the owner's Discogs account, " +
      "so only call it when the user asked. Owner profile only. Repeating it is safe.",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "The Discogs release ID (digits only)" },
        topic: { type: "string", description: "The dig it came from, for the exploration log" },
      },
      required: ["release_id"],
    },
  },
  {
    name: "list_playlists",
    description:
      "List the playlists you can see: every household playlist plus your own private ones, each with its owner's profile name.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "get_playlist",
    description: "Get details about a specific playlist including all tracks",
    inputSchema: {
      type: "object",
      properties: {
        playlist_id: { type: "string", description: "The playlist ID" },
      },
      required: ["playlist_id"],
    },
  },
  {
    name: "create_playlist",
    description:
      "Create a new playlist with optional tracks. It is owned by your profile (the token's, else the household owner) and visible to the household unless visibility is private.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Playlist name" },
        tracks: {
          type: "array",
          items: { type: "string" },
          description: "Array of track IDs to add to playlist",
        },
        friend_id: {
          type: "number",
          description: "Friend whose tracks these are (defaults to the configured default friend)",
        },
        visibility: {
          type: "string",
          enum: ["household", "private"],
          description: "household (default): everyone in the household sees it; private: only you",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "generate_ai_playlist",
    description:
      "Reorder a set of tracks into an optimized DJ playlist with smooth transitions in BPM, key and mood. Pass track references only: each item needs `track_id` (the string track ID from search_tracks, NOT the numeric `id`) and optionally `friend_id`; title, BPM, key and mood data are looked up for you. Every track needs a BPM and an audio-vibe embedding, otherwise the request is rejected and the offending track IDs are listed in the error.",
    inputSchema: {
      type: "object",
      properties: {
        playlist: {
          type: "array",
          minItems: 1,
          description: "Tracks to order, as references",
          items: {
            type: "object",
            properties: {
              track_id: {
                type: "string",
                minLength: 1,
                description: "The track ID (string, e.g. '33416876-D2')",
              },
              friend_id: {
                type: "number",
                description:
                  "Friend who owns the track (defaults to the configured default friend)",
              },
              bpm: {
                type: "number",
                description: "Optional BPM override; otherwise the stored BPM is used",
              },
            },
            required: ["track_id"],
          },
        },
        mode: {
          type: "string",
          enum: [...PLAYLIST_MODES],
          description: "Optimizer to use (server default: genetic)",
        },
        profile: {
          type: "string",
          description:
            "Order by this ranking profile: a preset (`beatmatcher` for smooth tempo and key, `selector` for the vibe) or a profile id from list_ranking_profiles. Omitted: the library's active playlists profile.",
        },
      },
      required: ["playlist"],
    },
  },
  {
    name: "get_playlist_tracks",
    description: "Get all track IDs in a playlist",
    inputSchema: {
      type: "object",
      properties: {
        playlist_id: { type: "string", description: "The playlist ID" },
      },
      required: ["playlist_id"],
    },
  },
  {
    name: "check_playlist",
    description:
      "Review a playlist for mixing and vinyl-handling problems. Returns total duration, the BPM curve with jumps between adjacent tracks above a threshold, key clashes between adjacent tracks (not the same Camelot key, a neighbour, or the relative major/minor), releases that appear more than once, and vinyl side-order violations (tracks from one release that are not in side-and-position order). Positions are 1-based. Tracks missing a BPM, key or duration are listed, not guessed; `ok` is true when nothing was flagged.",
    inputSchema: {
      type: "object",
      properties: {
        playlist_id: { type: "string", description: "The playlist ID" },
        bpm_jump_threshold: {
          type: "number",
          minimum: 0,
          description: "Flag adjacent BPM changes above this many BPM (default 8)",
        },
      },
      required: ["playlist_id"],
    },
  },
  {
    name: "get_friends",
    description: "List all friends and their shared collections",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "add_friend",
    description: "Add a friend to share collections with",
    inputSchema: {
      type: "object",
      properties: {
        username: { type: "string", description: "Friend's username" },
      },
      required: ["username"],
    },
  },
  {
    name: "search_apple_music",
    description: "Search for tracks on Apple Music to enrich track metadata",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Track title" },
        artist: { type: "string", description: "Artist name" },
        album: { type: "string", description: "Album name" },
        isrc: { type: "string", description: "ISRC code" },
      },
    },
  },
  {
    name: "search_youtube",
    description: "Search for tracks on YouTube Music",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Track title" },
        artist: { type: "string", description: "Artist name" },
      },
    },
  },
  {
    name: "get_recommendations",
    description:
      "Get combined recommendations for a track using both identity (genre/style/era) and audio vibe (BPM/mood/danceability) embeddings. Returns a ranked union of candidates from both indexes — the best tool for finding tracks to play next.",
    inputSchema: {
      type: "object",
      properties: {
        track_id: { type: "string", description: "The source track ID" },
        friend_id: {
          type: "number",
          description: "Friend ID (owner of the source track, uses default if omitted)",
        },
        limit: {
          type: "number",
          description: "Number of candidates from each index (default: 20)",
        },
        profile: {
          type: "string",
          description:
            "Rank the candidates with this ranking profile: a preset (`default`, `beatmatcher` for tempo and key first, `selector` for vibe and genre first) or a profile id from list_ranking_profiles. The list comes back best first, with candidates that break the profile's hard constraints (BPM window, key rule) left out. Omitted: the plain similarity union.",
        },
      },
      required: ["track_id"],
    },
  },
  {
    name: "list_providers",
    description:
      "List the download providers (Apple Music, yt-dlp, and any others that registered) with their state (ok, degraded, down or incompatible), whether downloads are routed to them, heartbeat age, queue depth and checks such as the Apple Music session. Use it to say why a download is not starting.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "list_ranking_profiles",
    description:
      "List the ranking profiles (presets Default, Beatmatcher and Selector, then the library's own) and which one is active for suggestions, related tracks, recommendations and playlist ordering (playlists). Pick one when building a playlist: pass its id as `profile` to get_recommendations, then order the picks with generate_ai_playlist.",
    inputSchema: {
      type: "object",
      properties: {
        friend_id: {
          type: "number",
          description: "Library whose profiles to list (defaults to the configured default friend)",
        },
      },
    },
  },
  {
    name: "set_ranking_profile",
    description:
      "Choose the ranking profile a library uses in the app, for its suggestions, related tracks, recommendations and playlist ordering. Changes what the DJ sees in the app; use get_recommendations with `profile` to try one without changing anything.",
    inputSchema: {
      type: "object",
      properties: {
        profile: {
          type: "string",
          description: "Preset id or profile id from list_ranking_profiles",
        },
        friend_id: {
          type: "number",
          description: "Library (defaults to the configured default friend)",
        },
        surfaces: {
          type: "array",
          items: {
            type: "string",
            enum: ["suggestions", "related", "recommendations", "playlists"],
          },
          description: "Where to use it; omitted, every surface the profile applies to",
        },
      },
      required: ["profile"],
    },
  },
  {
    name: "find_similar_identity",
    description:
      "Find tracks with similar identity (genre, era, country, style, tags) using vector embeddings. Great for finding stylistically related music.",
    inputSchema: {
      type: "object",
      properties: {
        track_id: { type: "string", description: "The source track ID" },
        friend_id: { type: "number", description: "Friend ID (owner of the source track)" },
        limit: { type: "number", description: "Number of results to return (default: 10)" },
        era: { type: "string", description: "Filter by era (e.g. '1970s', '1980s')" },
        country: { type: "string", description: "Filter by country of origin" },
        tags: { type: "string", description: "Comma-separated tags to filter by" },
      },
      required: ["track_id", "friend_id"],
    },
  },
  {
    name: "find_similar_vibe",
    description:
      "Find tracks with similar audio vibe (BPM, mood, danceability, key) using audio analysis vectors. Great for building cohesive DJ sets.",
    inputSchema: {
      type: "object",
      properties: {
        track_id: { type: "string", description: "The source track ID" },
        friend_id: { type: "number", description: "Friend ID (owner of the source track)" },
        limit: { type: "number", description: "Number of results to return (default: 10)" },
      },
      required: ["track_id", "friend_id"],
    },
  },
  {
    name: "log_record_action",
    description:
      "Log a cleaning, sleeve change, inspection or repair for a physical record. Supply either release_id (uses its default copy) or copy_id. Sleeve type is required for sleeved actions; cleaning method applies only to cleaned actions.",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "Discogs release ID; use this or copy_id" },
        copy_id: { type: "integer", description: "Physical copy ID; use this or release_id" },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
        action_type: { type: "string", enum: ["cleaned", "sleeved", "inspected", "repaired"] },
        occurred_at: { type: "string", description: "ISO timestamp; defaults to now" },
        occurred_at_precision: {
          type: "string",
          enum: ["exact", "month", "year"],
          description:
            'How exactly occurred_at is known. month or year logs an estimate ("around March 2025": occurred_at 2025-03 with month): it counts toward totals and first cleaned but not recent activity or streaks. Needs occurred_at; default exact',
        },
        notes: { type: "string" },
        sleeve_type: {
          type: "string",
          enum: ["original", "paper", "poly-rice-paper-poly", "poly"],
        },
        method: {
          type: "string",
          enum: ["dry-brush", "wet-manual", "vacuum", "ultrasonic", "other"],
        },
      },
      required: ["action_type"],
    },
  },
  {
    name: "list_record_care",
    description:
      "Find physical copies never cleaned, overdue for cleaning, or needing a specified inner sleeve. Albums with no logged copy appear as an implicit default copy.",
    inputSchema: {
      type: "object",
      properties: {
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
        status: { type: "string", enum: ["never_cleaned", "overdue", "needs_sleeve"] },
        overdue_days: {
          type: "integer",
          minimum: 1,
          description: "Cleaning interval; defaults to server setting",
        },
        needs_sleeve: {
          type: "string",
          enum: ["original", "paper", "poly-rice-paper-poly", "poly"],
        },
        sleeve_type: {
          type: "string",
          enum: ["original", "paper", "poly-rice-paper-poly", "poly", "unknown"],
          description: "Filter by current sleeve; unknown means none logged",
        },
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: { type: "integer", minimum: 0 },
      },
    },
  },
  {
    name: "get_record_care_summary",
    description:
      "Count physical copies never cleaned, overdue, needing a sleeve, and by current sleeve type, plus cleaning progress (cleaned / total, next stack number) and pace (stacks per week, projected finish date; null until there is enough history).",
    inputSchema: {
      type: "object",
      properties: {
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
        overdue_days: { type: "integer", minimum: 1 },
        needs_sleeve: {
          type: "string",
          enum: ["original", "paper", "poly-rice-paper-poly", "poly"],
        },
      },
    },
  },
  {
    name: "get_record_copies",
    description:
      "List the physical copies of a release and their care histories, including the implicit default copy when no action has been logged.",
    inputSchema: {
      type: "object",
      properties: {
        release_id: { type: "string", description: "Discogs release ID" },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
        include_voided: { type: "boolean", description: "Include voided actions in each history" },
      },
      required: ["release_id"],
    },
  },
  {
    name: "void_record_action",
    description:
      "Void a mistaken record care action. It remains in history and the copy's care state is recalculated.",
    inputSchema: {
      type: "object",
      properties: {
        action_id: { type: "integer", description: "Action to void" },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
      required: ["action_id"],
    },
  },
  {
    name: "log_care_session",
    description:
      "Log care for MANY records in one go: a whole pulled stack (`stack`, the number shown as 'STACK 2'), or an explicit `copies` list. Use this for 'I cleaned stack 2' or 'clean and sleeve these ten'; it logs one or several action_types together (e.g. cleaned + sleeved) as a single undoable session. For ONE record use log_record_action instead. Supply exactly one of stack or copies. sleeve_type is required with sleeved and only then; method only with cleaned. Undo with void_care_session.",
    inputSchema: {
      type: "object",
      properties: {
        stack: {
          type: "integer",
          minimum: 1,
          description: "Number of the open stack from pull_care_stack; use this or copies",
        },
        copies: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          description: "Ad-hoc selection; each entry has exactly one of copy_id or release_id",
          items: {
            type: "object",
            properties: { copy_id: { type: "integer" }, release_id: { type: "string" } },
          },
        },
        action_types: {
          type: "array",
          minItems: 1,
          items: { type: "string", enum: ["cleaned", "sleeved", "inspected", "repaired"] },
        },
        sleeve_type: {
          type: "string",
          enum: ["original", "paper", "poly-rice-paper-poly", "poly"],
        },
        method: {
          type: "string",
          enum: ["dry-brush", "wet-manual", "vacuum", "ultrasonic", "other"],
        },
        notes: { type: "string" },
        occurred_at: { type: "string", description: "ISO timestamp; defaults to now" },
        occurred_at_precision: {
          type: "string",
          enum: ["exact", "month", "year"],
          description:
            'How exactly occurred_at is known. month or year logs an estimate ("around March 2025": occurred_at 2025-03 with month): it counts toward totals and first cleaned but not recent activity or streaks. Needs occurred_at; default exact',
        },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
      required: ["action_types"],
    },
  },
  {
    name: "get_care_queue",
    description:
      "The record care to-do queue in three groups: spun recently, new arrivals and the backlog of never-cleaned records. Use it to see what needs cleaning next; use pull_care_stack to turn the top of it into a stack.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Backlog page size" },
        offset: { type: "integer", minimum: 0 },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
    },
  },
  {
    name: "pull_care_stack",
    description:
      "Pull the next stack of records to clean from the queue (default 10), or return the stack that is already open (created: false). Answer 'pull my next stack' with this; the result's stack_no is what log_care_session takes as `stack`.",
    inputSchema: {
      type: "object",
      properties: {
        size: { type: "integer", minimum: 1, maximum: 100, description: "Default 10" },
        reset: {
          type: "boolean",
          description:
            "Discard the open stack's unfinished records and pull a fresh stack of `size`, keeping the stack number. Logged care is untouched",
        },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
    },
  },
  {
    name: "discard_care_stack",
    description:
      "Discard the open stack without logging anything, so the next pull_care_stack starts fresh. Fails when no stack is open.",
    inputSchema: {
      type: "object",
      properties: {
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
    },
  },
  {
    name: "list_care_sessions",
    description:
      "The care log, newest first: stack and batch sessions plus actions logged on their own, with session ids for void_care_session.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200 },
        offset: { type: "integer", minimum: 0 },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
    },
  },
  {
    name: "void_care_session",
    description:
      "Undo a whole care session (from list_care_sessions or log_care_session): its actions are voided but kept as history, and a stack reopens. To undo a single action use void_record_action.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "integer", description: "Session to void" },
        friend_id: {
          type: "integer",
          description: "Collection owner (default from server configuration)",
        },
      },
      required: ["session_id"],
    },
  },
  ...discogsTools,
  ...explorationTools,
  ...bandcampTools,
  ...playerTools,
];

interface ToolArgs {
  // ranking profiles (#1192)
  profile?: string;
  surfaces?: string[];
  // tracks
  query?: string;
  mode?: TrackSearchMode;
  bpm_min?: number;
  bpm_max?: number;
  key?: string;
  star_rating?: number;
  year_min?: number;
  year_max?: number;
  genre?: string[];
  limit?: number;
  bpm_jump_threshold?: number;
  track_id?: string;
  username?: string;
  notes?: string;
  topic?: string;
  local_tags?: string;
  apple_music_url?: string;
  spotify_url?: string;
  youtube_url?: string;
  soundcloud_url?: string;
  page?: number;
  pageSize?: number;
  // albums
  release_id?: string;
  friend_id?: number;
  sort?: string;
  album_rating?: number;
  album_notes?: string;
  purchase_price?: number;
  condition?: string;
  library_identifier?: string;
  // playlists
  playlist_id?: string;
  name?: string;
  tracks?: string[];
  playlist?: Array<Record<string, unknown>>;
  visibility?: string;
  // ai search
  title?: string;
  artist?: string;
  album?: string;
  isrc?: string;
  // similarity, artists
  slug?: string;
  all_friends?: boolean;
  include_placeholders?: boolean;
  era?: string;
  country?: string;
  tags?: string;
  // record care
  copy_id?: number;
  action_id?: number;
  action_type?: RecordActionInput["action_type"];
  occurred_at?: string;
  occurred_at_precision?: RecordActionPrecision;
  sleeve_type?: SleeveType | "unknown";
  method?: CleaningMethod;
  status?: RecordCareStatus;
  overdue_days?: number;
  needs_sleeve?: SleeveType;
  include_voided?: boolean;
  offset?: number;
  // care sessions
  stack?: number;
  copies?: RecordCareCopyRef[];
  action_types?: RecordActionInput["action_type"][];
  size?: number;
  reset?: boolean;
  session_id?: number;
}

/** The estimate marker for an action; an exact time sends nothing. */
function precisionField(args: ToolArgs): { occurred_at_precision?: RecordActionPrecision } {
  return args.occurred_at_precision && args.occurred_at_precision !== "exact"
    ? { occurred_at_precision: args.occurred_at_precision }
    : {};
}

function jsonResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

/** One friend unless `all_friends`; artists are shared, their albums are not. */
function artistScope(args: ToolArgs): number | undefined {
  if (args.all_friends && args.friend_id !== undefined)
    throw new Error("Pass friend_id or all_friends, not both");
  return args.all_friends ? undefined : (args.friend_id ?? DEFAULT_FRIEND_ID);
}

function artistSlug(args: ToolArgs): string {
  if (typeof args.slug !== "string" || args.slug.trim().length === 0)
    throw new Error("slug is required and must be a nonempty string");
  return args.slug.trim();
}

/** Albums without the full entity: enough to identify, play or open them. */
function artistAlbumSummaries(page: ArtistPageResponse) {
  return page.albums.map((a) => ({
    release_id: a.release_id,
    friend_id: a.friend_id,
    title: a.title,
    artist: a.artist,
    year: a.year ?? null,
    original_year: a.original_year ?? null,
    label: a.label ?? null,
    library_identifier: a.library_identifier ?? null,
    credit: a.appears_on_tracks > 0 ? "appears_on" : "album",
    appears_on_positions: a.appears_on_positions,
    play_count: a.play_count,
  }));
}

async function recordHistory(copyId: number, friendId: number, includeVoided?: boolean) {
  const history = [];
  const pageSize = 200;
  let offset = 0;
  while (true) {
    const page = await client.listRecordActions(copyId, {
      friend_id: friendId,
      include_voided: includeVoided,
      limit: pageSize,
      offset,
    });
    history.push(...page.items);
    if (page.items.length < pageSize) return history;
    offset += pageSize;
  }
}

function formatDuration(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * One search_tracks result: the human summary, then ` | ` and space-separated
 * `key=value` refs in a fixed order (track_id, friend_id, duration, release_id).
 * Optional fields are omitted when absent, so a missing key means "unknown".
 */
/** A stored year as a number: the year columns are text, and "0" means unknown. */
function storedYear(value: string | number | null | undefined): number | null {
  const text = value == null ? "" : String(value).trim();
  if (!/^\d{4}$/.test(text)) return null;
  const year = Number(text);
  return year > 0 ? year : null;
}

type WithYears = { year?: string | number | null; original_year?: number | null };

/**
 * "Year: 1959 (this pressing 2024)" (#1338): the original year, from the
 * Discogs master, else the pressing year; the pressing only when it differs.
 */
export function yearLine(item: WithYears): string {
  const pressing = storedYear(item.year);
  const year = item.original_year ?? pressing;
  if (!year) return "";
  return pressing && pressing !== year
    ? `Year: ${year} (this pressing ${pressing})`
    : `Year: ${year}`;
}

/** " (1959)" after an album's name, by the original year, else the pressing year. */
export function yearSuffix(item: WithYears): string {
  const year = item.original_year ?? storedYear(item.year);
  return year ? ` (${year})` : "";
}

function formatTrackSearchLine(t: Track): string {
  const summary = `• ${t.title} - ${t.artist}${t.bpm ? ` (${t.bpm} BPM)` : ""}${t.key ? `, ${t.key}` : ""}${t.star_rating != null ? ` [★${t.star_rating}]` : ""}`;
  const duration = t.duration_seconds ? formatDuration(t.duration_seconds) : t.duration;
  const refs = [
    `track_id=${t.track_id}`,
    `friend_id=${t.friend_id}`,
    duration ? `duration=${duration}` : "",
    t.release_id ? `release_id=${t.release_id}` : "",
  ].filter(Boolean);
  return `${summary} | ${refs.join(" ")}`;
}

/**
 * Resolve track refs (`argName` is the tool argument they came from, for error
 * messages) to full tracks. The playlist route reads BPM from the request body,
 * so a bare `{ track_id, friend_id }` is hydrated here; fields the caller sent
 * override the stored ones.
 */
async function hydrateTrackRefs(
  items: Array<Record<string, unknown>>,
  argName: string,
): Promise<Track[]> {
  if (items.length === 0) {
    throw new Error(`${argName} must contain at least one track: [{ track_id, friend_id? }]`);
  }
  const refs = items.map((item, i) => {
    if (typeof item?.track_id !== "string" || item.track_id === "") {
      const hint =
        item && "id" in item
          ? " `id` is the numeric database ID, not the track ID; use the string `track_id` from search_tracks."
          : "";
      throw new Error(`${argName}[${i}] is missing \`track_id\` (non-empty string).${hint}`);
    }
    const friend_id = typeof item.friend_id === "number" ? item.friend_id : DEFAULT_FRIEND_ID;
    return { track_id: item.track_id, friend_id };
  });
  const found = await client.batchGetTracks(refs);
  const byRef = new Map(found.map((t) => [`${t.friend_id}:${t.track_id}`, t]));
  const missing = refs.filter((r) => !byRef.has(`${r.friend_id}:${r.track_id}`));
  if (missing.length > 0) {
    throw new Error(
      `Tracks not found: ${missing.map((r) => `${r.track_id} (friend_id ${r.friend_id})`).join(", ")}. Check track_id and friend_id.`,
    );
  }
  return items.map((item, i) => ({
    ...byRef.get(`${refs[i].friend_id}:${refs[i].track_id}`)!,
    ...item,
    ...refs[i],
  })) as Track[];
}

async function handleToolCall(name: string, args: ToolArgs) {
  if (PLAYER_TOOL_NAMES.includes(name)) {
    return handlePlayerTool(name, args as Record<string, unknown>, {
      resolveTracks: hydrateTrackRefs,
    });
  }
  if (DISCOGS_TOOL_NAMES.includes(name)) {
    return handleDiscogsTool(name, args as Record<string, unknown>, client);
  }
  if (BANDCAMP_TOOL_NAMES.includes(name)) {
    return handleBandcampTool(name, args as Record<string, unknown>, client);
  }
  if (EXPLORATION_TOOL_NAMES.includes(name)) {
    return handleExplorationTool(name, args as Record<string, unknown>, client);
  }
  switch (name) {
    case "search_artists": {
      const friendId = artistScope(args);
      return jsonResult(
        await client.searchArtists({
          ...(args.query ? { q: args.query } : {}),
          ...(friendId !== undefined ? { friend_id: friendId } : {}),
          ...(args.include_placeholders ? { include_placeholders: true } : {}),
          ...(args.limit !== undefined ? { limit: args.limit } : {}),
          ...(args.offset !== undefined ? { offset: args.offset } : {}),
        }),
      );
    }
    case "get_artist": {
      const page = await client.getArtist(artistSlug(args), artistScope(args));
      return jsonResult({
        artist: page.artist,
        aliases: page.aliases,
        counts: page.counts,
        genres: page.genres,
        collaborators: page.collaborators,
        albums: artistAlbumSummaries(page),
        top_tracks_by: page.top_tracks_by,
        top_tracks: page.top_tracks.slice(0, 20).map((t) => ({
          track_id: t.track_id,
          friend_id: t.friend_id,
          title: t.title,
          artist: t.artist,
          album: t.album,
          position: t.position ?? null,
          bpm: t.bpm ?? null,
          key: t.key ?? null,
          play_count: t.play_count,
        })),
      });
    }
    case "get_artist_albums": {
      const page = await client.getArtist(artistSlug(args), artistScope(args));
      return jsonResult({ artist: page.artist, albums: artistAlbumSummaries(page) });
    }
    case "get_similar_genres": {
      if (typeof args.slug !== "string" || args.slug.trim().length === 0) {
        throw new Error("slug is required and must be a nonempty string");
      }
      if (args.limit !== undefined && (!Number.isSafeInteger(args.limit) || args.limit < 1)) {
        throw new Error("limit must be a positive integer");
      }
      return jsonResult(await client.getSimilarGenres(args.slug, { limit: args.limit }));
    }
    case "log_record_action": {
      if ((args.release_id === undefined) === (args.copy_id === undefined)) {
        throw new Error("Supply exactly one of release_id or copy_id");
      }
      if (args.action_type === "sleeved" && !args.sleeve_type)
        throw new Error("sleeve_type is required for a sleeved action");
      if (args.action_type !== "sleeved" && args.sleeve_type)
        throw new Error("sleeve_type is only valid for a sleeved action");
      if (args.action_type !== "cleaned" && args.method)
        throw new Error("method is only valid for a cleaned action");
      const input = {
        friend_id: args.friend_id ?? DEFAULT_FRIEND_ID,
        action_type: args.action_type!,
        ...(args.copy_id !== undefined
          ? { copy_id: args.copy_id }
          : { release_id: args.release_id! }),
        ...(args.occurred_at ? { occurred_at: args.occurred_at } : {}),
        ...precisionField(args),
        ...(args.notes ? { notes: args.notes } : {}),
        ...(args.sleeve_type ? { sleeve_type: args.sleeve_type } : {}),
        ...(args.method ? { details: { method: args.method } } : {}),
      } as RecordActionInput;
      return jsonResult(await client.logRecordAction(input));
    }
    case "list_record_care":
      return jsonResult(
        await client.listRecordCare({
          friend_id: args.friend_id ?? DEFAULT_FRIEND_ID,
          status: args.status,
          overdue_days: args.overdue_days,
          needs_sleeve: args.needs_sleeve,
          sleeve_type: args.sleeve_type,
          limit: args.limit,
          offset: args.offset,
        }),
      );
    case "get_record_care_summary": {
      const owner = args.friend_id ?? DEFAULT_FRIEND_ID;
      const [summary, progress] = await Promise.all([
        client.getRecordCareSummary({
          friend_id: owner,
          overdue_days: args.overdue_days,
          needs_sleeve: args.needs_sleeve,
        }),
        client.getRecordCareProgress({ friend_id: owner }),
      ]);
      const { pace, ...rest } = progress;
      return jsonResult({ ...summary, progress: rest, pace });
    }
    case "log_care_session": {
      const owner = args.friend_id ?? DEFAULT_FRIEND_ID;
      if ((args.stack === undefined) === (args.copies === undefined)) {
        throw new Error("Supply exactly one of stack or copies");
      }
      let stackId: number | undefined;
      if (args.stack !== undefined) {
        const { items } = await client.listRecordCareStacks({ friend_id: owner, status: "open" });
        const open = items.find((s) => s.stack_no === args.stack);
        if (!open) {
          const current = items.find((s) => s.stack_no !== null);
          throw new Error(
            current
              ? `No open stack ${args.stack}; the open stack is ${current.stack_no}`
              : `No open stack ${args.stack}; call pull_care_stack first`,
          );
        }
        stackId = open.id;
      }
      return jsonResult(
        await client.logRecordCareSession({
          friend_id: owner,
          ...(stackId !== undefined ? { stack_id: stackId } : { copies: args.copies }),
          action_types: args.action_types!,
          source: "mcp",
          ...(args.occurred_at ? { occurred_at: args.occurred_at } : {}),
          ...precisionField(args),
          ...(args.notes ? { notes: args.notes } : {}),
          ...(args.sleeve_type && args.sleeve_type !== "unknown"
            ? { sleeve_type: args.sleeve_type }
            : {}),
          ...(args.method ? { details: { method: args.method } } : {}),
        }),
      );
    }
    case "get_care_queue":
      return jsonResult(
        await client.getRecordCareQueue({
          friend_id: args.friend_id ?? DEFAULT_FRIEND_ID,
          limit: args.limit,
          offset: args.offset,
        }),
      );
    case "pull_care_stack":
      return jsonResult(
        await client.pullRecordCareStack({
          friend_id: args.friend_id ?? DEFAULT_FRIEND_ID,
          ...(args.size ? { size: args.size } : {}),
          ...(args.reset ? { reset: true } : {}),
          source: "mcp",
        }),
      );
    case "discard_care_stack": {
      const owner = args.friend_id ?? DEFAULT_FRIEND_ID;
      const { items } = await client.listRecordCareStacks({ friend_id: owner, status: "open" });
      if (!items[0]) throw new Error("No open stack to discard");
      return jsonResult(await client.discardRecordCareStack(items[0].id, owner));
    }
    case "list_care_sessions":
      return jsonResult(
        await client.listRecordCareLog({
          friend_id: args.friend_id ?? DEFAULT_FRIEND_ID,
          limit: args.limit,
          offset: args.offset,
        }),
      );
    case "void_care_session":
      return jsonResult(
        await client.voidRecordCareSession(args.session_id!, args.friend_id ?? DEFAULT_FRIEND_ID),
      );
    case "get_record_copies": {
      const owner = args.friend_id ?? DEFAULT_FRIEND_ID;
      const copies = await client.listRecordCopies(owner, args.release_id!);
      return jsonResult(
        await Promise.all(
          copies.map(async (copy) => ({
            ...copy,
            history:
              copy.id === null ? [] : await recordHistory(copy.id, owner, args.include_voided),
          })),
        ),
      );
    }
    case "void_record_action":
      return jsonResult(
        await client.voidRecordAction(args.action_id!, args.friend_id ?? DEFAULT_FRIEND_ID),
      );
    case "search_tracks": {
      const filters: NonNullable<TrackSearchQuery["filters"]> = {};
      if (args.bpm_min != null) filters.bpm_min = args.bpm_min;
      if (args.bpm_max != null) filters.bpm_max = args.bpm_max;
      if (args.key) filters.key = args.key;
      if (args.star_rating != null) filters.star_rating = args.star_rating;
      if (args.year_min != null) filters.year_min = args.year_min;
      if (args.year_max != null) filters.year_max = args.year_max;
      if (args.genre?.length) filters.genre = args.genre;

      const result = await client.searchTracks({
        query: args.query ?? "",
        limit: args.limit ?? 10,
        mode: args.mode,
        filters: Object.keys(filters).length > 0 ? filters : undefined,
      });

      if (!result.tracks || result.tracks.length === 0) {
        return {
          content: [{ type: "text", text: `No tracks found matching "${args.query ?? ""}".` }],
        };
      }

      const list = result.tracks.map(formatTrackSearchLine).join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Found ${result.tracks.length} tracks${result.estimatedTotalHits > result.tracks.length ? ` (${result.estimatedTotalHits} total)` : ""}${result.degraded ? " (semantic search unavailable; keyword results only)" : ""}:\n\n${list}`,
          },
        ],
      };
    }

    case "get_track_details": {
      const track = await client.getTrack(args.track_id!, args.friend_id ?? DEFAULT_FRIEND_ID);
      const details = `
**${track.title}** by ${track.artist}
${track.album ? `Album: ${track.album}` : ""}
${yearLine(track)}

**Audio Analysis:**
- BPM: ${track.bpm ?? "Not analyzed"}
- Key: ${track.key ?? "Not analyzed"}
- Danceability: ${track.danceability ?? "N/A"}
- Duration: ${track.duration_seconds ? formatDuration(track.duration_seconds) : (track.duration ?? "N/A")}

**Mood:**
- Happy: ${track.mood_happy ?? 0}
- Sad: ${track.mood_sad ?? 0}
- Aggressive: ${track.mood_aggressive ?? 0}
- Relaxed: ${track.mood_relaxed ?? 0}

**Metadata:**
- Star Rating: ${track.star_rating ? `★${track.star_rating}/5` : "Not rated"}${track.other_ratings?.length ? ` (${track.other_ratings.map((o) => `${o.name} ★${o.rating}`).join(", ")})` : ""}
- Genres: ${track.genres?.join(", ") ?? "N/A"}
- Styles: ${track.styles?.join(", ") ?? "N/A"}
- Tags: ${track.local_tags ?? "None"}
${track.notes ? `- Notes: ${track.notes}` : ""}

**Platform URLs:**
${track.discogs_url ? `- Discogs: ${track.discogs_url}` : ""}
${track.spotify_url ? `- Spotify: ${track.spotify_url}` : ""}
${track.apple_music_url ? `- Apple Music: ${track.apple_music_url}` : ""}
${track.youtube_url ? `- YouTube: ${track.youtube_url}` : ""}
${track.soundcloud_url ? `- SoundCloud: ${track.soundcloud_url}` : ""}
      `.trim();
      return { content: [{ type: "text", text: details }] };
    }

    case "update_track": {
      await client.updateTrack(args.track_id!, {
        star_rating: args.star_rating,
        notes: args.notes,
        local_tags: args.local_tags,
        apple_music_url: args.apple_music_url,
        spotify_url: args.spotify_url,
        youtube_url: args.youtube_url,
        soundcloud_url: args.soundcloud_url,
      });
      return { content: [{ type: "text", text: "✓ Track updated successfully!" }] };
    }

    case "get_missing_apple_music": {
      const result = await client.getMissingAppleMusic(
        args.page ?? 1,
        args.pageSize ?? 50,
        args.username,
      );

      if (!result.tracks || result.tracks.length === 0) {
        return { content: [{ type: "text", text: "All tracks have Apple Music URLs!" }] };
      }

      const list = result.tracks
        .slice(0, 10)
        .map((t) => `• ${t.title} - ${t.artist}`)
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Tracks missing Apple Music URLs (${result.total} total, showing first 10):\n\n${list}`,
          },
        ],
      };
    }

    case "search_albums": {
      const result = await client.searchAlbums({
        q: args.query ?? "",
        sort: args.sort,
        limit: args.limit ?? 20,
        friend_id: args.friend_id,
        genre: args.genre,
        year_min: args.year_min,
        year_max: args.year_max,
      });

      if (!result.hits || result.hits.length === 0) {
        return { content: [{ type: "text", text: "No albums found." }] };
      }

      const list = result.hits
        .map(
          (a) =>
            `• ${a.title} — ${a.artist}${yearSuffix(a)} [${a.release_id}]${a.album_rating != null ? ` ★${a.album_rating}` : ""}`,
        )
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Found ${result.hits.length} albums${result.estimatedTotalHits > result.hits.length ? ` (${result.estimatedTotalHits} total)` : ""}:\n\n${list}`,
          },
        ],
      };
    }

    case "get_album_about": {
      return jsonResult(await client.getAlbumAbout(args.release_id!, args.friend_id!));
    }

    case "get_album": {
      const detail = await client.getAlbum(args.release_id!, args.friend_id!);
      const a = detail.album;

      const albumInfo = [
        `**${a.title}** by ${a.artist}`,
        yearLine(a),
        a.genres?.length ? `Genres: ${a.genres.join(", ")}` : "",
        a.styles?.length ? `Styles: ${a.styles.join(", ")}` : "",
        a.album_rating != null ? `Rating: ★${a.album_rating}/5` : "",
        a.condition ? `Condition: ${a.condition}` : "",
        a.purchase_price != null ? `Purchase price: $${a.purchase_price}` : "",
        a.library_identifier ? `Library ID: ${a.library_identifier}` : "",
        a.album_notes ? `Notes: ${a.album_notes}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const trackList = detail.tracks
        .map(
          (t, i) =>
            `${i + 1}. ${t.title}${t.bpm ? ` (${t.bpm} BPM)` : ""}${t.local_audio_url ? " ✓" : ""}`,
        )
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `${albumInfo}\n\nTracks (${detail.tracks.length}):\n${trackList}`,
          },
        ],
      };
    }

    case "update_album": {
      await client.updateAlbum(args.release_id!, args.friend_id!, {
        album_rating: args.album_rating,
        album_notes: args.album_notes,
        purchase_price: args.purchase_price,
        condition: args.condition,
        library_identifier: args.library_identifier,
      });
      return { content: [{ type: "text", text: "✓ Album updated successfully!" }] };
    }

    case "download_album": {
      const result = await client.downloadAlbum(args.release_id!, args.friend_id!);
      return {
        content: [
          {
            type: "text",
            text:
              result.tracksQueued === 0
                ? "No tracks need downloading (all already have audio files)."
                : `✓ Queued ${result.tracksQueued} track(s) for download.`,
          },
        ],
      };
    }

    case "add_to_wantlist": {
      const result = await client.addToWantlist(args.release_id!, {
        ...(args.notes ? { notes: args.notes } : {}),
        ...(args.topic ? { topic: args.topic } : {}),
      });
      const text =
        result.outcome === "not_imported"
          ? `⚠ Release ${result.release_id} is on the Discogs wantlist, but Groovenet could not import it yet (${result.error ?? "unknown error"}). The next Discogs import will pick it up.`
          : result.outcome === "unchanged"
            ? `Release ${result.release_id} was already wanted. Nothing changed.`
            : result.outcome === "restored"
              ? `✓ Release ${result.release_id} is back on the Discogs wantlist and wanted again.`
              : `✓ Added release ${result.release_id} to the Discogs wantlist; it is wanted now.`;
      return { content: [{ type: "text", text }] };
    }

    case "remove_from_wantlist": {
      const result = await client.removeFromWantlist(
        args.release_id!,
        args.topic ? { topic: args.topic } : {},
      );
      return {
        content: [
          {
            type: "text",
            text:
              result.outcome === "removed"
                ? `✓ Removed release ${result.release_id} from the Discogs wantlist; it is passed now.`
                : `Release ${result.release_id} is off the wantlist. Nothing changed here.`,
          },
        ],
      };
    }

    case "list_playlists": {
      const playlists = await client.listPlaylists();

      if (!playlists || playlists.length === 0) {
        return { content: [{ type: "text", text: "No playlists found." }] };
      }

      return {
        content: [
          {
            type: "text",
            text: `Your playlists:\n\n${playlists.map((p) => `• ${p.name} (ID: ${p.id}${p.owner_name ? `, ${p.owner_name}` : ""}${p.visibility === "private" ? ", private" : ""})`).join("\n")}`,
          },
        ],
      };
    }

    case "get_playlist": {
      const { track_refs } = await client.getPlaylistTracks(args.playlist_id!);

      if (!track_refs || track_refs.length === 0) {
        return { content: [{ type: "text", text: "Playlist is empty." }] };
      }

      const tracks = await client.batchGetTracks(track_refs);
      const list = tracks
        .map((t, i) => `${i + 1}. ${t.title} - ${t.artist}${t.bpm ? ` (${t.bpm} BPM)` : ""}`)
        .join("\n");

      return {
        content: [{ type: "text", text: `Playlist tracks (${tracks.length} total):\n\n${list}` }],
      };
    }

    case "create_playlist": {
      const visibility = args.visibility;
      if (visibility !== undefined && visibility !== "household" && visibility !== "private") {
        throw new Error("visibility must be household or private");
      }
      await client.createPlaylist(
        args.name!,
        args.tracks ?? [],
        args.friend_id ?? DEFAULT_FRIEND_ID,
        visibility ? { visibility } : {},
      );
      return {
        content: [
          {
            type: "text",
            text: `✓ Playlist "${args.name}" created${visibility === "private" ? " (private)" : ""}!${args.tracks?.length ? ` Added ${args.tracks.length} tracks.` : ""}`,
          },
        ],
      };
    }

    case "generate_ai_playlist": {
      const seeds = await hydrateTrackRefs(args.playlist ?? [], "playlist");
      const mode = args.mode as string | undefined;
      if (mode !== undefined && !PLAYLIST_MODES.includes(mode as PlaylistOptimizerMode)) {
        throw new Error(`mode must be one of ${PLAYLIST_MODES.join(", ")}`);
      }
      const profile = typeof args.profile === "string" && args.profile ? args.profile : undefined;
      const { tracks, ranking } = await client.optimizePlaylist(seeds, {
        ...(mode ? { mode: mode as PlaylistOptimizerMode } : {}),
        ...(profile ? { profile: profile as RankingRef } : {}),
      });
      const orderedBy = ranking
        ? `, ordered by ${ranking.name}${ranking.fallback ? " (unreadable, ordered as Default)" : ""}`
        : "";
      const list = tracks
        .map((t, i) => `${i + 1}. ${t.title} - ${t.artist} (${t.bpm ?? "?"} BPM, ${t.key ?? "?"})`)
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `✓ AI-generated playlist (${tracks.length} tracks${orderedBy}):\n\n${list}`,
          },
        ],
      };
    }

    case "get_playlist_tracks": {
      const { track_refs } = await client.getPlaylistTracks(args.playlist_id!);
      return {
        content: [
          {
            type: "text",
            text: `Playlist track IDs:\n${track_refs.map((r) => r.track_id).join("\n")}`,
          },
        ],
      };
    }

    case "check_playlist": {
      if (typeof args.playlist_id !== "string" || args.playlist_id.trim().length === 0) {
        throw new Error("playlist_id is required and must be a nonempty string");
      }
      if (
        args.bpm_jump_threshold !== undefined &&
        (typeof args.bpm_jump_threshold !== "number" ||
          !Number.isFinite(args.bpm_jump_threshold) ||
          args.bpm_jump_threshold < 0)
      ) {
        throw new Error("bpm_jump_threshold must be a non-negative number");
      }
      return jsonResult(
        await client.checkPlaylist(args.playlist_id, { bpmJumpThreshold: args.bpm_jump_threshold }),
      );
    }

    case "get_friends": {
      const friends = await client.getFriends();

      if (friends.length === 0) {
        return { content: [{ type: "text", text: "No friends added yet." }] };
      }

      return {
        content: [
          {
            type: "text",
            text: `Your friends:\n${friends.map((f) => `• ${f.username} (ID: ${f.id})`).join("\n")}`,
          },
        ],
      };
    }

    case "add_friend": {
      await client.addFriend(args.username!);
      return { content: [{ type: "text", text: `✓ Added ${args.username} as a friend!` }] };
    }

    case "search_apple_music": {
      const result = await client.searchAppleMusic({
        title: args.title,
        artist: args.artist,
        album: args.album,
        isrc: args.isrc,
      });

      if (!result.results || result.results.length === 0) {
        return { content: [{ type: "text", text: "No results found on Apple Music." }] };
      }

      const list = (result.results as Array<Record<string, string>>)
        .slice(0, 5)
        .map(
          (r) =>
            `• ${r.trackName ?? r.title} - ${r.artistName ?? r.artist} (${r.collectionName ?? r.album})`,
        )
        .join("\n");

      return { content: [{ type: "text", text: `Apple Music results:\n\n${list}` }] };
    }

    case "search_youtube": {
      const result = await client.searchYoutube({
        title: args.title,
        artist: args.artist,
      });

      if (!result.results || result.results.length === 0) {
        return { content: [{ type: "text", text: "No results found on YouTube." }] };
      }

      const list = (result.results as Array<Record<string, string>>)
        .slice(0, 5)
        .map((r) => `• ${r.title} - ${r.channel}`)
        .join("\n");

      return { content: [{ type: "text", text: `YouTube results:\n\n${list}` }] };
    }

    case "get_recommendations": {
      const profile = typeof args.profile === "string" && args.profile ? args.profile : undefined;
      const result = await client.getRecommendationCandidates(
        args.track_id!,
        args.friend_id ?? DEFAULT_FRIEND_ID,
        {
          limit_identity: args.limit ?? 20,
          limit_audio: args.limit ?? 20,
          ...(profile ? { breakdown: true, ranker: profile as RankingRef } : {}),
        },
      );

      if (!result.candidates || result.candidates.length === 0) {
        return { content: [{ type: "text", text: "No recommendations found." }] };
      }

      // With a profile: its passing candidates, best first.
      const candidates = profile
        ? result.candidates
            .filter((c) => c.ranking?.passed)
            .sort((a, b) => (b.ranking?.score ?? 0) - (a.ranking?.score ?? 0))
        : result.candidates;
      const header = profile
        ? `Ranked by ${result.ranking?.config ?? profile}${result.ranking?.fallback ? " (unreadable, ranked as Default)" : ""}: ${candidates.length} of ${result.candidates.length} pass its constraints`
        : null;

      const list = candidates
        .map((c) => {
          const identity = c.simIdentity != null ? ` id:${c.simIdentity.toFixed(3)}` : "";
          const audio = c.simAudio != null ? ` vibe:${c.simAudio.toFixed(3)}` : "";
          return `• ${c.trackId}  ${c.metadata.title} — ${c.metadata.artist}${c.metadata.bpm ? ` (${c.metadata.bpm} BPM)` : ""}${c.metadata.key ? `, ${c.metadata.key}` : ""}${identity}${audio}`;
        })
        .join("\n");

      const { stats } = result;
      return {
        content: [
          {
            type: "text",
            text: `Recommendations (${result.candidates.length} candidates, identity:${stats.identityCount} vibe:${stats.audioCount} union:${stats.unionCount}):\n${header ? `${header}\n` : ""}\n${list}`,
          },
        ],
      };
    }

    case "list_providers": {
      const { providers } = await client.listDownloadProviders();
      if (providers.length === 0) {
        return { content: [{ type: "text", text: "No download provider has registered." }] };
      }
      const lines = providers.map((p) => {
        const checks = (p.health.checks ?? []).map(
          (check) => `${check.label}: ${check.state.replace(/_/g, " ")}`,
        );
        const notes = [
          p.state,
          p.routable ? "routable" : "not routed",
          ...(p.enabled ? [] : ["disabled"]),
          `heartbeat ${p.heartbeat_age_seconds}s ago`,
          `queue ${p.queue_depth}`,
          ...(p.detail ? [p.detail] : []),
          ...checks,
        ];
        return `• ${p.id}  ${p.name} ${p.version} (${notes.join("; ")})`;
      });
      return { content: [{ type: "text", text: `Download providers:\n\n${lines.join("\n")}` }] };
    }

    case "list_ranking_profiles": {
      const result = await client.listRankingProfiles(args.friend_id ?? DEFAULT_FRIEND_ID);
      const surfaces = ["suggestions", "related", "recommendations"] as const;
      const lines = result.profiles.map((p) => {
        const on = surfaces.filter((surface) => result.active[surface] === p.id);
        const notes = [
          p.kind,
          ...(p.invalid ? ["unreadable, ranks as Default"] : []),
          ...(on.length ? [`active on ${on.join(", ")}`] : []),
        ];
        return `• ${p.id}  ${p.name} (${notes.join("; ")})${p.description ? ` — ${p.description}` : ""}`;
      });
      return {
        content: [{ type: "text", text: `Ranking profiles:\n\n${lines.join("\n")}` }],
      };
    }

    case "set_ranking_profile": {
      if (typeof args.profile !== "string" || !args.profile) {
        throw new Error("profile is required");
      }
      const result = await client.setActiveRankingProfile(
        args.friend_id ?? DEFAULT_FRIEND_ID,
        args.profile,
        args.surfaces as RankingSurface[] | undefined,
      );
      const on = Object.entries(result.active)
        .map(([surface, id]) => `${surface}: ${id}`)
        .join(", ");
      return { content: [{ type: "text", text: `✓ Ranking profiles now ${on}` }] };
    }

    case "find_similar_identity": {
      const result = await client.findSimilarIdentity(
        args.track_id!,
        args.friend_id ?? DEFAULT_FRIEND_ID,
        { limit: args.limit, era: args.era, country: args.country, tags: args.tags },
      );

      if (!result.tracks || result.tracks.length === 0) {
        return { content: [{ type: "text", text: "No similar tracks found." }] };
      }

      const list = result.tracks
        .map(
          (t) =>
            `• ${t.title} — ${t.artist} (${t.album})${t.bpm ? ` BPM:${t.bpm}` : ""}${t.key ? `, ${t.key}` : ""} [dist: ${Number(t.distance).toFixed(4)}]`,
        )
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Similar identity tracks (${result.count} found):\n\n${list}`,
          },
        ],
      };
    }

    case "find_similar_vibe": {
      const result = await client.findSimilarVibe(
        args.track_id!,
        args.friend_id ?? DEFAULT_FRIEND_ID,
        { limit: args.limit },
      );

      if (!result.tracks || result.tracks.length === 0) {
        return { content: [{ type: "text", text: "No similar tracks found." }] };
      }

      const list = result.tracks
        .map(
          (t) =>
            `• ${t.title} — ${t.artist} (${t.album})${t.bpm ? ` BPM:${t.bpm}` : ""}${t.key ? `, ${t.key}` : ""}${t.danceability ? `, dance:${t.danceability}` : ""} [dist: ${Number(t.distance).toFixed(4)}]`,
        )
        .join("\n");

      return {
        content: [
          {
            type: "text",
            text: `Similar vibe tracks (${result.count} found):\n\n${list}`,
          },
        ],
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

// Create and start server
const server = new Server(
  { name: "groovenet-dj", version: "1.0.0" },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  try {
    return await handleToolCall(request.params.name, (request.params.arguments ?? {}) as ToolArgs);
  } catch (error: unknown) {
    captureException(error);
    return {
      content: [
        {
          type: "text",
          text: `Error: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Groovenet MCP Server running on stdio");
}

main().catch((error: unknown) => {
  captureException(error);
  console.error("Fatal error in main():", error);
  process.exit(1);
});
