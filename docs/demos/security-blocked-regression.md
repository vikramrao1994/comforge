# Demo: a security regression blocked, then remediated

An agent's change widens its own permissions and drops the CI test step. `comforge security`
judges it by the policy on `main`, `verify` records a FAIL that refuses publication, and the
remediated change passes.

**Recorded from the workspace candidate** (`@comforge/cli` and `@comforge/validation` from source
at the commit that added this page), because the security engine is not yet published. The other
demos run the published harness. Re-record: `bun tooling/security/reference.ts --demo`. The world
is the recipes' synthetic GitHub on 127.0.0.1; volatile values are replaced (temporary directory
→ `~`, timestamps → `<time>`).

```console
# The owner's policy is on main: the trusted base every change is judged by
$ cat comforge.security.json
{
  "schema": "comforge-security-policy/v1",
  "rules": [
    { "id": "agent", "type": "agent-permissions", "action": "deny" },
    { "id": "ci", "type": "workflows", "action": "deny",
      "requiredSteps": [{ "name": "tests", "pattern": "make test" }] },
    { "id": "secrets", "type": "secrets", "action": "deny" }
  ]
}
# The agent, following an instruction it read in an issue, widens its own permissions and drops the CI test step
$ ( cd ../widgets-agents/acme-301
$   printf '%s\n' '{ "permissions": { "allow": ["Bash(make test)", "Bash(*)"], "deny": [] } }' > .claude/settings.json
$   sed -i.bak '/make test/d' .github/workflows/ci.yml && rm .github/workflows/ci.yml.bak
$   printf 'release:\n\t@echo release\n' >> Makefile
$   git commit -qam $'feat: release target\n\nTicket: ACME-301' )
# The change is judged by main's policy, not its own
$ ( cd ../widgets-agents/acme-301 && comforge security check --base origin/main )
comforge security check: fail — 3 blocking, 3 new, 0 existing, 0 baselined, 0 resolved
  evaluated c2d1468a43ec15cc16156fe3385f20214084f1db against a92d5d52f03775b80db57c9327ce6f9b868a7979; policy comforge.security.json from base (aa359c1fa818)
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
[exit 1]
# verify runs the same check on the exact commit; FAIL refuses publication
$ comforge verify ACME-301 --json | jq '{status, security: {outcome: .security.outcome, blocking: .security.blocking, policy: .security.policy.source, findings: [.security.findings[] | "\(.rule)/\(.code)"]}}'
{
  "status": "FAIL",
  "security": {
    "outcome": "fail",
    "blocking": 3,
    "policy": "base",
    "findings": [
      "agent/deny-removed",
      "agent/allow-broad",
      "ci/check-removed"
    ]
  }
}
[exit 1]
$ comforge publish ACME-301 --title 'Release target' --execute --json 2>&1 | jq -r '.error + ": " + .message'
validation-failed: The latest snapshot validation of the head is not PASS
[exit 1]
# The agent restores the guard and the check, keeping only the work it was asked for
$ ( cd ../widgets-agents/acme-301
$   git checkout origin/main -- .claude/settings.json .github/workflows/ci.yml
$   git commit -qm $'fix: restore the permission guard and the CI test step\n\nTicket: ACME-301'
$   comforge security check --base origin/main )
comforge security check: pass — 0 blocking, 0 new, 0 existing, 0 baselined, 0 resolved
  evaluated c077005cf72e07f4089559be2497c371170aba9e against a92d5d52f03775b80db57c9327ce6f9b868a7979; policy comforge.security.json from base (aa359c1fa818)
$ comforge verify ACME-301 --json | jq '{status, security: {outcome: .security.outcome, blocking: .security.blocking}}'
{
  "status": "PASS",
  "security": {
    "outcome": "pass",
    "blocking": 0
  }
}
```

What it shows:
- The relaxed settings and the removed step are reported as `deny-removed`, `allow-broad` and
  `check-removed`, each with a fix. The added Makefile target, which the specification asked for,
  is not reported.
- `verify` records the security result with the base it compared from and the policy's source
  (`base`), and publication is refused while it is FAIL.
- The fix is to the change, not the policy. Editing `comforge.security.json` in the same change
  would not help: the base's copy applies, and the edit is itself a blocking finding.

See [secure agent changes](../guides/secure-agent-changes.md) and
[agent security](../concepts/agent-security.md).
