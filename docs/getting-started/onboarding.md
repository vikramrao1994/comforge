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

- **Versions:** `@comforge/cli` 0.31.0 and `@comforge/validation` 0.8.0 (published); cli 0.20.0 or later has the numbered steps;
  [the reviewed plan](#one-reviewed-plan) and `orient` need 0.32.0.
  With 0.19.0, `init` proposes only `go test` for Go, has no `--policies`,
  `--base-branch` or `--language`, and `doctor` has no `onboarding` section. The output on this
  page comes from cli 0.20.0.
- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later; macOS or Linux.
  Go, Rust or Python repositories need their own toolchain for their validation commands.
- **Repository:** any Git repository: empty, with only a README, or with code. A GitHub remote
  lets `init` fill in the repository's owner and name.
- **Writes:** `init --write` writes `comforge.config.json` and, with `--policies`, up to three
  policy files, in your working tree only. `doctor` writes nothing. Neither pushes.
- **Credentials and network:** none are needed. `init` and `doctor` ask the remote which branch
  is its default (`git ls-remote`, the credential Git already has); `--offline` skips that.

## Choose where to start

| Path | You get | It needs |
|---|---|---|
| **Assurance** | your own checks, and architecture, hygiene and security rules, on this computer | no agent, no account; the configuration needs a GitHub remote, the policies do not |
| **Connected agents** | assurance; your agent gets skills, the repository's decisions and a read-only MCP server | Claude Code, Codex or OpenCode; the MCP server needs `@comforge/mcp` pinned to an exact version in `package.json` and installed |
| **Software factory** | connected agents, and governed delivery | GitHub, and the owner's authorization on the base branch |

`onboarding inspect` recommends one, and you decide: **connected** when the repository has files of an agent,
**factory** (before connected) when its configuration already has a specification section, otherwise **assurance**. Each later
path keeps what an earlier one set up. Two more profiles exist for a plan: `minimal` (validation commands and
agent skills) and `custom` (exactly the parts you list with `--capabilities`: `validation`, `architecture`,
`hygiene`, `security`, `agent-skills`, `mcp`, `governed-delivery`). None needs the
[dispatcher](../guides/dispatcher-desktop.md). Test-first cycles, model checking and tool-call hooks
are in no path: you add them yourself.

## One reviewed plan

From cli 0.32.0, one plan covers steps 2 to 4 and 6 of this page:

```sh
npx comforge onboarding inspect
npx comforge onboarding plan --profile connected --agents claude-code
npx comforge onboarding apply --profile connected --agents claude-code --expect-digest <digest> --execute
```

The plan prints the third command with its digest. It names that plan and no other.

- **`inspect`** reads files and Git. It runs nothing of the repository and asks no network.
- **`plan`** lists every file as `add`, `keep`, `suggest` (a step of its own, with its command) or
  `conflict` (something of yours is in the way, and stays). `unresolved` holds the questions only you
  can answer. Read it, or have your agent show it to you.
- **`apply`** computes the plan again and writes only when nothing changed since you read it, all
  files or none. If it answers `stale`, `detail.reason` says what moved; by a digest alone that is not known, and it says `NOT_THIS_PLAN`. Plan again. Without
  `--execute` it only checks. `--plan FILE` (or `-`, a pipe) takes the output of `plan --json` instead of a digest.
- **`--agents`** names the agents that work here: `claude-code`, `codex`, `opencode`, or `none`. Left out, the
  plan takes those whose own files are in the repository: `CLAUDE.md`, `.claude` or `.mcp.json`; `.codex`;
  `opencode.json`, `opencode.jsonc` or `.opencode`. `AGENTS.md` alone names no agent, so the plan asks.

A plan always ends with a status and one next step:

| Status | Means | Who goes on |
|---|---|---|
| `awaiting-owner-decision` | a question has to be answered first | you |
| `ready-to-apply-local` | the files can be written from here | your agent, after your yes to this plan |
| `plan-ready` | the same, but whether they can be written is not known | your agent, after your yes |
| `assisted-required` | this session cannot write a place of the plan | you, with the printed command |
| `applied-local-draft` | written, and not on the base branch | you: [merge it](#5-merge-through-review) |
| `awaiting-trusted-baseline` | committed, and not on the base branch | you: merge it |
| `awaiting-authorization`, `ready-read-only`, `ready-governed` | nothing to write; see the [setup states](#setup-states) | the owner, for governed writes |
| `conflict`, `unavailable` | the configuration is not valid; or nothing can be written yet | you, as the plan says |

### When your agent cannot write the files

Codex keeps `.git`, `.agents` and `.codex` read-only for the commands it runs. That is right, and Comforge does
not work around it. The plan says `assisted-required` before anything is written:

1. The agent shows you the plan and its command, and stops.
2. You run the command in a terminal of your own in the same checkout, or press **Write** in
   [Studio](../guides/dispatcher-desktop.md).
3. You tell the agent that it ran. It reads the result with `onboarding inspect` and goes on.

If you want only the checks, `--profile assurance --agents none` needs none of those places. It is a plan of its own.

### In another session

`plan --json` holds a receipt, `guide.continuation`: the choices, the digest and what is open, without any file
content. `npx comforge onboarding plan --from receipt.json` makes the plan anew from it and says whether it is still the
same one. A receipt is never an approval. A remote MCP server has no checkout, so it can only name these commands.

### What the plan does with what is there

| In the repository | In the plan |
|---|---|
| no GitHub remote | the policies are added; the configuration is a `suggest`, because it names a GitHub repository |
| no source directory yet, or files that Git does not know | the architecture policy is a `suggest`: `git add` the files, then plan again |
| JavaScript only, or Python | the architecture policy is a `suggest`. For JavaScript you can write one by hand; Python has no analyzer |
| Rust, alone or beside another language | the architecture policy is a `suggest` with its own command, because reading a workspace starts `cargo` |
| a configuration that is valid | `keep`, or `add` where a section that `init` proposes is missing; the plan names it, and every value you set stays. More validation commands are only named |
| something that cannot be read or is not valid where a file would go: a cut-off configuration, `.mcp.json` with a comment, a file named `.claude` | `conflict` for that place; the rest of the plan stands |
| a policy of your own | `keep`, also when it is not valid: `comforge architecture validate` says so |
| only `AGENTS.md`, or `--agents none` on a path with agents | no skills and no MCP entry in the plan; without a choice it asks |
| a skill you edited | `conflict` until you decide with `agent skills update`; `keep` after `--keep` |
| a symbolic link where a file would go | `conflict`: a plan never writes through a link |
| an MCP entry for `comforge` | `keep` when `agent install --mcp` writes it, with any `--toolset`; `conflict` when you changed it |
| an `opencode.json(c)` with comments, or an MCP file with a layout of its own | `suggest`: the entry to add by hand |
| `@comforge/mcp` missing, not an exact version, or not installed | `suggest`: pin it and install, then plan again |

### When two branches claim to be the base

The base branch's configuration decides what is trusted. If your checkout names another base than the
remote's default branch does, a plan is not applied, and every command that would trust it refuses with both
names: nothing starts, and no credential is sent anywhere. Work that has started goes on. For a release branch with a base of its own, the owner confirms it once in the clone:

```sh
git config --local --add comforge.confirmedBase origin/release/1.x
```

No commit can set that. Only the remote this clone came from decides; a fork added as a second remote
does not vouch for itself. Comforge asks that remote for its default branch each
time before it uses a credential or starts governed work, so a renamed branch counts at once. A default
branch without a configuration counts as another name too: confirm the base in the same way, or merge the setup there.

An existing value, policy or edited skill is never replaced. `apply` prints the `git add` for what it
wrote. The result is a local draft: go on with [step 5](#5-merge-through-review). For a first look at
the commit, which needs no merge: `npx comforge audit plan --mode quick`, then the `audit run` it prints
([audits](../reference/cli.md#repository-health-audits)). With an earlier CLI, or to see each command by itself, follow all
the steps.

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
git add comforge.config.json comforge.*.json      # and .claude/skills or .agents/skills, if they were written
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

After a Comforge upgrade, `npx comforge agent skills status --client claude-code` (cli 0.32.0+) says
which skills are older than your CLI and which you edited. `agent skills update` replaces the unedited
ones; an edited one waits for your `--keep`, `--merge` or `--replace`.

An agent starts a task with `npx comforge orient --task "<the task>" --agent` (cli 0.32.0+): one
bounded read of what is known, allowed and missing here. It is also what one agent hands to the next.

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
with `{changed}`, so each cycle runs only the changed test files (cli 0.20.0+). For Go and pytest it proposes the whole command. It proposes nothing for Jest,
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
  packages (`web-tree-sitter` and `tree-sitter-go` for Go; `ts-morph` for TypeScript). The npx
  command in `validation.commands` that `init` proposes includes them; the one in step 1 does not.
- **`mcp` or `agent-hooks` is `blocked`:** both are installed from a `package.json`; see step 1.

## Next steps

- [Search your decisions](../guides/find-decisions.md) before the agent starts work.
- [Govern policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves): what happens when a change
  relaxes a policy.
- [Run a governed change](../guides/govern-writes.md) once the owner set authorization.
- [Adopt existing issues and pull requests](existing-repository.md).
