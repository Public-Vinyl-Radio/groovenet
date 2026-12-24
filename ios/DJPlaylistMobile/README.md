# GrooveNet iOS

## Versioning

- **Version** (`CFBundleShortVersionString`) is the server release the app was built
  alongside. It lives in `Config/Version.xcconfig` as `MARKETING_VERSION`, which every
  target inherits from the project, and release-please bumps it on each `vX.Y.Z` release
  (the `x-release-please-version` marker). Never edit it by hand, and don't set
  `MARKETING_VERSION` in a target's build settings: that would override the file.
- **Build** (`CFBundleVersion`) is `git rev-list --count HEAD`, written into the built
  Info.plist by `Scripts/stamp-build-version.sh` for the app, the widgets and the
  now-playing extension, so they always match (an install fails otherwise). It rises with
  every commit, which makes iOS replace the cached lock-screen extension (#1542). Rebuilding
  the same commit keeps the same number.
- Settings shows both, for example `0.4.7 (1591)`. Compare the version with the server's
  About page to see whether the phone is behind.
- On Xcode Cloud the build is the workflow's `CI_BUILD_NUMBER` instead (the same script), since
  TestFlight needs it to rise and Xcode Cloud's clone may be shallow. Its next build number is
  set above the commit count (2000) in App Store Connect, so a TestFlight build never shares a
  number with a local one.

## TestFlight

Xcode Cloud builds and uploads it; nothing runs on a Mac. The workflow lives in App Store
Connect (Xcode → Product → Xcode Cloud → Manage Workflows), not in the repo:
`DJPlaylistMobile.xcodeproj/xcshareddata/xcodecloud/manifest.json` only links the project to it.

- **Start condition:** tags matching `v*`, so each release-please release gets a TestFlight
  build at the server's version. For builds between releases, add a branch condition on `main`
  limited to `ios/**` and `packages/groovenet-swift/**` (the local Swift package).
- **Action:** Archive, scheme `DJPlaylistMobile`, platform iOS. The widgets and the now-playing
  extension are embedded in it.
- **Post-action:** TestFlight Internal Testing, to the household's internal group (no beta review).
- **Settings → Build Number:** next build number 2000 (see Versioning).

No secrets are needed: the server URL and token are entered in the app. To upload by hand
instead, use Xcode → Product → Archive → Distribute App → TestFlight & App Store.

**Export compliance** is declared in `DJPlaylistMobile/Info.plist`
(`ITSAppUsesNonExemptEncryption` = false), so uploads don't stop at "Missing Compliance". The app
only uses encryption the OS provides: HTTPS, the Keychain, and SHA-256 for cover cache file
names. Code that adds its own encryption needs that answer revisited.

**Automatic distribution:** the internal TestFlight group needs "Automatic distribution" turned on
(TestFlight → the group → settings), or each build has to be added to it by hand.

## App Store review rules (epic #1660)

The app is a companion for a server the user runs. Two rules keep it reviewable:

- **Never add an iOS feature that starts a third-party download** (Apple Music, YouTube
  or anything else), and never hide a feature behind a server flag. Guidelines 5.2.3
  (no downloading from third-party services) and 2.3.1 (no hidden or dormant features).
  Downloads from those sources stay server-side (`download-worker`). The app only copies
  files from the user's own server to the phone, and calls that **Keep Offline**. The
  phrases live in `Models/OfflineWording.swift`; a test fails if one says "download".
- **Pairing works by typing.** App Review can't scan a QR code, so the setup screen takes a
  server address and an optional household token (`Core/ServerSetupInput.swift`).

### App Transport Security (`Info.plist`)

`NSAllowsArbitraryLoads` stays `true`. Narrowing it was tried on 2026-12-24 and broke a
supported setup, so it is kept, with this as the review-notes justification:

> Groovenet connects only to a server the user runs and types in themselves. These are
> usually plain-HTTP servers on a home network or a Tailscale address (`100.x.x.x`,
> `*.ts.net`, `*.home.arpa`), which can't hold a public TLS certificate. The app never
> contacts a server the user didn't enter. HTTPS servers work as usual, and the setup
> screen warns when the address is plain HTTP.

Evidence: the same probe (a hosted unit test requesting each address over plain HTTP in the
simulator, local server on `0.0.0.0:8765`), once with `NSAllowsLocalNetworking` alone and
once with `NSAllowsArbitraryLoads`:

| Address                          | `NSAllowsLocalNetworking` only | `NSAllowsArbitraryLoads` |
| -------------------------------- | ------------------------------ | ------------------------ |
| `127.0.0.1`                      | loads                          | loads                    |
| LAN IP `192.168.x.x`             | loads                          | loads                    |
| `name.local`                     | loads                          | loads                    |
| Tailscale IP `100.64.0.9`        | **blocked** (-1022)            | allowed                  |
| `name.home.arpa`                 | **blocked** (-1022)            | allowed                  |
| `name.tailnet.ts.net` (MagicDNS) | **blocked** (-1022)            | allowed                  |

Tailscale addresses are not "local" to ATS, so `NSAllowsLocalNetworking` can't cover them.
`NSLocalNetworkUsageDescription` is set for the local-network permission prompt. The app
doesn't browse for servers, so there is no `NSBonjourServices`.

### Pushes need a server that can send them

`GET /api/notifications/preferences` returns `push: { available }`, true only when the
server has APNs configured. When it is false (every self-hosted server without the app
team's key) the app never asks for notification permission and hides the Notifications
section in Settings. A server that predates the field is treated as "maybe", as before.
