#!/bin/bash
# Reproduces the onboarding observations on four fixtures: an empty remote with an unborn clone, a
# README-only remote whose default branch is trunk, a Go service (HookRelay's shape), the same
# service started with `git init` + `git remote add` on a local `master`, before any fetch, and a
# TypeScript package. Usage: reproduce.sh CLI_ENTRY OUT.json
#   CLI_ENTRY: harness/node_modules/@comforge/cli/dist/cli.js (published) or packages/cli/src/cli.ts
# Remotes are local bare repositories made with `git clone --bare`; nothing is pushed or fetched
# from the network except `git ls-remote` against those local remotes.
set -euo pipefail
CLI="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
OUT="$(cd "$(dirname "$2")" && pwd)/$(basename "$2")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.invalid
export GIT_CONFIG_GLOBAL="$WORK/gitconfig"
printf '[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n' > "$GIT_CONFIG_GLOBAL"
cd "$WORK"

seed() { # name branch files...
  local name=$1 branch=$2; shift 2
  mkdir "$name.seed" && (cd "$name.seed" && git init -q -b "$branch" && "$@" && git add -A && git commit -qm seed)
  git clone -q --bare "$name.seed" "$name.git"
  printf '[url "%s"]\n\tinsteadOf = https://github.com/acme/%s.git\n' "$WORK/$name.git" "$name" >> "$GIT_CONFIG_GLOBAL"
  git clone -q "https://github.com/acme/$name.git" "$name"
}
readme() { echo "# HookRelay" > README.md; }
gosvc() {
  printf 'module example.com/hookrelay\n\ngo 1.22\n' > go.mod
  mkdir -p cmd/hookrelay internal/delivery internal/service
  printf 'package main\n\nimport "example.com/hookrelay/internal/service"\n\nfunc main() { service.Run() }\n' > cmd/hookrelay/main.go
  printf 'package service\n\nimport "example.com/hookrelay/internal/delivery"\n\nfunc Run() { delivery.Send() }\n' > internal/service/service.go
  printf 'package delivery\n\nfunc Send() {}\n' > internal/delivery/delivery.go
}
tspkg() {
  echo '{"name":"app","scripts":{"lint":"biome check .","typecheck":"tsc --noEmit","test":"vitest run"}}' > package.json
  echo '{}' > tsconfig.json; mkdir src; echo 'export const a = 1;' > src/index.ts
}

git init -q --bare -b main empty.git
printf '[url "%s"]\n\tinsteadOf = https://github.com/acme/empty.git\n' "$WORK/empty.git" >> "$GIT_CONFIG_GLOBAL"
git clone -q https://github.com/acme/empty.git empty 2>/dev/null
seed readme trunk readme
seed go main gosvc
seed ts main tspkg
# git init + remote add, before any fetch: no refs/remotes/origin/HEAD (Git 2.48+ creates it on
# fetch), and the local branch is master while the remote's default is main.
mkdir added && (cd added && git init -q -b master && gosvc && git add -A && git commit -qm local && git remote add origin https://github.com/acme/go.git)

run() { local o; o="$(cd "$1" && bun "$CLI" "${@:2}" --json 2>&1 || true)"; echo "${o:-null}"; }
summary() {
  local r=$1
  jq -n --arg fixture "$r" \
    --argjson init "$(run "$r" init)" \
    --argjson policies "$(run "$r" init --policies recommended)" \
    --argjson doctor "$(run "$r" doctor)" '{
      fixture: $fixture,
      baseBranch: $init.content.repository.baseBranch,
      branch: ($init.repository // null | if . then {source: .branchSource, status: .branchStatus, remoteEmpty} else null end),
      languages: ($init.repository.languages // null | if . then [.[].id] else null end),
      validation: [$init.content.validation.commands[].name],
      policies: (if $policies.error then $policies.error else [$policies.policies[]? | {kind, state}] end),
      doctorState: ($doctor.onboarding.state // null),
      capabilities: ($doctor.onboarding.capabilities // null | if . then [.[] | "\(.id)=\(.status)"] else null end)
    }'
}
jq -s '.' <(summary empty) <(summary readme) <(summary go) <(summary added) <(summary ts) > "$OUT"
