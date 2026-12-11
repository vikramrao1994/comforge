# Set up Comforge in a new or existing repository

Detect what your repository already has, write a configuration and starting policies that keep
it, and bring the setup to the base branch through your normal review. Nothing here pushes,
grants a permission or reads a credential; your agent can run every step, and the owner makes
the two decisions that are theirs. The [setup prompt generator](https://comforge.dev/start)
writes a prompt that asks an agent to follow this page.

```sh
npx comforge doctor                         # where the repository is, and what to do next
npx comforge init --policies recommended    # a preview: configuration and policies
npx comforge init --policies recommended --write
```

## Before you begin

- **Versions:** `@comforge/cli` 0.20.0 and `@comforge/validation` 0.7.0, unreleased candidates
  (implemented on `main`, not yet published). With 0.19.0, `init` proposes only `go test` for Go, has no `--policies`,
  `--base-branch` or `--language`, and `doctor` has no `onboarding` section. The output on this
  page comes from the 0.20.0 sources.
- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later; macOS or Linux.
  Go, Rust or Python repositories need their own toolchain for their validation commands.
- **Repository:** any Git repository: empty, with only a README, or with code. A GitHub remote
  lets `init` fill in the repository's owner and name.
- **Writes:** `init --write` writes `comforge.config.json` and, with `--policies`, up to three
  policy files, in your working tree only. `doctor` writes nothing. Neither pushes.
- **Credentials and network:** none are needed. `init` and `doctor` ask the remote which branch
  is its default (`git ls-remote`, the credential Git already has); `--offline` skips that.

## 1. Install the CLI

In a repository with a `package.json`:

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/validation
```

Without one (a Go or Rust repository), run the exact versions through npx, with install scripts
off:

```sh
npx --yes --ignore-scripts --package=@comforge/cli@0.20.0 --package=@comforge/validation@0.7.0 comforge doctor
```

npx fetches those versions without a lockfile's integrity check. A small `package.json` for
tooling, with both pinned and its lockfile committed, checks integrity and also enables the
[MCP server](quickstart-mcp.md) and the [tool-call hook](../concepts/tool-call-enforcement.md).
The rest of this page writes `npx comforge` for either form.

## 2. Check the state

```sh
npx comforge doctor --json | jq -c '.onboarding | {state, next}'
```

```text [output]
{"state":"uninitialized","next":["comforge init (add --policies recommended for starting policies), review the preview, then rerun with --write"]}
```

The state is one of the [setup states](#setup-states). `next` is the one thing to do now.

## 3. Preview

```sh
npx comforge init --policies recommended --json | jq -c '.repository | {defaultBranch, branchSource, branchStatus, languages: [.languages[].id], layout}'
```

```text [output]
{"defaultBranch":"main","branchSource":"remote","branchStatus":"confirmed","languages":["go"],"layout":"single"}
```

- **Base branch.** `confirmed` means the remote named it. `inferred` comes from local Git only
  (an empty remote, or no network); `ambiguous` and `unknown` mean you name it with
  `--base-branch NAME`, and `init --write` refuses to guess an unknown one. A stale
  `origin/HEAD` is reported, never used over the remote's answer.
- **Languages.** From `go.mod`, `package.json` (with `tsconfig.json`: TypeScript), `Cargo.toml`
  and `pyproject.toml`. An empty repository has none: pass `--language go` (or `typescript`,
  `javascript`, `rust`, `python`) and rerun `init` once the first files exist. Several languages,
  or manifests below the root, are reported in `notes`; a monorepo's commands are yours to add.
- **Nothing runs.** Detection reads files; it never runs a `package.json` script or a Makefile
  target.

The proposed validation commands and policies:

```sh
npx comforge init --policies recommended --json | jq -c '[.content.validation.commands[].name], [.policies[] | {kind, state}]'
```

```text [output]
["gofmt","vet","test","architecture","hygiene"]
[{"kind":"architecture","state":"absent"},{"kind":"hygiene","state":"absent"},{"kind":"security","state":"absent"}]
```

For Go: a format check that lists files and never rewrites them, `go vet ./...` and
`go test ./...`. `go test -race` and `govulncheck` are in `recommendations`: they need cgo or a
network that CI may not have, and application scanning stays separate from Comforge's security
policy. For JavaScript and TypeScript: the `lint`, `typecheck` and `test` scripts the package
already has, through its package manager. The `content` of each policy is in the preview:

- **Architecture:** one domain per source directory, each allowed exactly the imports it has
  today, with `domain-dependencies` and `cycles` rules. It passes on the day you adopt it; remove
  the imports you do not want, and from then on each new dependency is a policy change.
- **Hygiene:** the Comforge files must not disappear; files over 1 MiB are refused.
- **Security:** agent permissions, MCP servers, CI workflows (when there are any), validation
  commands, secrets and [policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves), judged by the
  policy on the base branch.

Choose fewer with `--policies security` or `--policies architecture,hygiene`; leave the flag out
for none.

## 4. Write them

```sh
npx comforge init --policies recommended --write --json | jq -c '{written, files}'
```

```text [output]
{"written":true,"files":["comforge.config.json","comforge.architecture.json","comforge.hygiene.json","comforge.security.json"]}
```

Rerunning `init` is safe. With a configuration in place it adds only missing settings and keeps
every value you set: `changes` lists what it would `add`, the values it `keep`s and the
validation commands it only `suggest`s. An existing policy is never replaced. `--force`
replaces the configuration, and only that.

## 5. Merge through review

Commit the files on a branch and open a pull request to the base branch, or commit them there
if that is how your repository works. This first change is the owner's: Comforge trusts only
the configuration on the base branch, so it cannot approve or push its own setup.

```sh
git switch -c adopt-comforge
git add comforge.config.json comforge.*.json
git commit -m "chore: adopt comforge"
```

```sh
npx comforge doctor --json | jq -c '.onboarding | {state, next}'
```

```text [output]
{"state":"awaiting-trusted-baseline","next":["push and merge the commit with comforge.config.json to main through your normal review (the remote is the trusted base, a local commit is not), then git fetch and rerun comforge doctor"]}
```

Push the branch and open the pull request the way you always do. Once the owner merged it and
you fetched, the state moves on; read-only use works from here.

## 6. Give your agent its skills

```sh
npx comforge agent install --client claude-code          # or codex, opencode: a preview
npx comforge agent install --client claude-code --write
```

Another agent uses the CLI directly; it needs no install.

## 7. Owner decisions

Governed delivery (specification issues, pull requests, completion records) needs two owner
decisions on the base branch. `doctor` lists them under `onboarding.authorization.guidance`:

- `security.authorization`: `owner-grant` (a signed grant per write, the narrowest) or
  `operator` ([authorization and trust](../security/authorization-and-trust.md)).
- A credential where GitHub commands run: a fine-grained token for this one repository with
  Contents, Pull requests and Issues read and write, in the environment variable the
  configuration names. Never in the repository, a prompt or an agent's instructions.

## 8. Optional: test-driven development

Off unless you choose it; setup never turns it on. To see what it would configure:

```sh
npx comforge init --tdd off      # a preview: tdd.proposal and the workflow.tdd it would add
```

`init` reads the runner from the repository's files. For Bun or Vitest it proposes a runner
with `{changed}`, so each cycle runs only the changed test files (cli 0.20.0, not yet
published). For Go and pytest it proposes the whole command. It proposes nothing for Jest,
Mocha or Playwright. With `--write`, `off` configures the runner and leaves each task to opt in
with `start --tdd observe|enforce`; `observe` or `enforce` sets the repository default. A rerun
keeps a policy you already have. `workflow.tdd` is trusted: it applies once merged to the base
branch, and lowering it later is a policy change the owner accepts. Cycles, exceptions and
recovery: [test-driven development](../concepts/test-driven-development.md).

## Verify the setup

```sh
npx comforge doctor
```

`onboarding.state` is `ready-read-only` or `awaiting-owner-authorization` once the setup is on
the base branch, and `ready-governed` once the owner set authorization and the credential is
present. Each validation command runs: `npx comforge verify` runs them all on a ticket's head.

<a id="setup-states"></a>

## What doctor reports

`onboarding.state`, in order:

| State | Means | Next |
|---|---|---|
| `uninitialized` | no `comforge.config.json` | `comforge init` |
| `local-plan` | the configuration exists only in the working tree | commit it; open a pull request |
| `awaiting-trusted-baseline` | committed locally, not on the remote base branch | push and merge through review, then `git fetch` |
| `awaiting-owner-authorization` | on the base branch; writes refused | read-only use works; the owner sets `security.authorization` |
| `ready-read-only` | authorization set; a blocker remains | fix `lifecycle.blockers` |
| `ready-governed` | `start`, `publish` and `deliver` can run | |

`onboarding.capabilities` gives each capability of the adoption catalog a `status`
(`active`, `available`, `recommended`, `blocked`, `unsupported` or `unknown`), a stable
`reasonCode`, its `prerequisites`, a `remediation` and the `evidence` it was decided from. For
example, a Go repository without a `package.json`, after step 4:

```sh
npx comforge doctor --json | jq -r '.onboarding.capabilities[] | "\(.id)  \(.status)  \(.reasonCode)"'
```

```text [output]
validation  active  COMMANDS_CONFIGURED
agent-skills  recommended  SKILLS_MISSING
architecture  active  POLICY_PRESENT
hygiene  active  POLICY_PRESENT
security  blocked  BASELINE_MISSING
policy-governance  blocked  BASELINE_MISSING
knowledge  available  PACKAGE_INSTALLED
mcp  blocked  MCP_NEEDS_PACKAGE_JSON
agent-hooks  blocked  HOOK_NEEDS_PACKAGE_JSON
governed-delivery  blocked  BASELINE_MISSING
tdd  available  TDD_OFF
tdd-recovery  available  TDD_NOT_CONFIGURED
tdd-focused-runs  unsupported  NO_FOCUSED_RUNNER
```

The three `tdd` capabilities are opt-in: `available` at most until you configure them, never
`recommended`.

Recommendations are advice: `doctor` never enables, grants or installs anything.

## Troubleshooting

- **`branchStatus` is `unknown` and `init --write` exits 1:** a detached checkout with no remote
  default. Pass `--base-branch NAME`.
- **The remote could not be read:** a private remote needs the Git credential you use to fetch;
  offline, pass `--offline --base-branch NAME`.
- **`init --write` exits 1 with no file:** no GitHub remote, so the owner and name are unknown.
  Set them in the preview's `content` and write the file yourself, or add the GitHub remote.
- **A policy is `unavailable`:** `@comforge/validation` is not installed next to the CLI, or is
  older than 0.7.0.
- **The architecture check is `incomplete`:** the analyzer for your language needs its optional
  packages (`web-tree-sitter` and `tree-sitter-go` for Go; `ts-morph` for TypeScript). The
  proposed npx command includes them.
- **`mcp` or `agent-hooks` is `blocked`:** both are installed from a `package.json`; see step 1.

## Next steps

- [Search your decisions](../guides/find-decisions.md) before the agent starts work.
- [Govern policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves): what happens when a change
  relaxes a policy.
- [Run a governed change](../guides/govern-writes.md) once the owner set authorization.
- [Adopt existing issues and pull requests](existing-repository.md).
