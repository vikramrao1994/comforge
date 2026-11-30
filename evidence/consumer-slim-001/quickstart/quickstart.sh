#!/bin/bash
# Clean npm-only quickstart: published packages from the registry, no workspace, both runtimes.
set -u
PM=$1; DIR=$(mktemp -d); cd "$DIR"
export HOME="$DIR/home"; mkdir -p "$HOME"; export npm_config_cache="$DIR/npm-cache"
git init -q -b main app && cd app
git config user.name q; git config user.email q@example.invalid
printf 'test:\n\t@echo tests pass\n' > Makefile
printf '{"name":"app","private":true}\n' > package.json
git add . && git commit -qm init
git remote add origin https://github.com/acme/widgets.git
step() { echo "\$ $*"; "$@" 2>&1 | sed "s#$DIR#<tmp>#g"; echo "[exit ${PIPESTATUS[0]}]"; }
if [ "$PM" = npm ]; then
  step npm install --save-dev --save-exact --no-audit --no-fund @comforge/cli@0.9.0 @comforge/mcp@0.7.1 @comforge/knowledge@0.1.0
  X="npx"
else
  step bun add -d --exact @comforge/cli@0.9.0 @comforge/mcp@0.7.1 @comforge/knowledge@0.1.0
  X="bunx"
fi
echo "--- installed:"; node -e 'for (const p of ["cli","mcp","knowledge","core","github","ledger"]) { try { console.log(p, require(`./node_modules/@comforge/${p}/package.json`).version) } catch { console.log(p, "missing") } }'
step $X comforge --version
step $X comforge init
step $X comforge init --write
step $X comforge doctor
mkdir -p docs/decisions && printf '# 0001 — Clamp corrupt quantities\n\nNegative stock is clamped to zero.\n' > docs/decisions/0001-clamp.md
git add -A && git commit -qm "docs and config"
step $X comforge knowledge search "negative stock" --json --compact
step $X comforge-mcp --help
