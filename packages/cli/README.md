<p align="center">
  <a href="https://github.com/vikramrao1994/comforge">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-dark.svg">
      <img alt="Comforge" src="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-light.svg" height="40">
    </picture>
  </a>
</p>

# @comforge/cli

The `comforge` command. Search your repository's decisions, check a change against architecture and agent-security policy read from the base branch, exchange verified files on issues and pull requests, route a task to where it should start, adopt existing issues and pull requests, give each ticket its own checkout, validate the exact commit, and open a pull request with a completion record anyone can check. Every write to GitHub is a dry run until you pass `--execute`. The same lifecycle is available as functions for your own server.

[![npm](https://img.shields.io/npm/v/@comforge/cli?label=npm&color=1f2937)](https://www.npmjs.com/package/@comforge/cli)
[![License](https://img.shields.io/npm/l/@comforge/cli?color=1f2937)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)

Part of [Comforge](https://github.com/vikramrao1994/comforge), which gives coding agents a repository's decisions, its rules and a governed path to a pull request. This is the package to start with: the `comforge` command, the lifecycle services it runs, and the optional knowledge commands when `@comforge/knowledge` is installed. Add [`@comforge/mcp`](https://www.npmjs.com/package/@comforge/mcp) to give an agent client the same lifecycle as tools. [Quickstart](https://github.com/vikramrao1994/comforge/blob/main/docs/getting-started/quickstart-cli.md) · [recipes](https://github.com/vikramrao1994/comforge/blob/main/docs/recipes/README.md) · [benchmarks](https://github.com/vikramrao1994/comforge/blob/main/docs/benchmarks/README.md)

## Install

```sh
npm install --save-dev --save-exact @comforge/cli     # or: bun add -d --exact @comforge/cli
npx comforge --version                                # or: bunx comforge --version
```

## Quick example

```sh
npx comforge init --write        # write comforge.config.json (a bare `init` only previews it)
git add comforge.config.json && git commit -m "chore: configure comforge"   # merge it to your base branch
npx comforge doctor              # read-only environment, configuration and credential checks

export GITHUB_TOKEN=…            # only where GitHub commands run
npx comforge start ACME-101 --issue 42      # verify the specification, create an isolated checkout
cd ../widgets-agents/acme-101               # work here; commit with the trailer "Ticket: ACME-101"
npx comforge verify ACME-101                # run your validation commands on the exact commit
npx comforge deliver ACME-101 --title "Rate-limit exports" --result result.json            # dry run
npx comforge deliver ACME-101 --title "Rate-limit exports" --result result.json --execute  # PR + completion record
# People review and merge on GitHub, then:
npx comforge cleanup 17 --execute
```

Every command that writes to GitHub is a dry run until you pass `--execute`. Every command takes `--json` for deterministic output. The commands never merge, deploy, approve, request a review or close an issue: those stay with people.

## What it provides

| Command | What it does |
|---|---|
| `init`, `doctor`, `capabilities`, `schema` | Set up and inspect: detect conventions and write the configuration, run read-only checks, list commands and error codes, print the configuration's JSON Schema |
| `onboarding` | (cli 0.32.0+) `inspect` a repository, `plan` one setup for a path (`assurance`, `connected`, `factory` or `custom`), and `apply` exactly the plan you reviewed: it refuses when anything changed, writes all files or none, and keeps existing values and edited files. It never installs, commits or grants |
| `orient` | (cli 0.32.0+) What an agent needs before it starts a task, in one bounded read: the kind of task, pointers to decisions and files, what may be written, what is missing, and a handoff block |
| `context` | Route a task to its category in your routing manifest, with its intent class and where to start |
| `agent install` | Plan or write a client's agent integration: task-shaped skills, optionally the MCP server entry, and (0.17.0+) with `--hooks` a tool-call hook that denies direct pushes and GitHub writes before they run: Claude Code `PreToolUse`; Codex `PreToolUse` and an OpenCode plugin (0.18.0+; `--client codex|opencode`) (`agent hooks status|check|evaluate|uninstall`). `agent skills status|update|uninstall` (cli 0.32.0+) updates unedited skills and keeps edited ones until you decide |
| `start`, `adopt`, `revise`, `status` | Verify the specification and clone an isolated checkout; adopt an existing pull request in place (its earlier commits stay ungoverned); resume the initiative of an open pull request; show local state |
| `verify` | Run the trusted validation commands on the clean, committed head |
| `tdd` | Opt-in test-driven cycles (`workflow.tdd`, or `start --tdd observe\|enforce`): `begin` a criterion, then `red`, `green` and `refactor` execute the pinned test runner and record verified evidence; `status`, audited `reset` and `exception`. `verify` refuses an enforce-mode commit its evidence does not cover (cli 0.19.0+). From cli 0.20.0: `reset --expect`/`--allow-missing` corrects, and `reset --abandon` closes, a cycle with no accepted evidence; `{changed}` in `workflow.tdd.runner.run` runs only the test files changed since the initiative's base; `agent install --hooks --tdd-mode` gives the hook's TDD rules their own mode. From cli 0.21.0: `tdd recommend` gives advisory, read-only mode advice from the trusted `workflow.tddRecommendation` rules (disabled by default), and `--expect-test` (repeatable) names a test whose title contains commas, never split |
| `report` | `observe` the candidate's recorded facts, `generate` a report skeleton from them, write its `manifest`, and `verify` all three at `HEAD`. Local files only; a verified report is not an approval |
| `context --initiative` | One initiative's resume brief in one read: stage, checkout head, validation freshness, blockers, required literals and the next step; `--known DIGEST` answers only whether it changed |
| `knowledge` | `index`, `search`, `get`, `status` and `bundle` the repository's committed documents through the optional `@comforge/knowledge` package, loaded only when used |
| `hygiene` | `check`, `validate` and `plan` the repository against its hygiene policy through the optional `@comforge/validation` package; never changes a file |
| `architecture` | `check`, `validate`, `plan` and `graph`: domain boundaries, cycles and ownership over a language-independent dependency graph (optional `@comforge/validation`); incomplete facts exit 4 |
| `security` | `check` a change against the security policy read from the base branch (agent permissions, MCP endpoints, workflow permissions and required checks, secrets, protected paths, optional scanners), `validate` the whole tree, `explain` a finding, `doctor`, and print a proposed `baseline` (optional `@comforge/validation` 0.3.0+; cli 0.15.1+); incomplete facts exit 4 |
| `audit` | (cli 0.29.0+) The health of one exact commit: documentation, architecture, validation, security, agent readiness, maintainability and performance, as findings with evidence and coverage, never a score. `plan`, `run`, `report`, `compare`, `draft` a specification from selected findings; `--mode deep` adds an agent that can only read a copy of the commit. Never writes the repository or GitHub |
| `consumer` | `verify` that installed Comforge packages are exactly the released ones, `readback` a published version against its public Git release and provenance before adopting it, and `update` pins atomically (restored on failure, never committed) |
| `publish`, `complete`, `deliver` | Push the validated head and open or update its pull request; publish a completion record (`complete --template` prints a result skeleton, `complete --status` reads an issue's records and the current one); do both and read them back |
| `recover` | Settle unresolved writes from GitHub, or `--abandon` one a complete search did not find |
| `cleanup`, `migrate` | Remove a merged initiative's checkout; import an earlier lifecycle's state |
| `grant` | Print and sign owner grants (`grant template`, `grant sign`) |
| `spec publish`, `spec adopt`, `review publish`, `review list`, `review get` | Publish a specification issue, or adopt an existing hand-written issue as one in place; publish an advisory review; list a pull request's advisory reviews, or get the newest one a caller may act on as evidence |
| `comments`, `prs`, `artifact` | Read comments, pull requests and a file at an exact commit, as bounded untrusted text |
| `dispatch` | The optional local dispatcher (`@comforge/dispatch`; in the repository, not yet released): `scan` for eligible work, `authorize` one job, `run --once` or `watch` to start the signed-in agent in the governed checkout, `verify` and `deliver` through this lifecycle; `status`, `inspect`, `events`, `pause`, `cancel`, `recover`, `retry`, `enqueue`, `doctor`. Off until its local configuration enables it; never merges |
| `artifacts` | `attach` files to an issue or pull request (native GitHub storage first, a verified manifest per file, one idempotent comment), `list` them without downloading, `pull`, `get` and `verify` them byte-exact, `revoke` and `prune` them, and `inspect` an archive without extracting it (optional `@comforge/artifacts`; cli 0.16.0+) |
| `verification` | Experimental and off by default: `doctor`, `check` and `compare` ask a separately built, pinned model checker about dependency rules, policy changes and the dispatcher. `list`, `check --scope consumer` and `build` do so for models of your own (cli 0.31.0+). Advisory; whatever is not a proof exits 4 (optional `@comforge/verification`; cli 0.30.0+) |

Programmatic entry points:

| Export | Subpath | Use |
|---|---|---|
| `createLifecycleServices` | `@comforge/cli` | Every lifecycle, governance and read command as a function returning `{ ok, value }` or `{ ok: false, error }` |
| `createRemoteGovernance` | `@comforge/cli` | Specification, advisory-review and discussion-comment publication without a checkout, under a host-supplied verified configuration, credential, ledger and policy |
| `defaultRuntime` | `@comforge/cli` | The process-backed runtime the executable uses |
| `parseConfig`, `configJsonSchema` | `@comforge/cli/config` | Read and validate `comforge.config.json` |
| `routeTask`, `checkManifest` | `@comforge/cli/routing` | Context routing over a manifest |
| `createProtocolServices`, `profileFromConfig` | `@comforge/cli/protocols` | Specification, review and completion protocols under an explicit versioned profile |
| `createRuntimeAuthority`, `ed25519Signer` | `@comforge/cli/authority` | Execution grants and receipts for a host that runs work itself |

Writes need authorization from the trusted configuration, read from the base branch and never from the working tree: an owner-signed grant (`owner-grant` mode) or an explicit `operator` mode. With neither, every write is refused. Exit codes: `0` done, `1` refused by a governance check, `2` usage or configuration, `3` environment failure, `4` incomplete (rerun the same command).

## Compatibility

- Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later on `PATH`.
- macOS and Linux. Windows is refused with `unsupported-platform`.
- GitHub (github.com, or GitHub Enterprise through `repository.apiOrigin`). `gh` is needed only for assigning pull requests or as a credential source.
- Any project language: validation and provisioning are commands you configure.

Details: [compatibility](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/compatibility.md).

## Limitations

- **Not a sandbox.** `verify` runs your validation commands, and so the candidate's code, as you. Run untrusted work in a container or VM.
- **It governs only what goes through it.** Someone with write access can still push or merge by other means; use branch rulesets.
- **No exactly-once claim.** A write whose answer was lost is held as `indeterminate` and never sent again automatically; `comforge recover` looks for it.
- Local state lives in `.git/comforge/`. The file ledger needs a filesystem with hard links.

See [requirements and limits](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/cli.md#requirements-and-limits) and [authorization details](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/cli.md#authorization-details).

## Documentation

- [Repository README](https://github.com/vikramrao1994/comforge#readme)
- [CLI reference](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/cli.md), [configuration](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/configuration.md), [errors and exit codes](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/errors.md), [API](https://github.com/vikramrao1994/comforge/blob/main/docs/reference/api.md)
- [Recipes](https://github.com/vikramrao1994/comforge/tree/main/docs/recipes), including [a first governed initiative](https://github.com/vikramrao1994/comforge/blob/main/docs/recipes/01-first-governed-initiative.md) and [owner grants](https://github.com/vikramrao1994/comforge/blob/main/docs/recipes/05-owner-grants.md)
- [Architecture](https://github.com/vikramrao1994/comforge/blob/main/docs/concepts/architecture.md)
- [Runnable example](https://github.com/vikramrao1994/comforge/tree/main/examples/cli-consumer)
- [Changelog](https://github.com/vikramrao1994/comforge/blob/main/packages/cli/CHANGELOG.md)
- [License (Apache-2.0)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)
