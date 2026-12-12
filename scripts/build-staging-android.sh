#!/usr/bin/env bash
set -euo pipefail
repo=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
cd "$repo"
cordova=${CORDOVA_BIN:-cordova}
command -v "$cordova" >/dev/null || {
  printf '%s\n' 'Install Cordova CLI 13 or set CORDOVA_BIN to its executable path.' >&2
  exit 1
}
cordova=$(command -v "$cordova")

mkdir -p "$repo/.build"
project=$(mktemp -d "$repo/.build/staging-android.XXXXXX")
trap 'rm -rf -- "$project"' EXIT
node "$repo/scripts/prepare-staging-android.cjs" "$project"
android_version=$(node -p 'require("./package-lock.json").packages["node_modules/cordova-android"].version')

# Cordova prefers a project with a platforms directory when walking parent paths.
mkdir "$project/platforms"
cd "$project"
"$cordova" platform add "android@$android_version" --nosave
"$cordova" requirements android
"$cordova" build android --debug

artifact="$repo/.build/SEC-GrabNGo-staging-debug.apk"
install -m 644 platforms/android/app/build/outputs/apk/debug/app-debug.apk "$artifact"
printf '%s\n' "$artifact"
