---
title: MCP server
description: Connect an MCP client to your GrooveNet collection.
---

## Tools

### Tracks

| Tool                      | Description                                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `search_tracks`           | Search by title, artist, genre, BPM, key, or rating; each result carries `track_id`, `friend_id`, duration and `release_id` refs for `create_playlist`, `get_track_details` and `generate_ai_playlist` |
| `get_track_details`       | Full track info including audio analysis and mood scores                                                                                                                                               |
| `update_track`            | Update rating, notes, tags, or platform URLs                                                                                                                                                           |
| `get_missing_apple_music` | Find tracks without Apple Music URLs                                                                                                                                                                   |

### Albums

| Tool                   | Description                                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------------------------- |
| `search_albums`        | Search/list albums (sort by date, year, title, rating)                                                     |
| `get_album`            | Album details + full track list                                                                            |
| `update_album`         | Update rating, notes, condition, purchase price, library ID                                                |
| `download_album`       | Queue all missing tracks for download                                                                      |
| `add_to_wantlist`      | Add a release to the owner's real Discogs wantlist; it is wanted in Groovenet at once (owner profile only) |
| `remove_from_wantlist` | Take a release off the Discogs wantlist; its album becomes passed (owner profile only)                     |

### Discogs exploration

Real Discogs data for digging outside the library, each result marked owned / wanted / passed against
the owner's library. Cached on the server; needs its Discogs token and the owner profile.

| Tool                         | Description                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- |
| `discogs_artist_discography` | An artist's albums (Discogs ID or library slug), oldest first, with have/want counts and library status |
| `discogs_label_releases`     | A label's catalogue (Discogs ID, or a label name or slug from the library), grouped to masters          |
| `discogs_search`             | Masters by Discogs style and/or genre, year range and country, sorted by want, have, year or title      |
| `discogs_master`             | A master's styles, tracklist, year and counts; `include_versions` lists its vinyl pressings             |

### Bandcamp

| Tool                   | Description                                                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bandcamp_discography` | An artist's Bandcamp releases (library slug or Discogs ID), each marked owned / wanted / passed and Discogs master or Bandcamp-only. Owner profile; logs the artist as viewed (`topic`) |

It needs the artist's Bandcamp link on their Discogs profile and **never guesses or searches** for a
page: no link answers `state: no_link`, and a library with Bandcamp lookup off (Settings → Libraries)
answers `disabled`. Reads one paced `/music` page and caches it for a week (`refresh` reads again).
Run `discogs_artist_discography` first so releases can be matched to Discogs masters.

### Exploration log

Every step of a dig, per profile, so the next dig carries on where the last one stopped and never
re-suggests what you dismissed. `add_to_wantlist` and `remove_from_wantlist` take a `topic` and log
themselves.

| Tool                     | Description                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_explorations`       | A dig (or recent activity) summarised per record: shown count, latest decision, notes. Read first                                                   |
| `get_exploration_topics` | Every dig with its counts by kind and last activity                                                                                                 |
| `log_exploration`        | Log shown, viewed, passed, not interested, already have or a note (owner profile)                                                                   |
| `explore_genre`          | Albums you don't have in a genre or Discogs style, ranked by your taste there, each with its reason. The picks returned are logged as shown (#1438) |

### Playlists

