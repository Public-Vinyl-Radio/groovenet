#!/bin/sh
# Gives every build its own CFBundleVersion (#1542): the system keeps an old lock-screen
# extension running across Xcode reinstalls unless the version changes. The extension's
# build writes the stamp (it builds first); the widgets and the app read the same one,
# since an extension's version must match its app's.
#   stamp-build-version.sh write|read
set -eu
stamp_file="${OBJROOT}/groovenet-build-stamp"
if [ "${1:-read}" = "write" ] || [ ! -f "$stamp_file" ]; then
  date +%s > "$stamp_file"
fi
version="${CURRENT_PROJECT_VERSION}.$(cat "$stamp_file")"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${version}" "${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"
echo "CFBundleVersion ${version}"
