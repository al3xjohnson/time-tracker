#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
(cd release && shasum -a 256 -c Clockstitch.dmg.sha256)
mkdir -p .cache
work="$(mktemp -d "$PWD/.cache/check-dmg-XXXXXX")"
mkdir "$work/volume" "$work/Applications"
hdiutil verify -quiet release/Clockstitch.dmg
codesign --verify --strict release/Clockstitch.dmg
hdiutil attach -nobrowse -readonly -mountpoint "$work/volume" release/Clockstitch.dmg
trap 'hdiutil detach "$work/volume" || hdiutil detach -force "$work/volume"' EXIT
test "$(readlink "$work/volume/Applications")" = /Applications
app="$work/Applications/Clockstitch.app"
ditto "$work/volume/Clockstitch.app" "$app"
codesign --verify --strict --deep "$app"
lipo "$app/Contents/MacOS/Clockstitch" -verify_arch arm64 x86_64
lipo "$app/Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework" -verify_arch arm64 x86_64
printf '%s\n' "$app" > .cache/installed-mac-path
