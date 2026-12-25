# Audit a repository's health

Find what is worth fixing before you have a task: a documented command that no longer exists, a
test marked `.only`, a policy weakened against the base branch. An audit reads one exact commit and
answers with findings, their evidence and what it could not check.

```sh
npx comforge audit plan --scopes documentation,validation
npx comforge audit run --plan-id aud-plan-…
```

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git; macOS or Linux.
- **Packages:** `@comforge/cli` 0.29.0 (published). The architecture, hygiene and security checks also need
  `@comforge/validation`; a deep audit and a handoff need `@comforge/dispatch` 0.9.0.
- **Repository:** any Git repository with a commit. No Comforge configuration is needed; checks that
  need one say so.
- **Side effects:** the commit's files are copied to a private temporary folder and removed
  afterwards. Plans, runs and reports are kept under `$XDG_STATE_HOME/comforge/audits/` (by default
  `~/.local/state/comforge/audits/`). The checkout, its Git directory and GitHub are never written, and
  no script, test, build or scanner of the repository is run.
- **Interfaces:** the CLI; `openAudits` from `@comforge/cli`; Repository Health in Comforge Studio
  ([below](#use-it-in-comforge-studio)). There is no MCP tool: an agent reads a report through the CLI.
- **Roles:** anyone may audit. An audit approves nothing, starts no job and publishes nothing.

## 1. Plan it

```sh
npx comforge audit plan --scopes documentation,validation,security --ref HEAD
```

The plan pins the commit, so a branch that moves changes nothing. It lists every check as `available`,
`blocked` (something is missing here) or `not-applicable` (nothing to check), with a reason code. If
the checkout has uncommitted changes, the plan says that they are not included.

| Scope | What is checked |
|---|---|
| `documentation` | a README; internal links and heading anchors; package scripts the documents name; numbered decision records |
| `architecture` | the repository's own [architecture and hygiene policies](enforce-architecture.md) |
| `validation` | configured validation commands; CI that runs tests; tests that exist, assert and are not narrowed by `.only`; the test-first policy (off is not a finding) |
| `security` | credentials, agent permissions and workflows under the repository's [security policy](secure-agent-changes.md); a policy weakened against the trusted base |
| `agent-readiness` | what `doctor` says about the commit; agent instructions, and files they name that do not exist |
| `maintainability` | file length and identical files, only against limits you set |
| `performance` | committed measurements against budgets you declare; the audit measures nothing |

Without `--scopes`, all seven are planned.

## 2. Run it

```sh
npx comforge audit run --plan-id aud-plan-…
npx comforge audit report --run-id aud-run-…
```

`run` exits 0 when every check that applies finished, whatever it found, and 4 when one was
incomplete, failed or was cancelled. Findings are a result, not an error.

Read three things in the report:

- **Checks**: `pass` means the check finished and found nothing. `incomplete`, `not-checked` and
  `not-applicable` are not a pass. There is no score.
- **Severity and assurance**: a `deterministic` finding comes from a fixed check. What an agent reports
  is marked as such ([deep audits](#add-an-agent-investigation)). `advisory` marks a heuristic.
- **Evidence**: the path, the lines and their SHA-256 at that commit. Lines that may hold a credential
  are located and never quoted.

A second run of the same commit reuses the results of finished checks. `audit cancel --run-id ID`
stops a run at its next check. If the process ends, the run reads as `failed` (`INTERRUPTED`); run the
plan again.

## 3. Turn findings into a specification

```sh
npx comforge audit draft --run-id aud-run-… --findings FINGERPRINT,FINGERPRINT > spec.md
npx comforge spec publish HEALTH-12345678 --title "Fix the documented commands" --body-file spec.md
```

`draft` prints a specification with the evidence, acceptance criteria and required tests. Edit it.
`--json` also gives a ticket made from the selection, so publishing the same findings twice finds the
first issue. `spec publish` is a dry run until `--execute` and needs the repository's own
authorization. Publishing does not authorize the work: that is a
[separate decision](local-dispatch.md#4-authorize-one-job).

An `unverified` finding is refused: check it first.

## 4. Audit the result and compare

```sh
npx comforge audit plan --scopes documentation --ref <delivered commit>
npx comforge audit run --plan-id aud-plan-…
npx comforge audit compare --from aud-run-… --to aud-run-…
```

A finding is `resolved` only when the check that reported it finished again, under the same rules and
the same configuration, and no longer reports it. Otherwise it is `unknown`, with the reason. A finding
that moved to another line is still the same one.

## Verify an audit

Read a run back and check that it is about the commit you mean:

```sh
npx comforge audit status --run-id aud-run-… --json
```

`state` is `completed`, `commit` is the commit you planned and `current` is `true` while the ref still
names it. `git status` shows what it showed before: an audit leaves the checkout as it was.

## Set your own limits

Save `comforge.audit.json` at the repository root and commit it. Without it, maintainability and
performance are `not-checked`: no limit is assumed for you.

```json [comforge.audit.json]
{
  "schema": "comforge-audit-config/v1",
  "documentation": { "exclude": ["docs/archive/**"] },
  "maintainability": { "maxFileLines": 800, "duplicateMinBytes": 512 },
  "performance": {
    "budgets": [
      { "id": "startup", "file": "perf/latest.json", "pointer": "/startupMs", "max": 300, "unit": "ms" }
    ]
  }
}
```

## Add an agent investigation

```sh
npx comforge audit plan --mode deep --scopes documentation,validation --model sonnet
npx comforge audit run --plan-id aud-plan-… --execute
```

`--mode deep` adds an agent that looks for what fixed checks cannot see, such as documentation that
contradicts the source. It uses your own model account, so `run` needs `--execute`.

The agent is Claude Code, started with no built-in tool and one MCP server: a reader of the copied
commit, with three tools (list, read, search). It has no shell, no write and no network tool, no
settings of yours, no GitHub credential, and files that look like credentials are removed from the copy
first. The client itself still talks to its model provider, so the parts of the repository it reads are
sent there. If the client reports any other tool, its answer is refused (`ISOLATION_UNVERIFIED`).

The repository must be in your [dispatch configuration](local-dispatch.md) with `claude-code` allowed.
Codex and OpenCode are not used: they can read outside the copy. When no agent can be isolated, the
fixed checks still run and the investigation is `not-checked`.

What the agent says is a claim:

- each finding must quote the lines it cites; a wrong path, range or quote drops it, and `rejected`
  counts why;
- critical, high and security findings go to a second, fresh session that tries to refute them. They
  are `confirmed` if it agrees and `unverified` otherwise. It is the same kind of model, so it can
  share a blind spot;
- `compare` never calls an agent's finding resolved: another run may simply report differently.

## Continue it in your own terminal

```sh
npx comforge audit handoff --run-id aud-run-… --client claude-code
```

This prints a prompt with the commit and the findings for an agent you start yourself. It asks for a
read-only check, but a prompt is not a restriction: your client's own permissions apply.

## Use it in Comforge Studio

**Repository Health** plans, runs, follows and compares audits, and opens a draft in **New
specification**. **Run quick audit** plans and starts every fixed check in one step; **Choose checks** shows
the plan first, and a deep audit always goes through it and a system dialog. Buttons on a repository's tabs
and in Knowledge preselect the matching scope. It needs Studio 0.1.10 or later; since 0.1.12 any
[folder you choose](dispatcher-desktop.md#open-a-repository-without-the-dispatcher) can be audited, with no
dispatcher and no GitHub account.

## Send the events elsewhere

`audit events --run-id ID --format cloudevents` prints a run's journal as CloudEvents 1.0:
identifiers, states and counts, never repository text. Each event has a stable `id`, and `--since N`
continues after the last sequence you have, so a scheduled job (cron, CI or an n8n command node) can
forward them once. Comforge sends nothing by itself, and an event starts nothing.

## Troubleshooting

| You see | Do this |
|---|---|
| `POLICY_MISSING`, `CONFIG_MISSING` | The check has no policy to judge by. Add one with `comforge init --policies recommended`, or ignore the scope |
| `ENGINE_INCOMPLETE` | An analyzer could not read every fact. `note` says which; install the analyzer it names |
| `VALIDATION_PACKAGE_MISSING` | Install `@comforge/validation` next to the CLI |
| `audit-running` | One audit of a repository runs at a time. Wait, or cancel it |
| `current: false` | The ref names another commit now. Plan again |
| `CONFIGURATION_DIFFERS` in a comparison | The policy changed between the two audits, so silence proves nothing. Audit the older commit again with the same policy, or read the finding yourself |

## Limits

- An audit does not run tests, measure coverage or performance, or scan dependencies.
- It does not see uncommitted work, repository settings on GitHub, or this computer's credentials and
  tools ([`comforge doctor`](../reference/cli.md#setup-and-discovery) does).
- Architecture checks start `cargo metadata --offline` when the policy configures the Rust analyzer.
  The repository's Cargo and toolchain settings are removed from the copy first.
- At most 500 findings are kept per run, and the reports of the last 50 runs per repository.

## Next steps

- [Every option](../reference/cli.md#repository-health-audits)
- [Why it is built this way](../decisions/0017-repository-health-audits.md)
- [Run the specification with a local agent](local-dispatch.md)
