#!/bin/sh
# The tool-call hook for agents working in this repository (Claude Code and Codex), run by
# .claude/settings.json and .codex/hooks.json: `tooling/agent-hook.sh <client>`.
#
# It runs the published harness's comforge-hook (harness/, pinned exactly; decision 0008), never
# the workspace candidate. A hook command that cannot start is a non-blocking error to the
# clients, so this script fails closed itself: when the harness is not installed, or the installed
# @comforge/cli differs from the version harness/package.json pins, it denies the call (exit 2,
# the clients' blocking exit, with the reason on stderr) and names the fix.
set -u
client="${1:-}"
case "$client" in
  claude-code | codex) ;;
  *)
    echo "agent-hook: unknown client '$client' (claude-code or codex)" >&2
    exit 2
    ;;
esac

root="$(cd "$(dirname "$0")/.." && pwd)"
hook="$root/harness/node_modules/.bin/comforge-hook"
pin_file="$root/harness/package.json"
installed_file="$root/harness/node_modules/@comforge/cli/package.json"

deny() {
  echo "Comforge tool-call policy is unavailable, so this call is blocked (fail-closed): $1. Run \`bun run harness:install\` in the repository root, then retry." >&2
  exit 2
}

version_of() {
  # The first "version" of a package.json, or the @comforge/cli pin of harness/package.json.
  sed -n "s|.*\"$2\"[[:space:]]*:[[:space:]]*\"\([0-9][0-9.]*\)\".*|\1|p" "$1" | head -n 1
}

[ -x "$hook" ] || deny "harness/node_modules/.bin/comforge-hook is not installed"
pinned="$(version_of "$pin_file" "@comforge/cli")"
installed="$(version_of "$installed_file" "version")"
[ -n "$pinned" ] || deny "harness/package.json does not pin @comforge/cli exactly"
[ "$pinned" = "$installed" ] || deny "@comforge/cli $pinned is pinned in harness/ but ${installed:-nothing} is installed"

exec "$hook" "$client" --mode enforce --fail-closed
