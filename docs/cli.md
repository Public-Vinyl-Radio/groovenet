---
title: CLI guide and reference
description: Install, configure and use the groovenet command-line client.
---

Command-line interface for managing your [Groovenet](https://github.com/Public-Vinyl-Radio/groovenet) DJ collection — search tracks and albums, manage playlists and friends, and control server-side playback, all from the terminal.

## Install

```bash
npm install -g @groovenet/cli
```

Requires **Node.js ≥ 22.12**. The binary is `groovenet`.

## Configure

Point the CLI at your Groovenet API (stored in `~/.groovenet/config.json`):

```bash
groovenet config set api_base https://your-groovenet-host/api
groovenet config set api_key <token>   # if your instance requires auth
```

### Trusting a private CA

If your instance serves HTTPS from a private or self-signed CA (for example Caddy's
local CA for `*.home.arpa`), keep certificate verification on and tell Groovenet
which CA to trust. Pick one:

```bash
# Per Groovenet: stored in ~/.groovenet/config.json (the path is made absolute).
groovenet config set ca_cert /path/to/root.crt

# Or per shell / service, which overrides ca_cert:
export GROOVENET_CA_CERT=/path/to/root.crt

# Or with no Groovenet setting at all; Node adds the CA to its built-in roots:
export NODE_EXTRA_CA_CERTS=/path/to/root.crt
```

`ca_cert` and `GROOVENET_CA_CERT` name a PEM bundle that is trusted for your
Groovenet host, **in place of** Node's built-in roots for those requests (use
`NODE_EXTRA_CA_CERTS` to add to them). An unreadable path fails with an error
naming it. The local player passes the same bundle to mpv as `--tls-ca-file`.

Caddy's local root CA is the public `root.crt`; never copy `root.key`. It lives
under Caddy's data directory at `pki/authorities/local/root.crt`:

