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
