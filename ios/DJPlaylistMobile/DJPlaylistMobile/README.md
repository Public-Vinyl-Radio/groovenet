# DJPlaylistMobile (iOS SwiftUI Skeleton)

Internal-first iOS app scaffold for your Tailscale-hosted DJ Playlist API.

## Scope in this scaffold

- Runtime server URL configuration (no auth)
- Connection test (`/api/openapi.mobile.json`)
- Playlist listing (`/api/playlists`)
- Track loading per playlist (`/api/playlists/{id}/tracks`)
- Genetic playlist generation (`/api/playlists/genetic`)
- Basic track file downloads to local storage (`/api/audio?filename=...`)
- **Keep Offline** saves a playlist and downloads available audio. Open the
  saved copy and use **Refresh Offline Copy** to apply the server's latest
  membership and order. If refresh fails, the previous copy stays playable.

## Project setup (Xcode)

Open the checked-in `DJPlaylistMobile.xcodeproj` next to this README and build
the `DJPlaylistMobile` scheme. Xcode resolves the local
[`GroovenetAPI` Swift package](../../../packages/groovenet-swift), which provides
the HTTP client, playlist and track API types, and offline playlist snapshots.

Run the package tests on macOS from the repository root:

```sh
swift test --package-path packages/groovenet-swift
```

## Runtime notes

- First launch goes to Server Setup.
- Enter your Tailscale URL, e.g. `http://100.x.y.z:3000` or `http://hostname.tailnet.ts.net:3000`.
- The app warns if you use plain HTTP.

## Next production steps

- Replace `UserDefaults` URL storage with stronger config handling.
- Add background download tasks.
- Add `AVPlayer` playback + offline queue.
- Generate typed client from your OpenAPI document.
