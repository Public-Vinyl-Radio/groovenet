#!/bin/sh
# Gives every build the same CFBundleVersion, so the app and both extensions always match (an
# install fails otherwise) and iOS replaces the cached lock-screen extension whenever it
# changes (#1542). Locally it is the git commit count (#1555). On Xcode Cloud it is the
# workflow's build number, CI_BUILD_NUMBER: Xcode Cloud stamps that on the builds it uploads,
# it only ever rises, which TestFlight requires, and its clone may be shallow, where the commit
# count would be meaningless. Falls back to CURRENT_PROJECT_VERSION outside a git checkout.
set -eu
version="${CI_BUILD_NUMBER:-}"
if [ -z "${version}" ]; then
  version="$(git -C "${SRCROOT}" rev-list --count HEAD 2>/dev/null || true)"
fi
version="${version:-${CURRENT_PROJECT_VERSION}}"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${version}" "${TARGET_BUILD_DIR}/${INFOPLIST_PATH}" 2>/dev/null ||
  /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string ${version}" "${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"
echo "CFBundleVersion ${version}"
