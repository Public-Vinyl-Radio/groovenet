# DJPlaylistMobile (iOS SwiftUI Skeleton)

Internal-first iOS app scaffold for your Tailscale-hosted DJ Playlist API.

## Scope in this scaffold

- Runtime server URL configuration (no auth)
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

## Runtime notes

- First launch goes to Server Setup.
- Enter your Tailscale URL, e.g. `http://100.x.y.z:3000` or `http://hostname.tailnet.ts.net:3000`.
- The app warns if you use plain HTTP.

## Next production steps

- Replace `UserDefaults` URL storage with stronger config handling.
- Add `AVPlayer` playback + offline queue.
- Generate typed client from your OpenAPI document.