| Tool                   | Description                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_playlists`       | List all playlists                                                                                                                                                                                                                                                                                                  |
| `get_playlist`         | Playlist tracks with full metadata                                                                                                                                                                                                                                                                                  |
| `create_playlist`      | Create a new playlist                                                                                                                                                                                                                                                                                               |
| `generate_ai_playlist` | Reorder tracks for smooth BPM/key/mood transitions. Takes `playlist: [{ track_id, friend_id? }]` (string `track_id`, not the numeric `id`) and optional `mode` (`genetic`, `greedy`, `cohesive_blocks`); BPM and other track data are looked up. Tracks need a BPM and audio-vibe embedding or the error lists them |
| `get_playlist_tracks`  | Raw track IDs for a playlist                                                                                                                                                                                                                                                                                        |

### Friends

| Tool          | Description                |
| ------------- | -------------------------- |
| `get_friends` | List friends and their IDs |
| `add_friend`  | Add a friend by username   |

### Genre discovery

| Tool                 | Description                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `get_similar_genres` | Ranked related genres to widen a playlist's genre choice or explain genre neighbourhoods |

`get_similar_genres` takes a required `slug` (a genre slug such as `cumbia`, or
an id) and an optional positive integer `limit` (server default: 20). Returns
the raw `{ genre, related }` API data as JSON text, including scores and
taxonomy, NPMI, and shared-album signals. Similarity uses every collection;
scores and signals can be absent for the taxonomy-sibling fallback.

### Player

Controls the local playback daemon (`groovenet player start --detach`) over its
Unix socket. These tools only work when the MCP server runs on the same machine
as the daemon, and they never start it.

| Tool                                                              | Description                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `player_status`                                                   | Status, current track (BPM, key), position/duration, volume and the queue with zero-based indexes and entry ids                      |
| `player_play`                                                     | Start or resume; optional `index` jumps to a queue position                                                                          |
| `player_pause`, `player_resume`, `player_next`, `player_previous` | Transport controls                                                                                                                   |
| `player_seek`                                                     | Seek to `seconds` in the current track                                                                                               |
| `player_volume`                                                   | Set `volume` (0-100)                                                                                                                 |
| `player_queue_list`                                               | The queue with indexes and entry ids                                                                                                 |
| `player_queue_add`                                                | Append tracks: exactly one of `query`, `playlist_id`, or `tracks` (`[{ track_id, friend_id? }]` refs, as printed by `search_tracks`) |
| `player_queue_remove`                                             | Remove an entry by `id` or zero-based `index`                                                                                        |
| `player_devices`, `player_select_device`                          | List audio outputs; switch to one by `device_id`                                                                                     |

Typical flow: `search_tracks` → `player_queue_add` with the refs →
`player_play`. With no daemon running (or a stale socket) every player tool
returns an error telling you to run `groovenet player start --detach`.

### External Search

| Tool                 | Description                                   |
| -------------------- | --------------------------------------------- |
| `search_apple_music` | Search Apple Music by title/artist/album/ISRC |
| `search_youtube`     | Search YouTube Music by title/artist          |

## Setup

From the repo root, install all workspace dependencies and build:

```bash
just bootstrap
just build-packages
```

To rebuild only the MCP adapter after its client and player dependencies have been built:

```bash
npm run build --workspace=mcp-server
```

Set the environment for the process. The server loads `.env` from its working directory, not automatically from `mcp-server/`:

```
API_BASE=http://localhost:3000/api
# API_KEY=your-key-if-needed
```

| Variable                      | Description                                                                                                                                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE`                    | Groovenet API URL (default `http://localhost:3000/api`)                                                                                                                                                                                                     |
| `API_KEY`                     | Optional API key                                                                                                                                                                                                                                            |
| `GROOVENET_CA_CERT`           | Optional path to a PEM CA bundle to trust (private CA); verification stays on                                                                                                                                                                               |
| `DEFAULT_FRIEND_ID`           | Friend used when a tool call omits `friend_id` (default `1`). **Set it to your library's friend id:** with the default, care tools such as `get_care_queue` and `list_care_sessions` read friend 1's data and come back empty for any other library (#1686) |
| `GROOVENET_PLAYER_SOCKET`     | Player daemon socket (default `~/.groovenet/player/player.sock`, the CLI's path)                                                                                                                                                                            |
| `GROOVENET_PLAYER_TIMEOUT_MS` | Per-request limit for player calls (default `15000`)                                                                                                                                                                                                        |

### Private CA (self-signed or Caddy local CA)

If `API_BASE` is HTTPS signed by a private CA, set `GROOVENET_CA_CERT` to its PEM
file; the server verifies the certificate against it. An unreadable path stops the
server at startup with an error naming the file. Alternatively set Node's
`NODE_EXTRA_CA_CERTS`, which needs no Groovenet setting. The server does not read
`~/.groovenet/config.json`, so `ca_cert` there does not apply. Caddy's local root
CA is `pki/authorities/local/root.crt` under its data directory (for the official
Docker image, `/data/caddy/pki/authorities/local/root.crt`; on macOS,
`~/Library/Application Support/Caddy/pki/authorities/local/root.crt`). There is no
option to switch verification off.

## Register with an MCP client

```bash
claude mcp add --transport stdio --scope project groovenet \
  -- node /path/to/groovenet/mcp-server/build/index.js
```

For remote access over Tailscale, set `API_BASE` to point at your server:

```bash
claude mcp add --transport stdio --scope user groovenet \
  -- env API_BASE=http://groovenet.tail1234.ts.net/api \
     node /path/to/groovenet/mcp-server/build/index.js
```

Verify:

```bash
claude mcp list
```

## Example requests

- "Search for techno tracks between 128-132 BPM in A minor"
- "What genres are similar to cumbia so I can widen this playlist?"
- "Show me my highest rated albums"
- "What albums were added most recently?"
- "Download all missing tracks for album 1234567"
- "Create a playlist called 'Deep House Sunday' with my top rated tracks"
- "Generate an AI playlist starting with these tracks"
- "What tracks am I missing Apple Music URLs for?"
- "Search Apple Music for 'Plastikman - Spastik'"

## More collection tools

- `check_playlist`: duration, BPM jumps, key clashes, repeated records and vinyl side order.
- `get_recommendations`: collection recommendations.
- `find_similar_identity`, `find_similar_vibe`: similarity by identity or audio vibe.
- `log_record_action`, `list_record_care`, `get_record_care_summary`, `get_record_copies`, `void_record_action`: physical-copy care and history. `get_record_care_summary` also returns cleaning `progress` and `pace`.
- `get_care_queue`, `pull_care_stack`, `discard_care_stack`: the to-do queue and the stack of ten being cleaned ("pull my next stack").
- `log_care_session`, `list_care_sessions`, `void_care_session`: log care for a whole stack (`stack` number) or a `copies` list in one undoable session, optionally several `action_types` at once (cleaned + sleeved). Use `log_record_action` for a single record.

The MCP process reads environment settings, not the CLI's saved config. `SENTRY_DSN` and `SENTRY_RELEASE` optionally enable exception reporting. Run it on the local player's machine for player tools; other tools reach the server over HTTP.
