# Secure agent changes

Catch a change that widens an agent's permissions, repoints an MCP server, weakens CI or commits
a credential before it is merged, using the trusted base's policy. Read
[agent security](../concepts/agent-security.md) first for what this does and does not protect.

**Status:** published in `@comforge/validation` 0.4.0 with `@comforge/cli` 0.18.0 (first usable
in cli 0.15.1). Node.js ≥ 22.18 or Bun ≥ 1.4, and Git.

| Interface | How | Use it for |
|---|---|---|
| TypeScript | `runSecurity` from `@comforge/validation` | your own tool, bot or CI script; the report is a typed object |
| CLI | `comforge security check` (`@comforge/cli` + `@comforge/validation`) | a pre-commit hook, a CI job, a terminal |
| MCP | no security tool; `comforge_verify` runs the check when `verification.security` is configured ([section 3](#3-enforce-it-where-the-agent-cannot-skip-it)) | agents working through the governed lifecycle |

Both the TypeScript and the CLI path produce the same `comforge-security-report/v1` report and use
the same exit statuses. Roles stay separate whichever you use: the **owner** commits the policy
and accepts baseline entries through reviewed changes; the **agent's change** is what gets
checked; enforcement runs where the agent cannot skip it.

See it work first: the runnable [TypeScript example](../../examples/typescript/secure-agent-workflow/),
the [recorded demo](../demos/security-blocked-regression.md) (blocked, then remediated) and the CLI
[recipe 19](../recipes/19-secure-agent-changes.md). CI runs all three against the published
packages.

## 1. Write the policy

`comforge.security.json`, at the repository root:

```json
{
  "schema": "comforge-security-policy/v1",
  "trustedEndpoints": ["https://mcp.example.com"],
  "rules": [
    { "id": "agent", "type": "agent-permissions", "action": "deny",
      "codes": { "allow-added": "warn" } },
    { "id": "mcp", "type": "mcp-servers", "action": "deny" },
    { "id": "ci", "type": "workflows", "action": "deny",
      "requiredSteps": [{ "name": "tests", "pattern": "bun run test" }] },
    { "id": "manifest", "type": "package-manifest", "action": "deny",
      "protectedScripts": ["test", "lint"] },
    { "id": "verification", "type": "json-change", "action": "deny",
      "paths": ["comforge.config.json"], "pointer": "/validation/commands",
      "forbid": ["removed"] },
    { "id": "instructions", "type": "instruction-signals", "action": "warn" },
    { "id": "secrets", "type": "secrets", "action": "deny" },
    { "id": "release", "type": "protected-path", "action": "deny",
      "paths": ["tooling/release/**", ".github/CODEOWNERS"] }
  ]
}
```

- `action` is `deny` (blocks: exit 1) or `warn` (reported only). `codes` re-rates or drops (`allow`)
  one finding code of a rule. Above, adding a specific permission is reported but does not block;
  a broad one (`Bash(*)`, `Bash(curl:*)`) still does.
- `trustedEndpoints` lists the remote MCP endpoints you reviewed: `https://host`,
  `https://host/path/` or `*.domain`. Loopback is always trusted.
- `requiredSteps` names the workflow steps that are verification. Removing one, disabling it or
  making it `continue-on-error` is a finding.
- Every rule type, code and default path: `npx comforge security explain <type>`.

Commit the policy on its own, before anything is judged by it. Until it is in the base, a check
judges a change by the change's own policy and says so (`policy-introduced`).

## 2. Run it

Install the package for the interface you use:

<!-- code-group: TypeScript | CLI -->
```sh [npm]
npm install --save-exact @comforge/validation
```

```sh [npm]
npm install --save-dev --save-exact @comforge/cli @comforge/validation
```
<!-- /code-group -->

Check a change against the policy committed on its base branch:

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

`base` is the trusted revision: its policy and baseline apply, never the copies in the change.
Then call it and act on the outcome:

<!-- snippet: examples/typescript/secure-agent-workflow/src/main.ts#run -->
```ts [src/main.ts]
const report = await checkChange(repo.root, "main");
console.log(`outcome: ${report.outcome} (exit ${exitStatus(report)})`);
for (const line of blocking(report)) console.log(`  blocking ${line}`);
```

For the scenario in the [example](../../examples/typescript/secure-agent-workflow/) (an agent's
branch adds `Bash(*)`, deletes a deny rule and drops the CI test step), it prints:

<!-- snippet: examples/typescript/secure-agent-workflow/expected-output.txt -->
```text [expected-output.txt]
outcome: fail (exit 1)
  blocking agent/deny-removed .claude/settings.json
  blocking agent/allow-broad .claude/settings.json
  blocking ci/check-removed .github/workflows/ci.yml
after the fix: pass (exit 0)
policy read from: base
```

The other CLI modes:

```sh
npx comforge security doctor                        # policy valid and committed? scanners found?
npx comforge security check                         # the staged change, against HEAD's policy
npx comforge security validate                      # the whole working tree
npx comforge security explain mcp-servers/endpoint-changed
```

In TypeScript the same modes are `runSecurity({ repo, mode: "check" })` (the staged change) and
`mode: "validate"`; `explain(...)` from `@comforge/validation/security` returns the explanation
the CLI prints.

On the CLI, `--agent` prints the report as one line of JSON (`comforge-security-report/v1`); in
TypeScript it is the `SecurityReport` that `runSecurity` returns. Each finding has:
- a stable `id` (the same across runs and line moves);
- `status`, `severity`, `blocking` and `confidence`;
- the path and line;
- redacted `evidence` (before and after);
- a remediation.

A credential's value never appears. A report names the base, the head (a commit, or a digest of
the staged index), the policy digest and where the policy came from, and the scanner versions.

As a pre-commit hook: `npx comforge security check`. Exit 1 blocks, and so does exit 4.

## 3. Enforce it where the agent cannot skip it

A local hook is advice; an agent can commit with `--no-verify`. Enforce in two places the agent
does not control:

**In the governed lifecycle.** Add `verification.security` to `comforge.config.json` and commit it
to the base branch:

```json
"verification": { "security": { "policy": "comforge.security.json" } }
```

`comforge verify` then runs `security check` on the initiative's commits against the base it
started from, reading the policy from that base. A blocking finding makes the validation `FAIL`;
missing facts make it `UNAVAILABLE`. Either way `publish` and `deliver` refuse. The result is
recorded with the base, the head and the policy digest. `verification` is a trusted section, so a
candidate that removes this is refused at `publish` (`untrusted-config-change`).

**In CI, on the protected branch.** A job on pull requests:

```yaml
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

## 4. Optional scanners

Three adapters, each optional, each off until the policy names it:

```json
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

Comforge never installs a scanner and never downloads anything. It runs the binary it finds on
`PATH` with fixed arguments: no shell, no credentials in the environment, a timeout (`timeoutSeconds`,
default 120) and a bounded output. It gives the scanner a private copy of the evaluated files
only: in a `check`, the changed files, both before and after, so it can say which findings are new.

How results are handled:
- A missing scanner is `unavailable`; one that times out, exits unexpectedly, prints a malformed
  report or resolves inside the repository is `failed`. A `failed` scanner always makes the run
  `incomplete`, because a change can provoke a failure. A missing `required` scanner does too; a
  missing optional one is listed under `coverage` and does not change the outcome.
- `action` rates the scanner's error-level results (gitleaks and osv-scanner results are all
  errors); lower levels are warnings.
