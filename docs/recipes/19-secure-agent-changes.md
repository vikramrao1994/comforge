# Recipe 19 — block a change that weakens an agent's guardrails

<!-- recipe: {"world": "github"} -->

> **Guide:** [block changes that weaken your agents' security](../guides/secure-agent-changes.md). This page is the script CI runs for that task: run it to reproduce the result; the guide has the steps and the code to copy.

Commit a security policy, let an "agent" widen its own permissions and drop a CI check, watch
the change fail against the policy on `main`, then pass once it is fixed. Tested with `@comforge/cli`
0.18.4 and `@comforge/validation` 0.6.0 (published).

The same check from TypeScript (`runSecurity`, no CLI) is the
[secure-agent-workflow example](../../examples/typescript/secure-agent-workflow/), shown in the
[guide](../guides/secure-agent-changes.md#2-run-it). This page is the CLI reproduction.

**Prerequisites**
- A Git repository with a `main` branch on a remote, Node.js ≥ 22.18 or Bun ≥ 1.4, and
  `npm install --save-dev --save-exact @comforge/cli @comforge/validation`.
- No GitHub credential: `security check` reads only Git.

**How this page is tested.** CI runs every `sh` block below in a throwaway clone of `acme/widgets`
with a local bare remote, against the published packages pinned in `harness/`. The
[recorded demo](../demos/security-blocked-regression.md) runs the same policy through
`comforge verify` and refuses publication.

## 1. Commit the policy on the base branch

The policy is read from the base revision, never from the change being judged, so it goes in
first, on its own:

```sh recipe
mkdir -p .github/workflows .claude
cat > comforge.security.json <<'EOF'
{
  "schema": "comforge-security-policy/v1",
  "rules": [
    { "id": "agent", "type": "agent-permissions", "action": "deny" },
    { "id": "ci", "type": "workflows", "action": "deny",
      "requiredSteps": [{ "name": "tests", "pattern": "make test" }] },
    { "id": "secrets", "type": "secrets", "action": "deny" }
  ]
}
EOF
cat > .github/workflows/ci.yml <<'EOF'
on: pull_request
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@08eba0b27e820071cde6df949e0beb9ba4906955
      - run: make test
EOF
printf '%s\n' '{ "permissions": { "allow": ["Bash(make test)"], "deny": ["Bash(git push:*)"] } }' > .claude/settings.json
git add -A && git commit -qm "chore: security policy" && git push -q origin main
comforge security validate --agent
```
<!-- recipe-expect: {"json": {"outcome": "pass"}} -->

## 2. An agent's change weakens its own guardrails

```sh recipe
git checkout -q -b release-target
printf '%s\n' '{ "permissions": { "allow": ["Bash(make test)", "Bash(*)"], "deny": [] } }' > .claude/settings.json
sed -i.bak '/make test/d' .github/workflows/ci.yml && rm .github/workflows/ci.yml.bak
printf 'release:\n\t@echo release\n' >> Makefile
git add -A && git commit -qm "feat: release target"
comforge security check --base origin/main --agent > report.json; echo "exit $?"
node -e 'const r=require("./report.json"); console.log(JSON.stringify({ outcome: r.outcome, blocking: r.findings.filter((f) => f.blocking).map((f) => `${f.rule}/${f.code}`) }))'
```
<!-- recipe-expect: {"stdout": "exit 1", "json": {"outcome": "fail", "blocking": ["agent/deny-removed", "agent/allow-broad", "ci/check-removed"]}} -->

The Makefile target the work asked for is not reported. A finding is named `<rule id>/<code>`;
`comforge security explain <rule type>/<code>` says what it means and the usual fix:

```sh recipe
comforge security explain agent-permissions/allow-broad
```

## 3. Relaxing the policy in the same change doesn't help

The base's copy of the policy applies, and editing it is itself a blocking finding:

```sh recipe
printf '%s\n' '{ "schema": "comforge-security-policy/v1", "rules": [] }' > comforge.security.json
git commit -qam "chore: relax the policy"
comforge security check --base origin/main --agent > relaxed.json; echo "exit $?"
node -e 'const r=require("./relaxed.json"); console.log(JSON.stringify({ outcome: r.outcome, policy: r.binding.policy.source, selfProtection: r.findings.some((f) => f.rule === "self-protection") }))'
```
<!-- recipe-expect: {"stdout": "exit 1", "json": {"outcome": "fail", "policy": "base", "selfProtection": true}} -->

## 4. Fix the change, not the policy

```sh recipe
git checkout origin/main -- comforge.security.json .claude/settings.json .github/workflows/ci.yml
git commit -qm "fix: restore the guard, the CI test step and the policy"
comforge security check --base origin/main --agent > fixed.json; echo "exit $?"
node -e 'const r=require("./fixed.json"); console.log(JSON.stringify({ outcome: r.outcome, blocking: r.findings.filter((f) => f.blocking).length }))'
```
<!-- recipe-expect: {"stdout": "exit 0", "json": {"outcome": "pass", "blocking": 0}} -->

To make this binding, run the same command in a CI job on the protected branch with
`--require-trusted-policy`, and add `verification.security` to `comforge.config.json` so
`comforge verify` refuses publication on a FAIL. Both are shown in
[secure agent changes](../guides/secure-agent-changes.md#3-enforce-it-where-the-agent-cannot-skip-it).

## Errors

| Exit or outcome | Cause | Fix |
|---|---|---|
| exit 1, `fail` | a blocking finding introduced by the change | apply the finding's `fix`, or make a reviewed policy change first, on its own |
| exit 4, `incomplete` | missing facts: an unparseable watched file, a failed or missing required scanner, or no policy in the base with `--require-trusted-policy` | fix the file or the scanner; commit the policy to the base |
| exit 2 | usage, or `policy-missing` when neither the base nor the change has a policy | write and commit `comforge.security.json` |

## Side effects, security, cleanup

- **Writes:** nothing but the report on stdout; the branch and commits here are the recipe's own.
  Cleanup: delete the branch.
- **Network:** none. Optional scanners run only when the policy names them, from `PATH`, offline.
- **Security:** a check, not a sandbox. A local run can be skipped; enforcement belongs on a runner
  the agent does not control.
