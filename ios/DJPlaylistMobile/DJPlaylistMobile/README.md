# DJPlaylistMobile (iOS SwiftUI Skeleton)

Internal-first iOS app scaffold for your Tailscale-hosted DJ Playlist API.

## Scope in this scaffold

- Runtime server URL configuration, and pairing with a household token (Settings → Household token, or scan the QR on the web's Settings → API tokens screen; the token lives in the Keychain)
- Connection test (`/api/openapi.mobile.json`)
- Playlist listing (`/api/playlists`)
- Track loading per playlist (`/api/playlists/{id}/tracks`)
- Genetic playlist generation (`/api/playlists/genetic`)
- Basic track file downloads to local storage (`/api/audio?filename=...`)
- **Keep Offline** saves a playlist and queues its audio in the iOS background
  download session. Open the saved copy to see progress or use **Download
  Missing Audio** to retry. Saved playlists for the configured server refresh
  when the app opens or returns to the foreground. **Refresh Offline Copy**
  also lets you refresh on demand. The server's latest membership and order
  appear once the new audio is ready. The previous copy remains playable
  during refresh and after a failed refresh.

## Project setup (Xcode)

Open the checked-in `DJPlaylistMobile.xcodeproj` next to this README and build
the `DJPlaylistMobile` scheme. Xcode resolves the local
[`GroovenetAPI` Swift package](../../../packages/groovenet-swift), which provides
the HTTP client, playlist and track API types, and offline playlist snapshots.

Run the package tests on macOS from the repository root:

```sh
swift test --package-path packages/groovenet-swift
```

The outer `ios/DJPlaylistMobile/DJPlaylistMobile.xcodeproj` also includes the
`DJPlaylistMobileTests` target. Run the `DJPlaylistMobile` scheme's tests on an
iOS simulator to exercise reconnect, retry, and refresh with a simulated
transfer queue.

On an iPhone, start **Keep Offline** on a playlist with enough audio to observe
progress. Lock the phone during transfer, reopen the app, and check that the
saved copy shows progress or completion. Once complete, enable airplane mode,
reopen the saved copy, and play its tracks in order.

## Lock screen and Control Center for house players

The app needs **iOS 27**. In remote mode (playing on a house player, #1541) the player's
track, artwork, progress, play/pause/next/previous, seek and volume show on the Lock Screen
and in Control Center through an iOS 27 remote media session (#1542). The
`GroovenetNowPlaying` extension (`com.apple.nowplaying.remote-media`) builds the card and
sends its controls straight to the player; `RemoteNowPlayingModel` starts, updates and ends
the session from `PlaybackTargetModel`. Choosing **This iPhone**, the player stopping, or
unpairing ends it.

- The extension reads the household token from a shared Keychain access group
  (`<team>.groovenet.DJPlaylist-Mobile.shared`); a token saved by an older build moves there
  at launch.
- iOS keeps the extension off the local network. Pair with the server's Tailscale or public
  address; Now Playing warns when the paired address is a LAN or `home.arpa` one.
- Until the server sends pushes (#1550), the card is current while the app runs. Once the app
  is suspended it shows the last state it was given, though its controls still work.
- Every build stamps one `CFBundleVersion` on the app and both extensions
  (`Scripts/stamp-build-version.sh`), so the system drops an old extension after an Xcode
  reinstall.
- The simulator can't show remote sessions (the system answers "remote sessions are not
  available"); check them on an iPhone.

## Deep links

The app opens a screen from a `groovenet://` link. Paths mirror the web app's
routes, so a web URL becomes an app link by swapping the scheme. A link to a
server URL the app is configured for (`http(s)://<server>/albums/…`) works too.
`friend_id` is optional and defaults to the app's current library. Unknown
paths and bad ids are ignored and the app opens where it was.

| Link                                 | Opens                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `groovenet://` or `groovenet://home` | Home tab                                                                   |
| `groovenet://spins?month=2026-10`    | Spins screen, pushed on Home; `month` (`YYYY-MM`) and `friend_id` optional |
| `groovenet://albums`                 | Albums tab                                                                 |
| `groovenet://albums/{releaseId}`     | Album detail, pushed on the Albums tab                                     |
| `groovenet://tracks`                 | Tracks tab                                                                 |
| `groovenet://tracks/{trackId}`       | Track detail, pushed on the Tracks tab                                     |
| `groovenet://playlists`              | Playlists tab                                                              |
| `groovenet://playlists/{id}`         | Playlist detail, pushed on the Playlists tab                               |
| `groovenet://search?q=cumbia`        | Search tab with the query filled in                                        |
| `groovenet://now-playing`            | Now Playing; Home if nothing is playing                                    |
| `groovenet://settings`               | Settings sheet                                                             |

Try one on a booted simulator, from a cold launch or the background:

```sh
xcrun simctl openurl booted "groovenet://albums/123?friend_id=1"
```

`DeepLink.parse` (`Core/DeepLink.swift`) is the pure parser; `DeepLinkRouter`
owns the selected tab and each tab's navigation stack. A link that arrives
before server setup finishes is held and opened once the tabs appear.

## Runtime notes

- First launch goes to Server Setup.
- Enter your Tailscale URL, e.g. `http://100.x.y.z:3000` or `http://hostname.tailnet.ts.net:3000`.
- The app warns if you use plain HTTP.

## Next production steps

- Replace `UserDefaults` URL storage with stronger config handling.
- Add `AVPlayer` playback + offline queue.
- Generate typed client from your OpenAPI document.

## Widgets (#1507)

`GroovenetWidgets/` is a WidgetKit extension with one `Widget` per kind in a
`WidgetBundle`; the Spins widget is the first. `Shared/` is compiled into both the
app and the extension.

- **Settings** (server URL, default library, font choice) live in the App Group
  suite `group.groovenet.DJPlaylist-Mobile` (`SharedSettings`). The old
  `UserDefaults.standard` keys are copied over once at launch. Enable the App Groups
  capability for both targets when signing with your own team.
- **Refresh** every 30 minutes; the app also calls `WidgetReload.spins()` after a
  digital spin is logged, a spin is deleted, the server or library changes, and on
  foreground. The last good result is cached, so a failed read shows it with its time.
- Tapping the widget opens `groovenet://spins`.
