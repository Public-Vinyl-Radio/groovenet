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