| Caddy runs as           | Path                                                                                                                                         |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker (official image) | `/data/caddy/pki/authorities/local/root.crt` in the container (`docker cp` it out)                                                           |
| Linux service or user   | `~/.local/share/caddy/pki/authorities/local/root.crt` (the `caddy` user's home for a service, often `/var/lib/caddy/.local/share/caddy/...`) |
| macOS                   | `~/Library/Application Support/Caddy/pki/authorities/local/root.crt`                                                                         |

`caddy trust` installs it in the machine's trust store, which Node does not read;
point `ca_cert` at the file instead. Copy `root.crt` to each machine that runs
the CLI or MCP server.

> **Breaking change.** `insecure_tls` (and the client's `insecureTls`) was removed
> because it disabled verification entirely. A config that still has
> `"insecure_tls": true` now fails with a message pointing here; delete the key
> and set `ca_cert` instead.

## Usage

```bash
groovenet tracks search "miles davis"     # search tracks
groovenet tracks search --genre latin     # Latin and every subgenre (cumbia, salsa, …)
groovenet genres similar cumbia --limit 5 # related genres, scores, and signals
groovenet albums search "kind of blue"    # browse albums
groovenet playlists list                  # list playlists
groovenet playlists log-spins 176         # log the latest performance as spins
groovenet friends list                    # manage the friends system
groovenet player start --detach           # start local headless audio playback
groovenet player                         # open the interactive player (TTY)
groovenet player --search "bpm:120"       # start the TUI with search results
groovenet player --playlist 176          # start the TUI with a playlist queued
groovenet player queue add "miles davis"  # search and queue downloaded tracks
groovenet player play                     # start or resume playback
groovenet fingerprint-library             # index reference audio for matching
groovenet sets derive set.mp3 --playlist 176  # tracklist + diff from a set recording
```

Collection queries and non-interactive player commands accept `--json` for machine-readable output:

```bash
groovenet tracks search "bpm:120" --json | jq '.[].track_id'
```

Run `groovenet --help` (or `groovenet <command> --help`) for the full command reference.

## Terminal album art

The player shows covers in Now Playing, album previews, and roomy playlist previews.
Kitty artwork uses transparent padding to preserve proportions without black borders.
Local uploaded/embedded artwork takes priority over the album thumbnail; playlists use
the set cover, then full track artwork and list thumbnails, trying alternate covers if a URL fails. Missing or failed artwork keeps `ART`.

Ghostty and Kitty use the Kitty graphics protocol with Unicode placeholders. Ink
lays these out as text, so art moves and clears with the card on redraws, resizing,
help, and view changes. Source images and resized results are cached in memory for
the TUI session (16 sources of at most 4 MiB each; 32 resized results). Fetches time
out after five seconds, and a late result cannot replace the newly selected cover.

For Ghostty/Kitty inside tmux (including Herdr sessions backed by tmux), enable
passthrough in your tmux configuration:

```text
set -g allow-passthrough on
```

The CLI reads this setting for its pane; it never changes it. If passthrough is
disabled or cannot be checked, it uses colour half-blocks when true colour is
advertised. Other true-colour terminals also use half-blocks. Non-TTY output,
`NO_COLOR`, monochrome terminals, and the small playback strip keep the placeholder
or omit the art slot. Native iTerm2 and Sixel image protocols are not used.

Override detection for a terminal or multiplexer:

```bash
GROOVENET_TUI_ART=blocks groovenet player  # colour half-blocks, no passthrough needed
GROOVENET_TUI_ART=off groovenet player     # placeholder only
GROOVENET_TUI_ART=kitty groovenet player   # outer terminal supports Kitty placeholders
```

`auto` is the default. The `kitty` override still checks tmux passthrough and honours
`NO_COLOR`. Screen/Zellij use the fallback; nested multiplexers are not detected.
Use a current Ghostty release: [Ghostty #13056](https://github.com/ghostty-org/ghostty/issues/13056)
reports incorrect placeholder sizing in 1.3.1. Use `blocks` if your version shows
this. After attaching the session in a different terminal client, restart the TUI
to upload its images there. This is independent of `player --artwork`, which opens
mpv's separate artwork window.

## Commands

| Command               | Description                                                                          |
| --------------------- | ------------------------------------------------------------------------------------ |
| `config`              | Manage CLI configuration (`api_base`, `api_key`, `ca_cert`, `now_playing_target`, …) |
| `tracks`              | Search and manage tracks                                                             |
| `albums`              | Browse and manage albums                                                             |
| `playlists`           | Manage playlists                                                                     |
| `friends`             | Manage the friends system                                                            |
| `genres`              | Find similar genres and reconcile track tags onto the taxonomy                       |
| `artists`             | Link existing albums and tracks to shared artists, with a review queue               |
| `fingerprint-library` | Build the reference fingerprint index used to recognise vinyl as it plays            |
| `files`               | Probe local audio files and record their format and source                           |
| `sets`                | Derive a corrected tracklist from a recording of a set, and diff it against the plan |
| `player`              | Start, control, and stop local headless playback through the player daemon           |
| `records`             | Log record care and manage physical copies                                           |
| `vinyl`               | Inspect ingest, detections and spin aggregation                                      |
| `embeddings`          | Inspect and manage collection embeddings                                             |
| `status`              | One-line now-playing segment for tmux and status bars                                |
| `now-playing`         | `enable` / `disable` / `status` a macOS login item for the Now Playing helper        |

### Record care

`records` logs care for one record, or a whole stack of ten at a time. The
numbers are the ones the Chores page shows ("STACK 2").

```bash
groovenet records progress              # 10 / 414 cleaned · stack 2 of 42 next · 3.5 stacks/week → 2027-03-01
groovenet records queue --group spun    # spun | new | backlog; --limit n
groovenet records stack                 # pull the next stack, or show the open one
groovenet records stack --size 5        # a smaller new stack
groovenet records clean --stack 2       # log every record in stack 2
groovenet records clean --stack 2 --sleeve poly-rice-paper-poly   # cleaned and sleeved together
groovenet records sleeve --stack 2 poly
groovenet records log --stack 2 inspected
groovenet records sessions              # the care log; --limit n
groovenet records void --session 31     # undo a whole session (reopens its stack)
groovenet records stack --discard       # drop the open stack without logging
groovenet records stack --reset --size 20  # discard what is left and pull a fresh stack, same number
```

`clean`, `sleeve` and `log` take either a release or `--stack N`, never both.
`--method`, `--note` and `--at` apply to both. Stack logs are sent as one
session with `source: "cli"`; `--stack` needs an open stack with that number,
and the error names the open one if it differs. `records void <action-id>`
still undoes a single action. Every command takes `--friend-id` and `--json`;
`queue --group X --json` prints just that group.

### Local player

The local player uses mpv and plays downloaded audio through the configured
Groovenet API. Start it in the foreground with `groovenet player start`, or
detach it and stop it later with `groovenet player stop`:

```bash
groovenet player start --detach
groovenet player queue add "miles davis"
groovenet player play
groovenet player status --json
groovenet player queue list
groovenet player devices
groovenet player devices select <id>
groovenet player stop
```

`queue add --playlist-id <id>` adds a playlist instead of a search. The daemon
stores its pidfile and Unix socket under `~/.groovenet/player/`. `devices`
continues to list outputs; `devices list` is an explicit alias. See the
[@groovenet/player protocol document](https://github.com/Public-Vinyl-Radio/groovenet/blob/main/packages/groovenet-player/PROTOCOL.md) for the
versioned local control protocol.

By default mpv's cover-art window is hidden: embedded artwork is passed over
(`--vid=no`), so playback works on a machine with no display. To get the window
back, run `groovenet config set player_artwork true` (`config show` prints it),
or pass `--artwork` to `groovenet player` / `groovenet player start` for one
run. The daemon reads config when it starts, so restart a running detached
daemon (`groovenet player stop`, then start it again) after changing
`player_artwork`.

The optional macOS Now Playing companion, `groovenet-now-playing`, shows what
the player is playing in macOS Now Playing and routes the media keys to it. It
needs no Xcode. The easiest install is Homebrew, which also starts it at every
login:

```bash
brew install public-vinyl-radio/tap/groovenet-now-playing
brew services start groovenet-now-playing
```

Upgrade with `brew upgrade groovenet-now-playing` and then
`brew services restart groovenet-now-playing`; remove it with
`brew services stop groovenet-now-playing` and `brew uninstall
groovenet-now-playing`. The service logs to
`$(brew --prefix)/var/log/groovenet-now-playing.log`.

Without Homebrew, the CLI install includes the companion: its first run
downloads a prebuilt helper (verified against its checksum) into
`~/.groovenet/now-playing/`, and `groovenet now-playing enable` (macOS only)
starts it at every login with a LaunchAgent
(`radio.publicvinyl.groovenet.nowplaying`) that restarts it if it exits.
`now-playing status` shows the helper, the agent and the target, and
`now-playing disable` removes it. Its logs are in `~/.groovenet/now-playing/`.

Either way, it follows the local daemon unless told otherwise. To follow a
remote player instead, run `groovenet config set now_playing_target <player-id>`
once (`local` is the default), then restart it: `brew services restart
groovenet-now-playing`, or `groovenet now-playing enable` again. `--remote` and
`--socket` override the config for one run.

Use one or the other, not both. `enable` refuses while the Homebrew service is
installed, and the Homebrew companion refuses to start while the login item is
enabled; run `groovenet now-playing disable` before switching to Homebrew. See
`packages/groovenet-player/NOW_PLAYING.md`.

Plays can be logged as spins. It is off by default; enable it with
`groovenet config set player_log_plays true` or pass `--log-plays` to
`groovenet player` / `groovenet player start` for one run. A track is logged
once you have listened to half of it or four minutes, whichever comes first
(tracks under 30 seconds never count). Pauses, seeks and skipped tracks do not
add listening time. Each play is a spin with `medium = digital` for
`default_friend_id`, so it shows in spin history but not in vinyl play counts.
Only tracks from that friend's library with a release are logged.

![The player: Now playing, with the album cover, above the queue](../site/src/assets/screenshots/tui-now-playing.png)

The TUI requires mpv on `PATH` and a terminal. mpv audio outputs are available
on macOS, Linux and Windows. macOS AirPlay speakers appear as CoreAudio devices;
Linux AirPlay routing depends on PipeWire RAOP support, with AirPlay 2 support
varying by receiver. Windows has no native AirPlay route. AirPlay playback adds
about two seconds of latency, so it is suitable for auditioning rather than
beatmatching. The help line in the TUI lists the keyboard shortcuts: arrows or
`j`/`k` select, Enter adds or plays, Space pauses, `n`/`p` skip, left/right seek,
`+`/`-` change volume, `/` searches (filters in playlists), `l` opens playlists, `u` opens the queue,
`d` selects an output; `o` chooses this machine or a named server player, `r` starts playback, `x` removes a queue entry,
`[` / `]` move it, and `q` quits. In the five-row bottom strip, Enter opens the
full view: inside tmux it zooms the pane (tmux's zoom key goes back); elsewhere
it says how large the terminal needs to be. In the playlists and search views `→` is reserved for opening the
selected item, so seek with `<` / `>` there.

![The queue: the cursor on entry 6, below the paused track](../site/src/assets/screenshots/tui-queue.png)

![Moving the cursor down the queue and back](../site/src/assets/screenshots/tui-queue-browse.gif)

`d` lists the local player's audio outputs, as mpv reports them for this machine:

![Devices: the local player's audio outputs](../site/src/assets/screenshots/tui-devices.png)

### Search

`/` focuses FIND. Track and album searches respect the configured
`default_friend_id` in both local and remote playback. Set it with
`groovenet config set default_friend_id 6` (using your friend ID), then reopen the player.
Results update after a short typing pause; Enter or the up/down
arrows move focus to results. Press `/` to edit again. Printable keys stay in the
query while FIND has focus.

Tab switches Tracks / Albums. Shift-Tab cycles Keyword, Semantic and Hybrid for
tracks; albums use keyword search and preserve the track mode. Enter appends and
plays the selected track or album; `a` appends without interrupting playback.
Existing queue entries are preserved. Album previews show metadata and the start
of the tracklist in wide windows; `→` opens the full tracklist in any window.
Esc leaves typing, returns from a tracklist, or clears the query from results.

Search shows up to 30 results per scope, with the API's estimated total in the
scope label. Search uses a compact playback header to leave room for results.
Album covers use the same terminal artwork support as Now Playing.

![An album search for Mezzanine, with its cover and tracklist previewed](../site/src/assets/screenshots/tui-search.png)

### Playlists

`l` opens playlists grouped by month, using the last live-set performance date
or the creation date. Live sets carry a SET badge. Counts and total duration
come from the API; unknown dates and durations are shown explicitly.
Playlists can mix libraries: each track is resolved using its saved `friend_id`,
regardless of `default_friend_id` or the search scope.
Wide windows show a preview with metadata, actions and BPM / Camelot columns.
`→` opens the full tracklist; up/down scroll it and Esc returns to the list
with the filter and selection preserved.

![Playlists filtered to FLOW STATE, with its cover and tracks previewed](../site/src/assets/screenshots/tui-playlists.png)

Enter replaces the queue with the selected playlist and starts playback, including
from the full tracklist. `a` appends the whole playlist without interrupting playback.
Server players use atomic `queue.replace`, honoring the existing availability and
takeover policy. Local playback resolves all tracks first, then stops, removes the
old entries, adds the playlist and plays; a failed local command stops this sequence
and displays its error, so a daemon failure can leave a partially replaced queue.

`/` focuses the playlist name filter (`playlists.filter` in the keymap). Printable
keys type text; Enter or up/down focus the results. Esc leaves typing, goes back
from a tracklist, or clears the filter. Use `u` then `/` to search the collection.
The bottom strip keeps its usual Enter-to-expand behavior; resize to see the list.

### Keymap

`groovenet player keys` prints every action, its keys, the views it applies to
and what it does (`--json` for scripts). It reads your config only; it starts no
daemon and no TUI. Override any action under `player_keymap` in
`~/.groovenet/config.json`:

```json
{
  "player_keymap": {
    "transport.next": ["n", "ctrl+right"],
    "queue.remove": ["delete"],
    "app.debug": []
  }
}
```

An override replaces the action's keys in every view it applies to; `[]`
unbinds it. Keys are a single character (case-sensitive: `U` is not `u`), a name
(`enter`, `esc`, `tab`, `space`, `backspace`, `delete`, `up`, `down`, `left`,
`right`, `pageup`, `pagedown`, `home`, `end`), or either with `ctrl+` / `shift+`,
such as `ctrl+n` or `shift+tab`. `ctrl+c` is reserved and always exits. Terminals
send `ctrl+i`, `ctrl+m`, `ctrl+h` and `ctrl+j` as Tab, Enter, Backspace and
newline, so avoid binding those.

The hint line, the `?` help and the output prompts show the active keys, so a
rebound key appears under its new name. Hints show an action's first key.

The keymap is checked when the player starts. An unknown action, a key that does
not parse, or two actions bound to the same key in one view is reported, and only
that entry falls back to its default keys. The player still starts; the problems
appear as a notice on its first screen (any key dismisses it) and in
`groovenet player keys`.

While you type in the search box only the search controls apply (Enter, Esc, Backspace, up/down,
Tab and Shift-Tab by default); printable keys are typed.

### Status bar segment

`groovenet status` prints one line about what is playing and exits. It is built
for a status bar that runs it every few seconds; for a full report use
`groovenet player status`.

```bash
groovenet status                    # ▶ Money Trees · Kendrick Lamar ━━──── 0:44 · LOCAL
groovenet status --remote lounge    # a server player; its name is the target
groovenet status --format '{icon} {title} [{position}/{duration}]'
groovenet status --max-width 40     # shortens title and artist, not the times
groovenet status --idle '■ idle'    # print this when nothing plays
```

Fields for `--format`: `{icon}` (▶ playing, ‖ paused, … loading, ! error),
`{title}`, `{artist}`, `{position}`, `{duration}`, `{bar}` (`--bar-width`,
default 6) and `{target}` (`LOCAL`, or the server player's name).

It reads the local daemon over its socket, or one server player snapshot with
`--remote <id>`. It never starts a daemon or the TUI. **It is quiet by design:**
no daemon, no server, a missing key or a timeout (`--timeout`, default 1000 ms)
all print nothing and exit 0, so a status bar never shows an error. When
nothing is playing it prints nothing too, unless `--idle` is given.

For tmux, `--tmux` adds `#[…]` styles using attributes and ANSI colour names, so
the segment follows your terminal theme, and escapes `#` in track names:

```text
# ~/.tmux.conf
set -g status-interval 5           # how often tmux reruns #(…), in seconds
set -g status-right-length 80
set -g status-right '#(groovenet status --tmux --max-width 60) '
# or a server player:
# set -g status-right '#(groovenet status --tmux --remote lounge --max-width 60) '
```

`status-interval` is the refresh rate; the position only moves when tmux reruns
the command. A server player's position is the server's last checkpoint, so it
can lag by a few seconds.

### genres similar

```bash
groovenet genres similar cumbia
groovenet genres similar cumbia --limit 5 --json
```

Lists related genre names and slugs, scores, and short signals such as
`sibling, NPMI 0.42, 7 shared albums`. A missing score or signal is shown as
`-` for the API's taxonomy-sibling fallback. `--json` prints the raw
`{ genre, related }` response. Similarity uses every collection; the server
defaults to at most 20 related genres, with fewer when unavailable.

### playlists log-spins

Creates one spin per playlist entry. It uses the playlist's latest live-set
performance by default and is safe to re-run for the same performance.

```bash
groovenet playlists log-spins 176
groovenet playlists log-spins 176 --performance 12
groovenet playlists log-spins 176 --at 2026-10-01T20:00:00Z
groovenet playlists log-spins 176 --derivation <derivation-id> # matched offsets; omit tracks not played
```

### sets

Turns a recording of a set into a timestamped tracklist, and — given the
playlist you planned — shows how the night differed from the plan. The file is
hashed locally and uploaded only if the server does not already have it.

```bash
groovenet sets derive ~/sets/2026-08-15.mp3 --playlist 176
groovenet sets derive set.mp3 --live-set 12       # also attach it to the live set
groovenet sets derive set.mp3 --force             # re-run even if done before
groovenet sets show <derivation-id> --playlist 176
groovenet sets review <derivation-id> --playlist 176  # accept or skip each difference, fix the playlist
```

Example output (abridged):

```
inner-signals.mp3 — 40 plays, 87.5% of 3:04:04 identified (chromaprint 1)

  ✓ 0:00:15  0:06:44  Herbie Mann — Soul Beat Momma [1234-A1]
  ⇄ 0:12:44  0:16:58  Cuco — Lovetripper [13916746-A6]  instead of A5 Feelings
  ? 0:16:58  0:19:28  unidentified (2m30s)
  ↕ 0:48:41  0:50:56  Elia y Elizabeth — Hay Que Vivir La Vida [6279169-B4]  out of order

Against playlist 176
  32 as planned · 6 played instead · 0 not planned · 2 planned but not played
```

### fingerprint-library

Fingerprints the library's reference audio so live vinyl playback can be
recognised against it. Safe to re-run: each track's audio is hashed and skipped
when nothing has changed.

```bash
groovenet fingerprint-library                  # only tracks not yet indexed
groovenet fingerprint-library --changed        # re-check already-indexed files
groovenet fingerprint-library --all --force    # regenerate everything
groovenet fingerprint-library --track 12345-1  # one track
groovenet fingerprint-library --release 12345  # one release
groovenet fingerprint-library --no-wait        # queue it and return
```

```
Indexing missing — chromaprint 1
  3653 queued, 241 without reference audio
  ✗ 12345-2: ffmpeg exited 1: Invalid data found when processing input
  ✓ 3412 indexed   ⤼ 0 skipped   ✗ 2 failed   – 241 no audio
```

Tracks with no local audio are counted, not failed — only the part of the
library you have downloaded can be fingerprinted. Exits 1 if any track failed.

### files backfill

Probes every track's local audio file once and fills its format fields (codec,
sample rate, bit depth, bitrate, size, lossless) and where it came from
(`audio_source`). New downloads and uploads are probed as they arrive; this
covers files that were already on disk. Safe to re-run: a track probed after its
file last changed is skipped. A source already recorded by the download worker
is kept; only missing or `unknown` ones are classified.

```bash
groovenet files backfill                # probe what needs it, wait for the report
groovenet files backfill --force        # probe everything again
groovenet files backfill --friend-id 2  # one friend's library
groovenet files backfill --no-wait      # start it and return
```

Source rules, first match wins: Apple's ID atoms or the `Core Media Audio`
handler (Apple Music), a youtube/soundcloud URL in `purl`/`comment`/`description`
or the `... produced by Google Inc.` handler yt-dlp's YouTube m4a files keep
(YouTube/SoundCloud), the `audio_<ms>_<n>.m4a|mp3` upload name, else `unknown`.
Opus/WebM with none of those stays `unknown` and is counted as a weak YouTube
hint. Exits 1 if any probe failed.

### artists reconcile

A one-off backfill that links albums and tracks imported before artist
credits existed (#705). Each one gets the credits a fresh import would write:
the stored Discogs payload's `artists[]` where there is one, otherwise its
artist string as a single string-only credit. Credits resolve onto shared
artists by Discogs id, then normalised name or alias, else a new artist.

```bash
groovenet artists reconcile --dry-run --all-friends  # counts and review queue, no writes
groovenet artists reconcile --all-friends            # link everything still unlinked
groovenet artists reconcile --friend-id 6
```

Strings are never split. A string-only credit containing `,`, `&`, `/`,
`feat.`/`Featuring`, `and` or `with` is listed in the review queue instead
(`Earth, Wind & Fire` and `A & B` look the same to a rule); `Y` and `X` are part
of names. `Name, The` becomes `The Name` with sort name `Name, The`. The report
also gives the album-artist baseline: distinct strings, spelling groups,
inversions, `Various` and `Unknown Artist`.

Only rows with no credits are touched, so a second run does no work. It still
prints the review queue, which lists written string-only credits until a
review (#706) replaces them. Exits 1 if any row failed.

## Related

- [`@groovenet/client`](https://www.npmjs.com/package/@groovenet/client) — the typed API client this CLI is built on.

For server-side single-speaker AirPlay, the opt-in OwnTone adapter requires a
dedicated patched engine and a read-only shared audio library. Set
`player_backend owntone`, or use `player start --backend owntone`. Configure
`owntone_url`, `owntone_library`, optionally `owntone_output` and
`owntone_password`; restart an existing daemon to apply them. Full setup and
verification limits: [OwnTone backend](https://github.com/Public-Vinyl-Radio/groovenet/blob/main/packages/groovenet-player/OWNTONE.md).

### Named server players

Local playback remains the default (`groovenet player`). To control server audio,
select a persistent player explicitly on each invocation:

```sh
groovenet config set api_base https://groovenet.home.arpa/api
# Set the separate household/admin PLAYER_API_KEY in the environment, or store it:
groovenet config set player_api_key '<household-key>'
groovenet player list --json
groovenet player --remote lounge
groovenet player --remote lounge status --json
groovenet player --remote lounge queue add --playlist-id 7
groovenet player --remote lounge devices list
groovenet player --remote lounge devices select OUTPUT_ID
groovenet player --remote lounge play --allow-unknown
groovenet player set lounge --availability allow_unknown
```

`PLAYER_API_KEY` overrides `player_api_key`; the collection `api_key` is separate
and remains unchanged. When using 1Password to launch the interactive TUI, preserve
the terminal with `--no-masking`:

```sh
PLAYER_API_KEY='op://Homelab/groovenet/PLAYER_API_KEY' op run --no-masking -- groovenet player --remote lounge
```

Default `op run` masking pipes stdout, so the TUI cannot detect a terminal. The
player UI does not print credentials. Config output redacts secrets, and saved config files are
private (0600). Engine URLs/passwords and Home Assistant credentials stay on the
server. A server operator creates players through the existing shared API; see
[server player setup/API](https://github.com/Public-Vinyl-Radio/groovenet/blob/main/packages/groovenet-player/SERVER_PLAYERS.md).

`--remote` chooses the initial target. Press `o` for **Play on**: This machine,
then named servers with LIVE/IDLE state and a current-target marker. Arrow keys
select a target and preview its track, position, up-next count and join behavior;
Enter joins, Esc cancels. In the five-row strip, Enter expands the pane first.
`d` remains the selected target's devices view, with the selected output's activity,
assigned/desired owners and sender observations below the list.

Joining from local sends the current entry and everything after it, preserving
order, duplicates and each entry's library. A stopped queue sends all entries;
an ended queue sends none. One atomic join appends to a live server or starts an
idle session. An empty local queue only attaches controls. Local playback pauses
before Join; refusals and cancellation retain its queue. Only a committed join
finalizes that local queue. Switching servers copies no queue. Returning to
This machine sends no server command: the server keeps playing.

If speaker activity is unknown or occupied, the TUI shows an inline confirmation:
`y` explicitly plays anyway / takes over; Esc cancels. These are `target.confirm`
and `target.cancel` keymap actions. Changing the local queue or server revision
requires review and another action. A failed join retry retains its original
revision fence, so an ambiguous reply cannot merge the same queue twice. If local
cleanup fails after a committed join, remove the retained entries before joining
again. Discovery/authorization failures leave This machine usable.

The remote TUI shows identity/revision, its independent queue/current entry,
position/state, saved checkpoint status, desired output, actual Groovenet
assignment, and speaker observations refreshed every five seconds. Observations
are evidence of activity, never sender identity. Disconnection marks state stale;
errors such as busy, lost/interrupted playback and uncertain release are shown
without automatic reconnection of audio. Volume is requested sender volume;
some receivers ignore it.

Normal playback keys retain their meanings. In remote mode `s` stops playback,
and `[` / `]` move the selected queue entry. These and the acknowledgement keys
below are keymap actions too (see [Keymap](#keymap)). In the devices view Enter remembers
the selected output; it does not connect/reserve it. `U` plays the **desired**
output allowing unknown activity, and `T` plays it taking over occupied activity.
These are explicit one-command acknowledgements. To detach another Groovenet
player's speaker and play here, select it and press `t`; use `Y` to transfer
allowing unknown activity or `!` to transfer taking over occupied activity.
Queues remain independent. Each player uses one output; synchronized groups are
deferred.

Equivalent scripted operations use `--allow-unknown` or `--takeover`, plus:

```sh
groovenet player --remote study devices transfer OUTPUT_ID --allow-unknown --json
groovenet player --remote study play ENTRY_UUID --json
groovenet player --remote study queue move ENTRY_UUID 0 --json
groovenet player --remote study queue remove ENTRY_UUID --json
groovenet player --remote study queue clear --json
```

Flags on a bare TUI invocation acknowledge only their stated policy for remote actions, including after switching targets.
Neither flag overrides another Groovenet player's claim without explicit
transfer. A partial transfer fails the CLI command even with HTTP 200 and reports
whether detachment/attachment happened. It never silently reconnects the source.
Commands use revisions; on conflict state refreshes and the user decides whether
to issue a new command. Ambiguous failures are never blindly retried.

Reconnects wait for a fresh SSE snapshot and reject stale worker/sequence,
revision and current-entry events. `q`, Ctrl-C, closing the laptop or losing the
network leaves server audio running. An unreachable remote never starts local
audio. `player stop --remote ID` explicitly stops playback while preserving the
server player and queue; `player start` remains a local daemon operation.

### Artist images and bios

`groovenet artists show <slug>` includes the saved bio, its source, and the local
image URL. On the artist page, **Edit artist** edits the bio and uploads or
replaces a JPEG, PNG or WebP image (up to 5 MB). Manual changes to each field
survive later Discogs fetches, including an intentionally cleared bio.

Fetching is opt-in: `groovenet artists about-backfill --friend-id 6` fetches that
library's missing artist profiles and images. Use your library's ID, not
necessarily 6; `--limit 10` caps a smoke run and `--all-friends` covers every
library. `--no-wait --json` prints a run ID without polling. The job skips stored
results, including empty profiles and 404s, so running the command again resumes
missing artists after an interruption. Profiles are never fetched on page view.

Artist images share the covers volume and the restic **album covers** option on
each backup target. The raw Discogs artist payload is in the database backup.
Discogs images do not provide a per-image author or licence in the artist API;
the page links to the artist and Discogs image terms. The profile text is CC0.
This application uses Discogs’ API but is not affiliated with, sponsored or
endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.

### Artist context from open sources (#1333)

Off by default. An owner turns it on in **Settings → Open data** or with
`groovenet open-data on` (`groovenet open-data` shows the setting and the sites it
contacts; `off` stops every request). Then:

```sh
groovenet artists context-backfill --friend-id 6 --limit 10   # bounded smoke run
groovenet artists context-backfill --friend-id 6              # the rest of that library
```

The job matches each artist through the Wikipedia link Discogs already lists:
article → Wikidata item → Commons photo (P18) and MusicBrainz ID (P434). A
MusicBrainz name search is the fallback, trusted only when that MusicBrainz
artist links back to the same Discogs artist; otherwise it is stored as an
unconfirmed hint and nothing is shown from it. Text and photos come only from a
confident match. Wikipedia text keeps its article, revision and CC BY-SA 4.0
licence; Commons photos keep author, licence and file page, and files whose
licence needs more than attribution (non-free, NC, ND, GFDL-only, none) are
skipped. Photos are stored locally beside the covers, so the **album covers**
backup option includes them.

Runs are resumable and rate limited (MusicBrainz once a second), send a generic
`Groovenet/<version>` User-Agent, and are refused while open data is off. An
artist is matched again 180 days after its last match. On the artist page,
**Edit artist** picks the image (Discogs, Commons, your upload, automatic or
none) and hides the Wikipedia summary; both survive re-fetches. Bandcamp is a
link only: it is never contacted.

### Add to and remove from the Discogs wantlist (#1416)

```sh
groovenet albums want 249504 --notes "first press"             # a release ID …
groovenet albums want https://www.discogs.com/release/249504-X # … or its discogs.com URL
groovenet albums unwant 249504
```

These change your **real Discogs wantlist** (the server's own account, through its personal
token) and need the owner profile. `want` puts the release on the wantlist, then imports it at
once, so it shows up as a wanted album; a record you already own is refused, and one you had
passed comes back as wanted. If Discogs took the want but Groovenet could not import the release,
the command says so, exits 1, and the next Discogs import picks it up. `unwant` takes it off and
marks the album passed (notes, ratings and audio stay). Doing either twice is safe. Friends'
libraries are read-only. The MCP server has `add_to_wantlist` and `remove_from_wantlist`.

### Explore Discogs (#1418)

```bash
groovenet discogs discography fela-kuti                  # a library slug or a Discogs artist ID
groovenet discogs label 1 --all-formats                  # a label ID, or a label name/slug from your library
groovenet discogs search --style Afrobeat --year-from 1970 --year-to 1979 --sort want
groovenet discogs master 62413 --versions
```

Real Discogs data, each row marked `[owned]`, `[wanted]` or `[passed]` against your library. Albums
only by default (`--all-formats` adds compilations, singles, EPs and promos). Discogs lists an
artist's masters without a format, so a master titled as two sides (`Viva Nigeria / Witchcraft`) is
a single, and one the server has fetched before is judged by its main release's format. `--hide-owned` drops
what you own. Answers are cached on the server (30 days, searches 7); `--refresh` asks Discogs again.
At most `--max-pages` pages of 100 are fetched (default 5) and the output says when more exist. Needs
the server's Discogs token and the owner profile; read-only. The MCP server has the same four as
`discogs_*` tools.

### The exploration log (#1437)

```bash
groovenet explore topics                                           # what you've been digging into
groovenet explore history --topic Afrobeat --since 30d             # a dig's events, newest first
groovenet explore log passed --topic Afrobeat --master 62413 --note "too smooth"
groovenet explore log note --topic Afrobeat --note "Ghanaian highlife next"
groovenet albums want 249504 --topic Afrobeat                      # logs `wanted`, adds "Dig: Afrobeat" to the want's notes
```

Every step of a dig, per profile: shown, viewed, wanted, unwanted, passed, not interested, already
have, and notes. Wants and unwants are logged by `albums want|unwant` (and the web and MCP) on their
own; `--topic` names the dig. `log` needs the owner profile and, for every kind but `note`, a Discogs
`--master`, `--release`, `--artist` or `--label` ID. `history` takes `--kind passed,wanted`,
`--since` (`7d`, `12h`, a date or an ISO time) and `--limit`. Discogs exploration results mark a
record you passed, removed or said you're not interested in as dismissed.

### An artist's Bandcamp releases (#1430)

```bash
groovenet bandcamp discography fela-kuti                 # a library slug or a Discogs artist ID
groovenet bandcamp discography 30724 --topic Afrobeat    # log it to a dig
groovenet bandcamp discography fela-kuti --refresh       # read Bandcamp again
```

Lists the releases on the artist's Bandcamp page (title, address, year when the page shows one), each
marked `[owned]`, `[wanted]` or `[passed]` by title against your library, and with its Discogs master
or `Bandcamp only` (digital-only releases, for example). The Discogs match reads the discography
`groovenet discogs discography` cached, so run that first; without it the list says nothing about
Bandcamp-only. The Bandcamp page comes **only** from the Bandcamp link on the artist's Discogs
profile: it is never searched for or guessed, and an artist with no link answers "No Bandcamp link".
It needs **Bandcamp lookup** switched on (Settings → Libraries; off by default) and the owner
profile. The server reads one `/music` page, four seconds behind any other Bandcamp request, and
caches the list for `BANDCAMP_REFRESH_DAYS` (7); a failed read keeps the last good list. An artist
outside the library needs a Discogs artist ID and the server's Discogs token. The artist is logged as
viewed (and releases with a Discogs master as shown) in the exploration log. The MCP server has the
same as `bandcamp_discography`.

### Explore a genre (#1438)

```bash
groovenet explore genre afrobeat                     # a genre slug or id
groovenet explore genre Highlife --style             # a Discogs style instead
groovenet explore genre afrobeat --limit 10 --offset 10
groovenet explore genre afrobeat --refresh --json    # rebuild from Discogs, print the raw result
```

Albums you don't have, by artists you like or new artists linked to records you love (same label,
same players or producer, same scene), ranked by your taste in that genre. Each pick says why
("You own 4 Ebo Taylor records (2 rated 5★). This is the most-wanted one you don't have.") and
carries its score parts. Owned, wanted, passed and dismissed records are left out, and the picks shown
are logged to the exploration log. The first run for a genre builds from Discogs: at most 60
requests, everything cached by #1418, so a run stopped by the cap continues on the next `--refresh`.
Later runs re-rank the stored result without calling Discogs. Owner profile and the server's Discogs
token. The genre page has the same picks as its Explore tab, and the MCP server has `explore_genre`.

### Album context from open sources (#1371)

Uses the same **Settings → Open data** switch. Albums are matched through their
artists, so run the artist backfill first:

```sh
groovenet artists context-backfill --friend-id 6
groovenet albums context-backfill --friend-id 6 --limit 10   # bounded smoke run
groovenet albums context-backfill --friend-id 6              # the rest; rerun to resume
groovenet albums context 1065960                             # what is stored, hints marked
groovenet albums context-backfill --album 1065960            # match one album again now
```

For each album whose artist has a confident Wikidata match, the job reads that
artist's discography from Wikidata and takes the item that lists the album's
Discogs master (P1954), or else the one item whose title matches exactly
(case, accents, punctuation, "(Remastered 2011)", "Deluxe Edition", bracketed
years and a leading "The" ignored). Anything less certain is stored as an
unconfirmed hint and shown nowhere. A confident match brings the Wikipedia
summary (article, revision, CC BY-SA 4.0) and the MusicBrainz release group.

Matches are stored per Discogs master, so one match serves every pressing in
every library; albums without a master are matched by their Discogs release.
Albums whose artist isn't matched yet are counted as waiting and picked up by
a later run. The owner can hide an album's summary on the album page; it stays
hidden through re-fetches. The album page also links each album artist's
Bandcamp page from their Discogs links, never fetching it.

### Album facts from a local model (#1334)

Opt-in, off by default, and only with a local [Ollama](https://ollama.com):
set `OLLAMA_URL` (loopback or a private-network address; from Docker,
`http://host.docker.internal:11434`) and optionally `OLLAMA_MODEL` (default
`qwen3.5:9b-q4_K_M`), then turn it on in **Settings → Local model** or:

```sh
groovenet local-model on                                     # owner only
groovenet albums extract-facts --friend-id 6 --estimate-only # pending albums and time, no model call
groovenet albums extract-facts --friend-id 6 --limit 10      # prints the estimate, then runs
groovenet albums extract-facts --friend-id 6                 # the rest; rerun to resume
groovenet albums facts 1065960                               # each fact with its source passage
groovenet albums extract-facts --album 1065960 --force       # one album again, even if unchanged
```

The model reads the text already stored for the album (Discogs release notes,
the album's and its artists' Wikipedia summaries) and is told what Discogs
already says (genres, styles, year, label, country, format, companies,
credits). It fills `scene`, `region`, `vocals`, `instrumentation` and
`notable`, each citing a source and a passage. Code then keeps only facts whose
passage is found in that source and supports the value, and drops anything
that restates the Discogs metadata, names a studio or plant as an instrument,
reads a region off a pressing or copyright line, or gives DJ advice. Empty is
the normal answer for short notes.

Results are stored per Discogs release with the model, its digest, the prompt
hash and options; a rerun with the same inputs, model and prompt calls nothing.
The estimate is the median model time of the last 50 albums. On the album page
each value shows its passage on hover or tap; the owner can edit, reset or hide
a fact, and that survives re-extraction.
