#!/bin/sh
# Gives every build the same CFBundleVersion: the git commit count (#1555). The system keeps
# an old lock-screen extension running across Xcode reinstalls unless the version changes
# (#1542), and an extension's version must match its app's, so the app and both extensions
# run this and get the same answer. Falls back to CURRENT_PROJECT_VERSION outside a git
# checkout.
set -eu
version="$(git -C "${SRCROOT}" rev-list --count HEAD 2>/dev/null || true)"
version="${version:-${CURRENT_PROJECT_VERSION}}"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${version}" "${TARGET_BUILD_DIR}/${INFOPLIST_PATH}" 2>/dev/null ||
  /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string ${version}" "${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"
echo "CFBundleVersion ${version}"
