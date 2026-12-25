# mcp-server

Exposes the collection to Claude Code over the Model Context Protocol. A thin
adapter — all HTTP work goes through `@groovenet/client`, with no bespoke calls.

## Configuration

Environment only; it runs as a daemon and does **not** read
`~/.groovenet/config.json` the way the CLI does.

|                               |                                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_BASE`                    | required                                                                                                                                            |
| `API_KEY`                     | optional                                                                                                                                            |
| `DEFAULT_FRIEND_ID`           | optional                                                                                                                                            |
| `GROOVENET_CA_CERT`           | optional; PEM CA bundle path for an internal CA. Verification stays on; an unreadable path fails startup naming it (`test/caCert.test.mjs`)         |
| `SENTRY_DSN`                  | optional; enables exception reporting                                                                                                               |
| `SENTRY_RELEASE`              | optional; release label (defaults to the root package version)                                                                                      |
| `GROOVENET_PLAYER_SOCKET`     | optional; player daemon socket, default `~/.groovenet/player/player.sock` (from `defaultPlayerPaths()` in `@groovenet/player`, shared with the CLI) |
| `GROOVENET_PLAYER_TIMEOUT_MS` | optional; per-request limit for player calls, default 15000 (tests shorten it)                                                                      |

Register it:

```bash
claude mcp add --transport stdio --scope project groovenet \
  -- node /path/to/mcp-server/build/index.js
```

## Tools

Tools, grouped:

- **tracks** — `search_tracks`, `get_track_details`, `update_track`,
  `get_missing_apple_music`
- **albums** — `search_albums`, `get_album`, `update_album`, `download_album`,
  `add_to_wantlist`, `remove_from_wantlist` (#1416: they change the owner's real
  Discogs wantlist; owner profile only)
- **playlists** — `list_playlists`, `get_playlist`, `get_playlist_tracks`,
  `check_playlist`, `create_playlist`, `generate_ai_playlist`
- **artists** — `search_artists`, `get_artist`, `get_artist_albums` (one
  friend's collection, `DEFAULT_FRIEND_ID` unless `friend_id` or
  `all_friends`; compact summaries, not whole entities)
- **friends** — `get_friends`, `add_friend`
- **discovery** — `get_recommendations` (optional `profile`: ranked best first by
  that ranking profile, constraint failures left out), `find_similar_identity`,
  `find_similar_vibe`, `get_similar_genres`
- **download providers** (#1676) — `list_providers`
- **ranking profiles** (#1192) — `list_ranking_profiles`, `set_ranking_profile`
  (changes the app's active profile; `get_recommendations` with `profile` tries
  one without changing anything)
- **discogs** (#1418, `src/discogs.ts`) — `discogs_artist_discography`,
  `discogs_label_releases`, `discogs_search`, `discogs_master`: real Discogs data,
  read-only and cached on the server, marked owned/wanted/passed. Their
  descriptions tell the model to prefer them over its memory; keep that wording.
- **exploration log** (#1437, `src/explorations.ts`) — `get_explorations`
  (summarised per subject by `summariseEvents`, not a raw event dump),
  `get_exploration_topics`, `log_exploration` (one event per subject). Its
  description tells a model starting a dig to call it first; keep that wording.
  `add_to_wantlist`/`remove_from_wantlist` take `topic` and are logged by the server.
  `explore_genre` (#1438, same file, so `index.ts` needs no change) asks `POST /api/explore` with
  `wait: true`: picks for a genre or Discogs style, ranked by taste, rendered by `summariseExplore`
  with each pick's reason and the ids to want it by. The server logs the page as shown (source
  `mcp`). Its description tells the model to quote reasons and prefer it over memory; keep that.
- **bandcamp** (#1430, `src/bandcamp.ts`) — `bandcamp_discography`: an artist's Bandcamp
  releases, matched to the library and the cached Discogs discography. Its description says it
  needs the artist's Discogs Bandcamp link and never guesses or searches; keep that wording.
- **external** — `search_apple_music`, `search_youtube`
- **records** — `log_record_action`, `list_record_care`,
  `get_record_care_summary`, `get_record_copies` (with history),
  `void_record_action`; stacks and sessions: `get_care_queue`,
  `pull_care_stack`, `discard_care_stack`, `log_care_session` (`stack` number or
  `copies`, source `mcp`), `list_care_sessions`, `void_care_session`
- **player** — `player_status`, `player_play`, `player_pause`, `player_resume`,
  `player_next`, `player_previous`, `player_seek`, `player_volume`,
  `player_queue_list`, `player_queue_add`, `player_queue_remove`,
  `player_devices`, `player_select_device`

The player tools (`src/player.ts`) drive the local daemon through
`PlayerControlClient` from `@groovenet/player`; the protocol is not
reimplemented here. Each call opens a connection, sends its request(s) and
closes it (also on errors and timeouts). They stay one tool per action, not an
`action` enum, so a user can allow read-only `player_status`/`player_queue_list`
without allowing transport or queue changes. A missing daemon or stale socket is
reported as an error saying to run `groovenet player start --detach`; the server
never starts a daemon. `player_queue_add` with `tracks` takes the same refs as
`generate_ai_playlist` and hydrates them with `batchGetTracks` (shared
`hydrateTrackRefs`) before sending `queue.addTrack`. Indexes are zero-based, as
in the daemon protocol. These tools only work when the server runs on the
daemon's machine.

`generate_ai_playlist` takes refs (`{ track_id, friend_id? }`), not track
objects: the handler hydrates them with `batchGetTracks` because the route reads
BPM from the request body. An item with `id` but no `track_id` is rejected,
never mapped — `id` is the numeric database ID, not the track ID. Server
`details`/`invalid` come through in the error via `GroovenetClient`. Its
`profile` orders by a ranking profile instead of the library's active
`playlists` one, and the reply says which profile ordered it (#1193).

## Build

```bash
just build-packages     # client → player → cli → mcp-server, in that order
```

The client and player must be built first; this package imports their compiled output.

## Gotchas

- ESLint uses the shared Node config in the repository root; CI and pre-commit
  both cover this package.
- Tool descriptions are what the model sees. Treat them as part of the
  interface, not as comments.

## Household API tokens (#1282)

`GROOVENET_TOKEN` optionally supplies `Authorization: Bearer` for app requests.
Without it, requests retain their existing authentication behaviour. The CLI
also accepts a token through `groovenet config set api_key <token>`; config output
redacts it. The TypeScript client reuses `apiKey` (the environment alias overrides it);
the Python client accepts the optional `token` keyword. Remote player credentials
remain in `player_api_key`: either the legacy player key or a scoped household token.
