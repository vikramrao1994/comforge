#!/bin/bash
# Before/after evidence: a disk image as a browser would leave it (quarantine attribute kept),
# mounted read-only, the application copied out as Finder's drag would, then assessed.
# Usage: quarantine-check.sh <dmg> <label>
set -u
DMG="$1"; LABEL="$2"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/comforge-install-check-XXXXXX")"
cp "$DMG" "$WORK/download.dmg"
# The attribute a browser download carries: flags;timestamp;agent;uuid
xattr -w com.apple.quarantine "0083;$(printf '%x' "$(date +%s)");Safari;$(uuidgen)" "$WORK/download.dmg"
echo "== $LABEL"
echo "sha256: $(shasum -a 256 "$WORK/download.dmg" | cut -d' ' -f1)"
echo "dmg quarantine: $(xattr -p com.apple.quarantine "$WORK/download.dmg" | cut -d';' -f1,3)"
mkdir "$WORK/mnt" "$WORK/Applications"
hdiutil attach -nobrowse -readonly -mountpoint "$WORK/mnt" "$WORK/download.dmg" >/dev/null 2>&1 || { echo "mount failed"; exit 1; }
cp -R "$WORK/mnt/Comforge Dispatcher.app" "$WORK/Applications/"
hdiutil detach "$WORK/mnt" >/dev/null 2>&1
APP="$WORK/Applications/Comforge Dispatcher.app"
echo "app quarantine after copy: $(xattr -p com.apple.quarantine "$APP" 2>/dev/null | cut -d';' -f1,3 || echo none)"
echo "-- codesign -dv"
codesign -dv --verbose=2 "$APP" 2>&1 | grep -E '^(Identifier|CodeDirectory|Signature|TeamIdentifier|Sealed Resources|Info.plist)'
echo "-- codesign --verify --deep --strict"
codesign --verify --deep --strict --verbose=2 "$APP" 2>&1 | tail -2; echo "exit ${PIPESTATUS[0]}"
echo "-- sidecar"
codesign --verify --strict --verbose=2 "$APP/Contents/MacOS/comforge-runtime" 2>&1 | tail -1
codesign -dv "$APP/Contents/MacOS/comforge-runtime" 2>&1 | grep -E '^(Identifier|CodeDirectory|Signature|TeamIdentifier)'
echo "-- spctl --assess --type execute (Gatekeeper's verdict; an ad-hoc build is expected to be rejected as unnotarized, not as damaged)"
spctl --assess --type execute -vv "$APP" 2>&1 | head -4
if [ "${3:-}" = "--self-check" ]; then
  echo "-- packaged --self-check (quarantine attribute still set)"
  HOME="$WORK/home" PATH=/usr/bin:/bin "$APP/Contents/MacOS/comforge-desktop" --self-check 2>&1 | python3 -c 'import json,sys; d=json.loads(sys.stdin.read().strip().splitlines()[-1]); print({k:d.get(k) for k in ("desktop","signing","verification","ok")})' || echo "self-check did not run"
fi
rm -rf "$WORK"