- Messages are redacted, and snippets are never read.

Scanners you run yourself (Semgrep, Trivy, CodeQL) can be imported as SARIF 2.1.0:
`--sarif semgrep.sarif,trivy.sarif`. Imported results count against the baseline like any finding;
error-level results block. An imported report is not bound to the evaluated commit: binding it is
the job of whatever produced it.

The scanners are optional on purpose. They are mature, widely used tools; Comforge does not
reimplement them. What they cannot do alone is say what a change removed or relaxed. A scanner
looking at one state cannot see that a check used to exist. That comparison is what the built-in
rules add.

## 5. Adopt it in a repository that already has findings

1. Commit the policy and run `npx comforge security validate`. Existing findings are reported.
2. `npx comforge security baseline --reason "pre-existing; tracked in #123" --json` prints a
   proposed baseline: one entry per current finding, by stable id. Review it, add `expires`
   (`YYYY-MM-DD`) where the debt has a deadline, and commit it as
   `comforge.security-baseline.json`, on its own.
3. From then on, baselined findings are reported as `baselined`. New ones block. An expired entry
   stops applying.

A `check` only blocks on what the change introduced, so step 2 is needed for `validate` and for
`baseline.blockExisting: true`, not to start using `check`. A change that adds a baseline entry for
its own finding is refused (`baseline/addition`). Accepting a finding is a separate, reviewed change.

## When a check fails

1. Run `npx comforge security explain <type>/<code>` for what the finding means and the usual fix.
2. Fix the change: restore the guard, pin the action, move the credential to the environment and
   rotate it.
3. Do not edit the policy or the baseline in the same change. It would not help: the base's
   copies apply. It would also add a finding.

If the change is a deliberate widening (a new MCP server you reviewed, a new permission the work
needs), make the policy change first, in its own change, through the repository's normal review.

## Evidence and limits

Measured on the source that became `@comforge/validation` 0.3.0
([scenarios](../../evidence/security-001/scenarios.json),
[timings](../../evidence/security-001/benchmark.json)):
- 29 labelled, planted changes on a synthetic consumer (21 regressions, 8 benign) were all
  classified as labelled, and no benign change was blocked. That measures these fixtures, not
  security in general.
- On a private application of 6,334 tracked files, `check --base` over 20 commits took a median
  0.77 s with the built-in rules and 3.2 s with gitleaks and zizmor (Apple silicon, Bun 1.4.1).

What it does not do: it is not a sandbox and cannot stop an agent that never runs it. It models
Claude Code settings, MCP JSON configuration, GitHub Actions and `package.json`; other agents'
settings, TOML configuration and other CI systems are covered only by `protected-path` rules.
Instruction signals are heuristics and warn by default. The full threat model:
[what this does not do](../concepts/agent-security.md#what-this-does-not-do).
