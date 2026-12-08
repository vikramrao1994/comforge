# Recipe 16 — run the benchmark harness on a public fixture, offline

<!-- recipe: {"world": "repository"} -->

> **Guide:** [benchmark methodology](../benchmarks/methodology.md) (contributors to this repository only). This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

The [guided-integration-001](../benchmarks/guided-integration-001.md) campaign ran on a private
repository, so its sessions cannot be replayed. Its harness is public. This recipe builds a public
synthetic repository with real history and runs the harness's readiness checks against it. The
checks need no model and no network: they prepare the repository exactly as a session would,
prove the boundary, build the knowledge index, list the MCP tools, run a knowledge search and
install the guided treatment. Use it to check the harness, then point it at your own repository
to measure your own case.

**Prerequisites**
- This repository's checkout, Bun ≥ 1.4 and Git.
- `bun install --frozen-lockfile` in `benchmarks/experiments/repository-001`, which installs the
  benchmark's own exact pins: `@comforge/cli` 0.11.0, `@comforge/mcp` 0.9.0 and
  `@comforge/knowledge` 0.1.0 (published; historical benchmark pins).

**How this page is tested.** CI runs every `sh` block in this repository's checkout. Where the
benchmark has no install of its own, the first block runs the prerequisite install (the
benchmark's own lockfile, from the registry) and removes it at the end. The benchmark keeps the
pins its published campaign ran with; this repository's harness has moved on.

## 1. Build the public fixture

```sh recipe
cd benchmarks/experiments/repository-001
LINKED=""
if [ ! -e node_modules ]; then bun install --frozen-lockfile --silent && LINKED=1; fi
bun smokeFixture.ts "$ROOT/relay-queue"
```
<!-- recipe-expect: {"json": {"commit": "ea3249e7a0eed563579a399aeeab9bf901dd851c"}} -->

The fixture is a small job queue with two commits. A retry policy changed from exponential
backoff to a fixed interval with a ceiling, and the decision and its rejected alternative are
written down. Fixed identities and dates make the commit the same on every machine, and
[`public/relay-queue-plan.json`](../../benchmarks/experiments/repository-001/public/relay-queue-plan.json)
names that commit.

## 2. Check readiness, with no model

```sh recipe
bun runner.ts preflight --plan public/relay-queue-plan.json --source "$ROOT/relay-queue" --out "$ROOT/private" > preflight.json
node -e 'const p=require("./preflight.json"); console.log(JSON.stringify({ ok: p.ok, failed: p.failed, gates: p.gates.length, arms: p.arms }))'
rm preflight.json
```
<!-- recipe-expect: {"json": {"ok": true, "failed": []}} -->

Every gate must pass before a live stage may start. A live stage refuses to start without them.
The gates cover:
- the exact package pins;
- the prepared repository's boundary;
- no client-loaded assets in the vanilla configuration;
- the MCP server's version, tools, instructions and listing digests;
- a knowledge search that returns current results;
- the guided configuration's skills and guidance.

## 3. A live stage is separate, and yours to authorize

A live stage starts real Claude Code sessions. It runs only with an Ed25519 authorization that
you sign: `bun runner.ts template`, then `sign`, then `live`, as described in the
[harness README](../../benchmarks/experiments/repository-001/README.md). The authorization binds
the plan's digest, the stage, the run count, the versions and the isolation residuals you accept.
Nothing in this recipe or in CI starts one. The fixture is too small to show a difference between
configurations: it checks the machinery, not the result.

## 4. Clean up

```sh recipe
if [ -n "$LINKED" ]; then rm -rf node_modules; fi
```

## Errors

| Problem | Cause |
|---|---|
| `installed none, pinned 0.11.0` | the benchmark's install is missing: `bun install --frozen-lockfile` in its directory |
| `exists; the fixture is built into a new directory` | `smokeFixture.ts` never overwrites: pass a path that does not exist |
| a failed gate in `failed` | the preflight names it. A comparative stage refuses to start until it passes |

## Side effects, security, cleanup

- **Writes:** the fixture and the private output directory under the paths you pass. The harness
  creates its output directory 0700 and never inside a repository.
- **Network and model:** none in this recipe.
- **Security:** a real run's outputs (answers, traces, keys) stay in the private directory. Only
  aggregates you review are meant for publication.
- **Cleanup:** delete the fixture and the output directory.
