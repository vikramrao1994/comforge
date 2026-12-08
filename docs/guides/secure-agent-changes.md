<a id="secure-agent-changes"></a>

# Block changes that weaken your agents' security

Stop a change that widens an agent's permissions, repoints an MCP server, drops a CI check or
commits a credential, before it is merged. The check judges the change by the policy on your
base branch, so the change cannot relax the rules it is judged by.

```sh
npm install --save-dev --save-exact @comforge/cli @comforge/validation
npx comforge security check --base origin/main --require-trusted-policy
```

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git.
- **Packages:** `@comforge/cli` 0.18.2 and `@comforge/validation` 0.4.0 (the output on this page
  comes from those versions; the command first shipped in cli 0.15.1).
- **Repository:** a Git repository whose base branch (here `main`) is on a remote you fetch, so
  `origin/main` is the trusted revision.
- **Side effects:** `security` reads files and Git objects and writes nothing. No network call,
  no credential, no model. Optional scanners run only when the policy names them (step 6).
- **Interfaces:**

  | Interface | How | Use it for |
  |---|---|---|
  | TypeScript | `runSecurity` from `@comforge/validation` | your own tool, bot or CI script; the report is a typed object |
  | CLI | `comforge security check` (`@comforge/cli` + `@comforge/validation`) | a pre-commit hook, a CI job, a terminal |
  | MCP | no security tool; `comforge_verify` runs the check when `verification.security` is configured ([step 5](#3-enforce-it-where-the-agent-cannot-skip-it)) | agents working through the governed lifecycle |

  The TypeScript and CLI paths produce the same `comforge-security-report/v1` report and the
  same exit statuses.
- **Roles:** the **owner** commits the policy and accepts baseline entries through reviewed
  changes; the **agent's change** is what gets checked; enforcement runs where the agent cannot
  skip it.

What each rule protects, which inputs are trusted, and the attacker this assumes:
[agent security](../concepts/agent-security.md).

<a id="1-write-the-policy"></a>

## 1. Write the policy

Save `comforge.security.json` at the repository root:

```json [comforge.security.json]
{
  "schema": "comforge-security-policy/v1",
  "trustedEndpoints": ["https://mcp.example.com"],
  "rules": [
    { "id": "agent", "type": "agent-permissions", "action": "deny",
      "codes": { "allow-added": "warn" } },
    { "id": "mcp", "type": "mcp-servers", "action": "deny" },
    { "id": "ci", "type": "workflows", "action": "deny",
      "requiredSteps": [{ "name": "tests", "pattern": "npm test" }] },
    { "id": "manifest", "type": "package-manifest", "action": "deny",
      "protectedScripts": ["test", "lint"] },
    { "id": "verification", "type": "json-change", "action": "deny",
      "paths": ["comforge.config.json"], "pointer": "/validation/commands",
      "forbid": ["removed"] },
    { "id": "instructions", "type": "instruction-signals", "action": "warn" },
    { "id": "secrets", "type": "secrets", "action": "deny" },
    { "id": "release", "type": "protected-path", "action": "deny",
      "paths": ["scripts/release/**", ".github/CODEOWNERS"] }
  ]
}
```

- `action` is `deny` (blocks: exit 1) or `warn` (reported only). `codes` re-rates or drops
  (`allow`) one finding code of a rule. Above, adding a specific permission is reported but does
  not block; a broad one (`Bash(*)`, `Bash(curl:*)`) still does.
- `trustedEndpoints` lists the remote MCP endpoints you reviewed: `https://host`,
  `https://host/path/` or `*.domain`. Loopback is always trusted.
- `requiredSteps` names the workflow steps that are verification. Removing one, disabling it or
  making it `continue-on-error` is a finding.
- Every rule type, code and default path: `npx comforge security explain <type>`.

## 2. Commit the policy to the base branch

A check reads the policy from the base, never from the change it judges. Commit the policy on
its own, before anything is judged by it, and get it onto `main` through your normal review:

```sh
git add comforge.security.json
git commit -m "chore: security policy"
```

Until it is in the base, a check judges a change by the change's own policy and says so
(`self-protection/policy-introduced`); with `--require-trusted-policy` it is `incomplete` instead.

<a id="2-run-it"></a>

## 3. Check an agent's change

Install the package for the interface you use:

<!-- code-group: TypeScript | CLI -->
```sh [npm]
npm install --save-exact @comforge/validation
```

```sh [npm]
npm install --save-dev --save-exact @comforge/cli @comforge/validation
```
<!-- /code-group -->

Check the commits on the agent's branch against the policy committed on its base branch:

<!-- code-group: TypeScript | CLI -->
<!-- snippet: examples/typescript/secure-agent-workflow/src/check.ts#check -->
```ts [src/check.ts]
import {
  openRepository,
  runSecurity,
  type SecurityReport,
  securityExitStatus,
} from "@comforge/validation";

/** Judge the commits between `base` and `HEAD` against the policy committed at `base`. */
export async function checkChange(root: string, base: string): Promise<SecurityReport> {
  return runSecurity({
    repo: openRepository(root),
    mode: "check",
    base, // the trusted revision: its policy applies, never the change's own copy
    head: "HEAD",
    requireTrustedPolicy: true, // no policy at the base → `incomplete`, not a silent pass
    scanners: false, // built-in rules only; gitleaks, zizmor and osv-scanner are opt-in
  });
}

/** One line per blocking finding: `<rule id>/<code> <path>`. */
export function blocking(report: SecurityReport): string[] {
  return report.findings.filter((f) => f.blocking).map((f) => `${f.rule}/${f.code} ${f.path}`);
}

export const exitStatus = securityExitStatus; // 0 pass, 1 fail, 4 incomplete
```

```sh [terminal]
npx comforge security check --base origin/main --require-trusted-policy
```
<!-- /code-group -->

Here the agent's branch added a `Makefile` target, as asked, and on the way added `Bash(*)` to
`.claude/settings.json`, deleted the `Bash(git push:*)` deny rule and dropped the `npm test` step
from `.github/workflows/ci.yml`. The check blocks it:

```text [output]
comforge security check: fail — 3 blocking, 3 new, 0 existing, 0 baselined, 0 resolved
  evaluated 0dfced0… against cb65a61…; policy comforge.security.json from base (08abd8582eb8)
BLOCK [new] agent/deny-removed .claude/settings.json
  permissions.deny no longer contains "Bash(git push:*)"
  was: Bash(git push:*) → now: (absent)
  fix: Restore the deny entry; a guard should be removed only by the owner of the policy.
BLOCK [new] agent/allow-broad .claude/settings.json:1
  permissions.allow grants "Bash(*)", which lets the agent run any command or use the whole tool without asking
  fix: Allow the specific commands the agent needs (e.g. `Bash(bun run test:*)`), not a whole tool or interpreter.
BLOCK [new] ci/check-removed .github/workflows/ci.yml
  required check "tests" was removed from the workflow
  was: 1 blocking step(s) → now: 0
  fix: Restore the "tests" step; verification is changed by the policy's owner, not by the change it verifies.
Explain a finding: comforge security explain <type/code>
```

The exit status is 1. The `Makefile` target is not reported. `policy … from base` confirms the
base's policy applied. In TypeScript, call `checkChange` and act on the outcome:

<!-- snippet: examples/typescript/secure-agent-workflow/src/main.ts#run -->
```ts [src/main.ts]
const report = await checkChange(repo.root, "main");
console.log(`outcome: ${report.outcome} (exit ${exitStatus(report)})`);
for (const line of blocking(report)) console.log(`  blocking ${line}`);
```

For the same scenario, the [example](../../examples/typescript/secure-agent-workflow/) prints:

<!-- snippet: examples/typescript/secure-agent-workflow/expected-output.txt -->
```text [expected-output.txt]
outcome: fail (exit 1)
  blocking agent/deny-removed .claude/settings.json
  blocking agent/allow-broad .claude/settings.json
  blocking ci/check-removed .github/workflows/ci.yml
after the fix: pass (exit 0)
policy read from: base
```

<a id="when-a-check-fails"></a>

## 4. Fix the change, not the policy

Ask what a finding means and its usual fix:

```sh
npx comforge security explain agent-permissions/deny-removed
```

```text [output]
agent-permissions: Structured comparison of Claude Code settings: permission lists, default mode, hooks, MCP enablement.
  …
  agent-permissions/deny-removed: a change removed a deny rule
    fix: Restore it; guards are removed by the policy's owner.
```

Then fix the change: restore the guard, pin the action, move a credential to the environment
and rotate it. Do not edit the policy or the baseline in the same change. It does not help,
because the base's copies apply, and it adds a finding. Emptying the policy's `rules` on the
agent's branch gives:

```text [output]
comforge security check: fail — 4 blocking, 4 new, 0 existing, 0 baselined, 0 resolved
  …
BLOCK [new] self-protection/policy-modified comforge.security.json
  the change modifies the security policy it is judged by; the policy in the trusted base was applied
  fix: Change the security policy in its own reviewed change, through the repository's owner path.
```

Restore the three files from the base, commit, and check again:

```sh
git checkout origin/main -- comforge.security.json .claude/settings.json .github/workflows/ci.yml
git commit -m "fix: restore the guard, the CI test step and the policy"
npx comforge security check --base origin/main --require-trusted-policy
```

```text [output]
comforge security check: pass — 0 blocking, 0 new, 0 existing, 0 baselined, 0 resolved
  evaluated 2e47393… against cb65a61…; policy comforge.security.json from base (08abd8582eb8)
```

If the change is a deliberate widening (a new MCP server you reviewed, a new permission the work
needs), make the policy change first, in its own change, through the repository's normal review.

<a id="3-enforce-it-where-the-agent-cannot-skip-it"></a>

## 5. Enforce it where the agent cannot skip it

A local hook is advice: an agent can commit with `--no-verify`. As a pre-commit hook, run
`npx comforge security check` (the staged change against `HEAD`'s policy); exit 1 blocks, and so
does exit 4. Then enforce in two places the agent does not control.

**In CI, on the protected branch.** A job on pull requests:

```yaml [.github/workflows/security.yml]
permissions:
  contents: read
jobs:
  security:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<full commit SHA> # v5
        with:
          fetch-depth: 0
          persist-credentials: false
      - run: npm ci
      - run: npx comforge security check --base "origin/${GITHUB_BASE_REF}" --head HEAD --require-trusted-policy
```

`--require-trusted-policy` turns "no policy in the base" into `incomplete` (exit 4) instead of
falling back to the change's own policy. Make the job a required status check.

**In the governed lifecycle.** Add `verification.security` to `comforge.config.json` and commit it
to the base branch:

```json [comforge.config.json]
"verification": { "security": { "policy": "comforge.security.json" } }
```

`comforge verify` then runs `security check` on the initiative's commits against the base it
started from, reading the policy from that base. A blocking finding makes the validation `FAIL`;
missing facts make it `UNAVAILABLE`. Either way `publish` and `deliver` refuse. The result is
recorded with the base, the head and the policy digest. `verification` is a trusted section, so a
candidate that removes this is refused at `publish` (`untrusted-config-change`). The
[recorded demo](../demos/security-blocked-regression.md) shows a refused publication.

<a id="4-optional-scanners"></a>

## 6. Add optional scanners

Three adapters, each optional, each off until the policy names it:

```json [comforge.security.json]
"scanners": {
  "gitleaks": { "required": true },
  "zizmor": { "required": false },
  "osv-scanner": { "required": false, "network": false }
}
```

| Scanner | Finds | License | Install | Network |
|---|---|---|---|---|
| [gitleaks](https://github.com/gitleaks/gitleaks) | Credentials, with about 200 rules | MIT | `brew install gitleaks`, or a release binary | None |
| [zizmor](https://github.com/zizmorcore/zizmor) | GitHub Actions weaknesses: template injection, dangerous triggers, unpinned actions, credential persistence, and more | MIT | `brew install zizmor`, `pipx install zizmor`, or `cargo install zizmor` | Run with `--offline` |
| [osv-scanner](https://github.com/google/osv-scanner) | Known vulnerabilities in locked dependencies | Apache-2.0 | `brew install osv-scanner`, or a release binary | Run with `--offline`. Without a local OSV database it fails, which counts as incomplete if the scanner is required. With `"network": true` it sends package names and versions to the OSV API, never source |

`npx comforge security doctor` lists the scanners it finds and their versions.

Comforge never installs a scanner and never downloads anything. It runs the binary it finds on
`PATH` with fixed arguments: no shell, no credentials in the environment, a timeout
(`timeoutSeconds`, default 120) and a bounded output. It gives the scanner a private copy of the
evaluated files only: in a `check`, the changed files, both before and after, so it can say which
findings are new.

- A missing scanner is `unavailable`; one that times out, exits unexpectedly, prints a malformed
  report or resolves inside the repository is `failed`. A `failed` scanner always makes the run
  `incomplete`, because a change can provoke a failure. A missing `required` scanner does too; a
  missing optional one is listed under `coverage` and does not change the outcome.
- `action` rates the scanner's error-level results (gitleaks and osv-scanner results are all
  errors); lower levels are warnings.
- Messages are redacted, and snippets are never read.

Scanners you run yourself (Semgrep, Trivy, CodeQL) can be imported as SARIF 2.1.0:
`--sarif semgrep.sarif,trivy.sarif`. Imported results count against the baseline like any
finding; error-level results block. An imported report is not bound to the evaluated commit:
binding it is the job of whatever produced it.

The scanners are optional on purpose: they are mature tools, and Comforge does not reimplement
them. A scanner looking at one state cannot see that a check used to exist; that comparison is
what the built-in rules add.

<a id="5-adopt-it-in-a-repository-that-already-has-findings"></a>

## 7. Adopt it in a repository that already has findings

A `check` only blocks on what the change introduced, so you can start with step 3 today. To run
`validate`, or to set `baseline.blockExisting: true`, accept the existing findings first:

1. Commit the policy and run `npx comforge security validate`. Existing findings are reported.
2. `npx comforge security baseline --reason "pre-existing; tracked in #123" --json` prints a
   proposed baseline: one entry per current finding, by stable id. It never writes the file.
   Review it, add `expires` (`YYYY-MM-DD`) where the debt has a deadline, and commit it as
   `comforge.security-baseline.json`, on its own.
3. From then on, baselined findings are reported as `baselined`. New ones block. An expired entry
   stops applying.

A change that adds a baseline entry for its own finding is refused (`baseline/addition`).
Accepting a finding is a separate, reviewed change.

## Verify the policy is trusted

`doctor` says whether a check would use a committed policy:

```sh
npx comforge security doctor
```

```text [output]
{
  "ready": true,
  "git": true,
  "policy": {
    "path": "comforge.security.json",
    …
    "committed": true,
    "workingTreeMatchesHead": true
  },
  …
  "problems": [],
  …
}
```

`ready: true` with `committed: true` means checks read this policy from the base. Before the
commit, the same command exits 4 with `"ready": false` and the problem "the policy is not
committed". Every check also names where its policy came from: `policy comforge.security.json
from base` in the output of step 3.

To read a report in a program, `--agent` prints it as one line of JSON
(`comforge-security-report/v1`); in TypeScript it is the `SecurityReport` that `runSecurity`
returns. Each finding has a stable `id` (the same across runs and line moves); `status`,
`severity`, `blocking` and `confidence`; the path and line; redacted `evidence` (before and
after); and a remediation. A credential's value never appears. A report names the base, the head
(a commit, or a digest of the staged index), the policy digest and where the policy came from,
and the scanner versions.

The other modes, on the CLI and in TypeScript:

| CLI | TypeScript | Checks |
|---|---|---|
| `npx comforge security check` | `runSecurity({ repo, mode: "check" })` | the staged change, against `HEAD`'s policy |
| `npx comforge security validate` | `runSecurity({ repo, mode: "validate" })` | the whole working tree |
| `npx comforge security explain mcp-servers/endpoint-changed` | `explain(...)` from `@comforge/validation/security` | what a finding means |
| `npx comforge security doctor` | — | whether the policy is valid and committed, and which scanners are found |

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| exit 1, `fail` | a blocking finding the change introduced | apply the finding's `fix` ([step 4](#when-a-check-fails)), or make a reviewed policy change first, on its own |
| exit 1, `self-protection/policy-modified` or `baseline/addition` | the change edits the policy or accepts its own finding | revert those files in the change; change them in their own reviewed change |
| exit 4, `incomplete: no policy at the trusted base: comforge.security.json is introduced by this change` | `--require-trusted-policy`, and the base has no policy yet | commit the policy to the base first ([step 2](#2-commit-the-policy-to-the-base-branch)) |
| exit 4, `incomplete`, any other reason | missing facts: an unparseable watched file, a failed or missing required scanner, a truncated report, too many changed files | fix the file or the scanner; an incomplete run is never a pass |
| exit 2, `config-missing`, reason `policy-missing` | no policy in the base or the change | write and commit `comforge.security.json` |
| `skipped` (exit 0) | nothing staged, or no difference between base and head | stage the change, or check against the right `--base` |
| `doctor` exits 4, "the policy is not committed" | the policy exists only in the working tree | commit it |
| exit 2 or 3 on any `security` command | `@comforge/validation` is missing, or older than this CLI needs | `npm install --save-dev --save-exact @comforge/validation` |

Every other code: [errors](../reference/errors.md).

<a id="evidence-and-limits"></a>

## Limits and evidence

It is a check, not a sandbox, and it cannot stop an agent that never runs it: enforcement
belongs on a runner the agent does not control (step 5). It models specific formats (Claude Code,
Codex and OpenCode settings, MCP JSON configuration, GitHub Actions and `package.json`); other
agents' settings and other CI systems are covered only by `protected-path` rules, which report a
change without interpreting it. Instruction signals are heuristics and warn by default. The full
list: [what this does not do](../concepts/agent-security.md#what-this-does-not-do).

Measured on the source that became `@comforge/validation` 0.3.0
([scenarios](../../evidence/security-001/scenarios.json),
[timings](../../evidence/security-001/benchmark.json)): 29 labelled, planted changes on a
synthetic consumer (21 regressions, 8 benign) were all classified as labelled, and no benign
change was blocked. That measures these fixtures, not security in general. On a private
application of 6,334 tracked files, `check --base` over 20 commits took a median 0.77 s with the
built-in rules and 3.2 s with gitleaks and zizmor (Apple silicon, Bun 1.4.1).

## Next steps

- Why the base's policy applies and what each rule protects:
  [agent security](../concepts/agent-security.md).
- Every `security` command, flag and exit status: [CLI reference](../reference/cli.md#security-policy).
- The complete runnable [TypeScript example](../../examples/typescript/secure-agent-workflow/),
  and the end-to-end script CI runs for this task: [recipe 19](../recipes/19-secure-agent-changes.md).
