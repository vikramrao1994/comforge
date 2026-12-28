#!/bin/sh
# Builds the verification engine from the sources beside this file.
#
#   sh build.sh <blood-0.0.25 archive> <output file>
#
# The archive is the one that https://github.com/anomalyco/blood/releases/tag/v0.0.25 has for this
# platform; it is refused unless its SHA-256 is the one written here. Nothing is installed: the compiler
# is unpacked into a temporary folder with a home of its own and is gone afterwards. It uses the network
# once, to fetch the model checker that package.lock pins by commit and content.
set -eu
archive=${1:?archive} out=${2:?output file}
case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) want=d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566 ;;
  Linux-aarch64) want=68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249 ;;
  Linux-x86_64) want=0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84 ;;
  *) echo "no pinned compiler for $(uname -s) on $(uname -m)" >&2; exit 2 ;;
esac
sum() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d" " -f1; }
got=$(sum "$archive")
[ "$got" = "$want" ] || { echo "the archive's SHA-256 is $got, not $want" >&2; exit 1; }

here=$(cd "$(dirname "$0")" && pwd)
case "$out" in /*) ;; *) out="$(pwd)/$out" ;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/tool" "$tmp/home" "$tmp/engine"
tar xzf "$archive" -C "$tmp/tool"
cp "$here/package.blood" "$here/package.lock" "$tmp/engine/"
cp -R "$here/src" "$tmp/engine/src"
cd "$tmp/engine"
blood() { env -i HOME="$tmp/home" TMPDIR="$tmp" PATH="$tmp/tool:/usr/bin:/bin" "$tmp/tool/blood" "$@"; }
blood pkg fetch
cmp package.lock "$here/package.lock"
blood build comforge.main --frozen -o "$tmp/out"
cp "$tmp/out" "$out"
chmod 755 "$out"
echo "path:   $out"
echo "sha256: $(sum "$out")"
