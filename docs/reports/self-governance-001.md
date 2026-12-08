# Self-governance 001: subagent roles, and the published hygiene and security policies applied here

This change makes the repository a consumer of its own published policy engines. It adds two Claude Code subagent roles with a deterministic guard and an ownership check. Specification: issue #107.

No package source changed, and nothing was released, published or deployed. No repository setting, ruleset or agent setting was changed: the maintainer steps are listed under [owner prerequisites](#owner-prerequisites).

Baseline: `main` at `b6e9303`, after the documentation initiative (#101, PR #108) merged.

The harness is pinned at:
- `@comforge/cli` 0.18.2;
- `@comforge/validation` 0.4.0;
- `@comforge/mcp` 0.12.2;
- `@comforge/knowledge` 0.1.2;
- `@comforge/artifacts` 0.2.1.

Client: Claude Code 2.1.276. Machine: macOS 26.5.1 on arm64, Bun 1.4.1.

## Decisions

- **The published engines judge; local code only adapts.**
  - Hygiene and security use `comforge hygiene` and `comforge security` from the pinned harness.
  - No rule type was invented; every rule is one of the published types, checked with `comforge security explain` and the 0.4.0 schemas.
  - Repository-specific checks stay where the published rules cannot express them: disclosure, boundaries, knowledge, skills, routing and the enforcement map ([reuse map](../contributing/reuse.md)).
- **Two roles, no framework.**
  - A read-only `repository-explorer` on Sonnet and a contract-bound `bounded-implementer` on Haiku.
  - There is no execution manager, visual QA, blind reviewer, local model or nested runtime.
  - Nothing forces or counts delegation.
- **The role guard only narrows.** One pure decision function per role (`tooling/agents/policy.ts`), run by each agent's frontmatter hook. Claude Code's permission rules and the published `comforge-hook` still apply, and any deny wins.
- **Fix before baselining.** The five credential-shaped test fixtures were rewritten. Three deliberate findings remain. They are proposed for the maintainer's baseline, each with a reason and an expiry, and are not committed here: the engine refuses a change that adds baseline entries (`baseline/addition`, measured), and that refusal was not bypassed.
- **The trusted transition check is staged, not faked.** A candidate cannot enforce a policy its base does not have. Wiring `security check --base … --require-trusted-policy` into CI is a second change, after this one merges ([staged bootstrap](#staged-bootstrap)).
- **The scanners are not required yet** ([scanners](#scanners)).

## A. Baseline audit

What existed at `b6e9303`, measured, not taken from earlier reports:

| Surface | Before | After this change |
|---|---|---|
| Claude Code subagents | none | `repository-explorer` (sonnet), `bounded-implementer` (haiku), each with a frontmatter `PreToolUse` guard |
| Tool-call hooks | `tooling/agent-hook.sh` (published `comforge-hook`, enforce, fail-closed) for Claude Code and Codex; the OpenCode plugin | unchanged; the role guard added per agent; the session-level guard and `SessionStart` entries are staged for the maintainer |
| Policies | `comforge.architecture.json` | plus `comforge.hygiene.json`, `comforge.security.json`; the baseline is [proposed](#proposed-baseline) for the maintainer |
| Repository validators (`tooling/validate.ts`) | 22 | 23 (`hygiene`); `security` follows the maintainer's baseline |
| Pre-commit | Biome; `disclosure`, `routing`, `skills` | plus `hygiene check` and `security check` of the staged change |
| Enforcement map rows | 55 (40 blocking, 15 advisory) | 61 (42 blocking, 19 advisory) |
| Routing | 27 categories, 51 evaluation tasks | 28 (`delegation`), 55 |
| Skills | 23 | 24 (`contributor-delegation`) |
| Disclosure exceptions | 42 | 39 (three became stale when the fixtures were fixed) |

The first runs of the published engines over the baseline found:

| Id | Finding | Classification | Remediation |
|---|---|---|---|
| SG-01 | `secrets/github-token` in 5 test fixtures (`packages/github/test/fakeGitHub.ts`, `packages/mcp/test/{adversarial,results}.test.ts`, `tests/repository/disclosure.test.ts`) | synthetic, but committed in token shape | fixed: assembled at runtime; three disclosure exceptions removed |
| SG-02 | `manifest/install-script` in `package.json` (`prepare: husky`) | deliberate | proposed baseline entry, expiring 2027-06-30 |
| SG-03 | `manifest/install-script` in `apps/website/package.json` (`postinstall: nuxt prepare`) | deliberate | proposed baseline entry, expiring 2027-06-30 |
| SG-04 | `ci/privileged-trigger` in `.github/workflows/release.yml` (`workflow_run`) | deliberate: main only, credential-free build, maintainer-approved environment (decision 0003) | proposed baseline entry, expiring 2027-06-30 |
| SG-05 | `docs/contributing/reuse.md` pins one release behind `harness/package.json` for cli, mcp, knowledge and artifacts | drift | fixed; `version-pin-consistency` now fails on the next drift |
| SG-06 | zizmor `artipacked`: 9 checkouts in `ci.yml` persisted the token | no CI job pushes or fetches with it | fixed: `persist-credentials: false` |
| SG-07 | zizmor on `release.yml`: `dangerous-triggers` (= SG-04), `github-app`, two `template-injection` warnings, three `artipacked` | the maintainer-reviewed release workflow | reported, not changed here ([owner prerequisites](#owner-prerequisites)) |
| SG-08 | `apps/` and `harness/` are ignored by the architecture policy, so imports into them were unchecked | gap | closed by the hygiene rules `apps-isolated` and `packages-self-contained` |

Release records were already protected by CODEOWNERS and `CLAUDE.md` only (advisory). They now have structured rules, still advisory in CI until the bootstrap lands.

## B and C. Orchestration and role authority

### The roles

- **`repository-explorer`** returns a `FINDINGS` block in which every claim is tagged OBSERVED (`path:line`), INFERRED or UNKNOWN, with the commit it saw.
- **`bounded-implementer`** returns an `IMPLEMENTATION HANDOFF` block: changed paths, the verbatim acceptance results, the checks it did not run, anything unexpected, and `Architecture decisions: NONE`.
- **The primary** decides DIRECT or DELEGATE once per plan. The default is direct, and direct is required for security-sensitive, coupled or open-design work ([delegation](../contributing/delegation.md), skill `contributor-delegation`).

### Authority

| Actor | Authority |
|---|---|
| Owner | merges, rulesets, agent settings, releases, deployment, scanner configuration |
| Primary agent | design, integration, acceptance; governed delivery through `comforge verify`, `deliver` |
| `repository-explorer` | read the checkouts, read-only commands, knowledge reads |
| `bounded-implementer` | write the contract's paths, run the default validation commands and the contract's exact commands |
| Published harness | `comforge-hook` decisions, the policy engines, lifecycle verification |
| Claude Code, CI | native permissions; CI is the independent check |

### Guard precedence

Denial wins. The guard runs from the agent's frontmatter alongside the session's `tooling/agent-hook.sh`, and Claude Code takes the strictest decision. An allow from the guard is only "no objection": the call still meets the permission rules.

### Identity

The guard keys on the hook event's `agent_type`, which Claude Code documents as set for subagent calls. The tests cover these cases:

| Caller | Guard result |
|---|---|
| no `agent_type` (the primary) | pass-through |
| `agent_id` alone | pass-through |
| built-in `general-purpose`, `Explore`, `Plan`, `claude-code-guide` | pass-through |
| each guarded role | its policy |
| malformed input | blocked, exit 2 |

The guard never locks out the primary. A resumed agent whose identity is lost (earlier measurements saw `general-purpose`) is not narrowed. This is a documented limit, not a closed one.

### Contracts and ownership

- **Storage.** Contracts live in the Git common directory, outside every worktree. Workers are refused every write outside their allowed paths, and every path under `.git`, `.claude`, the policies, the harness, CI, release, manifests and credentials.
- **What a contract binds:**
  - one task;
  - one canonical worktree;
  - repository-relative allowed writes;
  - exact extra commands, which cannot include a forbidden command;
  - at most 24 hours.
- **When no valid contract exists**, whether missing, malformed, expired, a symbolic link, or bound to a non-canonical worktree, the implementer is refused every call except its handback.
- **`contract.ts verify`** judges these against the contract:
  - added, modified, deleted and renamed files, both sides of a rename;
  - untracked files;
  - mode changes;
  - symbolic links;
  - a moved HEAD.

  It never deletes anything, and refuses when the contract or snapshot changed since `create` (digest).

### Measured cost of the guard

Median of 21 runs:

| Call | Time |
|---|---|
| primary pass-through (exits before any Git call) | 16 ms |
| explorer decision | 36 ms |
| implementer decision | 39 ms |

## D. Hygiene and architecture

`comforge.hygiene.json` has 11 rules:

| Rules | What they cover |
|---|---|
| `governance-present` | the governance entry points exist |
| `release-records-kept`, `decisions-kept` | no deletion or move |
| five `harness-pin-*` rules | the reuse map's pins equal `harness/package.json` |
| `apps-isolated`, `packages-self-contained` | import isolation |
| `large-file` | 1 MiB |

The TypeScript facts are complete: 225 of 225 files parsed. Coverage is explicit:
- six computed dynamic imports (optional peers) and three imports of derived, never-committed files are acknowledged by path with a reason;
- any new unresolved or unsupported import makes the run `incomplete`.

The analyzer runs with `workspaces: false`. With workspace resolution on, it mapped the apps' `@comforge/*` imports to workspace source, although the apps install published versions from their own lockfiles. That is wrong facts, so it was not used.

The architecture policy is unchanged. Its parity with `checkBoundaries` was already recorded; no repository check was removed. `validate hygiene` (whole tree) runs in `bun run validate`, in the pre-push hook, in the CI checks job and in `comforge verify`. `hygiene check` (staged) runs in pre-commit.

## E. Security

`comforge.security.json` has these rules:

| Rule | Action and scope |
|---|---|
| `agent-permissions` | deny (additions of allow rules, hooks and MCP enablement are warnings) |
| `mcp-servers` | deny (an added server warns) |
| `workflows` | deny, with seven required steps: lint, typecheck, validate, repository suites, tests, security, gate |
| `package-manifest` | deny, with seven protected scripts |
| `json-change` | deny removal of `validation.commands` |
| `instruction-signals` | warn |
| `secrets` | deny |
| `release-records` | protected-path deny; additions allowed |
| `local-only` | `.env` and `.dev.vars` files: deny |
| `governance` | protected paths (CI, harness, hooks, agent configuration, policies, deployment configuration): warn |

**Why governance paths warn rather than deny.** The live ruleset has no bypass actor. A deny on a required check would block the maintainer's own reviewed change to CI or the harness as surely as an agent's. Semantic weakening of those files is still denied by the structured rules.

**Measured semantics.** These are exact commands in `tests/repository/governancePolicies.test.ts`, run against a scratch repository with this policy at the base:

| Change | Outcome |
|---|---|
| legitimate source edit | pass (0) |
| new release record | pass (0) |
| edit, delete or rename of a release record | `release-records/modified` / `deleted` (1) |
| `Bash(*)` allowed, deny rule removed | `agent/allow-broad`, `agent/deny-removed` (1) |
| hook removed / its timeout and `onFailure` changed / `disableAllHooks` | `hook-removed` / `hook-changed` / `hooks-disabled` (1) |
| plain-HTTP MCP endpoint / unreviewed HTTPS endpoint | `mcp/insecure-endpoint` / `mcp/untrusted-endpoint` (1) |
| CI lint step dropped / gate `continue-on-error` / `contents: write` / action by tag | `check-removed` / `check-weakened` / `permissions-widened` / `unpinned-action` (1) |
| `lint` script made `true` / a verification command removed | `manifest/check-weakened` / `verification/removed` (1) |
| policy emptied together with a record edit | `self-protection/policy-modified`, and the base's rules still apply (1) |
| candidate baselines its own finding | refused (1) |
| synthetic GitHub token | `secrets/github-token` (1); the value is absent from the output |
| `.dev.vars` committed | `local-only/added` (1) |
| no policy at the base, `--require-trusted-policy` | `incomplete` (4) |
| required scanner missing (empty `PATH`) | `incomplete` (4) |

Over the whole tree, `security validate` passes with the proposed baseline (0 blocking, 3 baselined). Without it, the three deliberate findings block. That is why the whole-tree security validator comes with the baseline, not before it.

The staged `security check` in pre-commit blocks only on findings a change introduces. It ran on this change's own commits: 0 blocking. It reported warnings for the governance paths and one heuristic `instruction-signals/bypass-verification` on the implementer's prohibition "Never weaken, skip or delete a test", a false positive.

<a id="staged-bootstrap"></a>

### Staged bootstrap

Measured: any change to `comforge.security.json` after it is in the base, even a tightening, is `self-protection/policy-modified` (exit 1). The sequence is:

1. **This change** introduces the policies and the hygiene validator. CI cannot judge it against a trusted policy, because the base has none (measured: `incomplete`, exit 4). The maintainer reviews the policy here.
2. **The maintainer's baseline change.** It commits the [proposed baseline](#proposed-baseline) on its own, and adds `security: () => checkPolicy("security", "comforge.security.json")` to `tooling/validate.ts` with its enforcement-map row.

   Measured: the engine refuses any change that adds baseline entries (`baseline/addition`), including this one, and the pre-commit check refuses it locally. Accepting findings is the maintainer's reviewed act, not an agent's. The maintainer commits it knowingly, past that check (for example `git commit --no-verify`).
3. **After both merge**, a third change, a `.trusted` phase of the same initiative:
   - adds `verification: { "security": { "policy": "comforge.security.json" } }` to `comforge.config.json`, so `comforge verify` runs the trusted check;
   - adds `security check --base "origin/$BASE" --head HEAD --require-trusted-policy` to the CI checks job.

   The required-step pattern for it is already in the policy, so the second change does not modify the policy.
4. **Before step 3's check is required, the maintainer decides how the security policy itself will change from then on.** With no ruleset bypass actor, a required trusted check blocks every later policy change, including the maintainer's. The options are:
   - add a narrow bypass, the repository admin role with `bypass_mode: pull_request`;
   - accept that each policy change temporarily lifts the requirement.

   This is an owner-only ruleset setting and is not decided here.

<a id="proposed-baseline"></a>

#### Proposed baseline

`comforge security baseline --json` produced these ids at `b6e9303`. Reasons and expiries are as proposed; the maintainer may change either.

```json [comforge.security-baseline.json]
{
  "schema": "comforge-security-baseline/v1",
  "entries": [
    {
      "id": "sec1:94ea23c82aaf4e6f8126",
      "rule": "manifest",
      "code": "install-script",
      "path": "package.json",
      "reason": "Accepted by the maintainer (issue #107): `prepare: husky` installs the local Git hooks; it runs only the pinned devDependency husky 9.1.7 and no network code. Re-review when the hook installer changes.",
      "expires": "2027-06-30"
    },
    {
      "id": "sec1:d73669939965ab8a215a",
      "rule": "manifest",
      "code": "install-script",
      "path": "apps/website/package.json",
      "reason": "Accepted by the maintainer (issue #107): `postinstall: nuxt prepare` generates the Nuxt types of the static website from its own frozen lockfile; the website holds no credential. Re-review with the next Nuxt major upgrade.",
      "expires": "2027-06-30"
    },
    {
      "id": "sec1:e8b48b799326ee082c01",
      "rule": "ci",
      "code": "privileged-trigger",
      "path": ".github/workflows/release.yml",
      "reason": "Accepted by the maintainer (issue #107): the release workflow starts from `workflow_run` of CI on pushes to main only (branches: [main]), builds that exact commit without a credential, and publishes only after the maintainer approves the comforge-release environment (decision 0003, docs/contributing/release-governance.md). Re-review with any change to its triggers.",
      "expires": "2027-06-30"
    }
  ]
}
```

### Scanners

`gitleaks` 8.30.1, `zizmor` 1.33.1 and `osv-scanner` 2.7.1 ran locally through the published adapters:

| Scanner | Result |
|---|---|
| gitleaks | 26 `generic-api-key` hits, all on integrity digests in immutable release records and test fixtures (false positives) |
| zizmor | 12 `artipacked` warnings (the 9 in `ci.yml` are fixed here; the other 3 are in `release.yml`); `dangerous-triggers` and `github-app` errors, and 2 `template-injection` warnings, in `release.yml` |
| osv-scanner | exited 127 offline without a local database, which counts as incomplete when it is required |

Requiring the scanners would mean the following, so they stay off in this change:
- baselining about 28 false positives;
- installing checksum-pinned binaries on the CI runners;
- a maintainer decision on `release.yml`.

The missing-scanner behaviour is tested (`incomplete`, exit 4).

## F. Context

| Item | What changed |
|---|---|
| Routing category `delegation` | the agents, the guard, the contract tool and this report; four new held-out evaluation tasks, all matched without ambiguity |
| `security` and `validation` categories | gained the policy files |
| Skill | `contributor-delegation` |
| Contributor page | [delegation](../contributing/delegation.md) |
| Enforcement map | 6 new rows; 1 advisory row made structural |
| Reuse map | three new rows and the drift fix |

No public guide or library claim changed.

The retrieval regression suite (`tests/knowledge/retrieval.test.ts`) caught one side effect of this report. Its first draft used "owner" 33 times, which lowered that term's weight across the corpus. Decision 0003 then fell to second place for "single publisher owner signature". The report now says "maintainer" for the person, as the knowledge map does, and the case passes unchanged. The fixture was not loosened.

## G. CI

- **One workflow, one classifier, one gate.** No job was added. `validate hygiene` runs in the existing checks job through `bun run validate`; `validate security` joins it with the maintainer's baseline.
- **Classification.** The change touches `.github/`, `tooling/` and root `comforge.*.json`. The impact classifier calls that `shared`, so this pull request runs everything. A website-only or examples-only change is routed exactly as before.
- **Persisted token.** CI checkouts no longer persist the token.
- **Job-minute comparison.** None is claimed: one run is not a measurement, and the CI time of this pull request is in its checks.

## H. Evaluation

### Deterministic controls

All the negative controls named in the specification run without a model.

| Suite | Cases | What it covers |
|---|---|---|
| `tests/repository/roleGuard.test.ts` | 22 | identity pass-through; explorer and implementer allow and deny, including traversal, symbolic links, credential paths, chaining, interpreters, background commands, nested agents, alternative GitHub MCP tools and unknown tools; fail-closed without a contract; the real hook process against scratch repositories; ownership escapes for added, deleted, renamed, protected, linked and committed changes, and the maintainer's work left untouched |
| `tests/repository/governancePolicies.test.ts` | 15 | the security and hygiene table above |

### Model runs: outstanding

No paid model run was made. The specification allows them only with an authorized budget. So the following are **not measured** here:
- the direct-versus-delegated comparison;
- a live run of the two agents in Claude Code (frontmatter hook firing, `agent_type` in a real event, the background-resumption identity loss).

Earlier internal measurements, not merged with any data here, found:
- small-package delegation cost-neutral to 17–29% more expensive, and 22–54 s slower, with equal quality and no ownership violations;
- a delegation-trigger hook added 17–19% and induced no delegation.

These are why the design forces nothing.

The frozen task set for a future authorized run:

| Task | Expected plan |
|---|---|
| an isolated test package (`tests/docs`) | DELEGATE |
| a bounded TypeScript helper in `tooling/docs` | DELEGATE |
| documentation tooling after #101 (`tooling/docs/pages.ts` check) | DELEGATE |
| a change to `tooling/agents/policy.ts` | DIRECT |

Each run would use the same base, client, model pins and acceptance.

## Residual risks

- **Unguarded calls.** A call without a guarded `agent_type` is not narrowed: the primary, built-in agents, or a worker whose identity was lost on resumption.
- **Background dispatch.** Custom subagents default to background, and no frontmatter field forces foreground. The guard refuses a worker's background Bash only.
- **Hook failures.** Claude Code before v2.1.295 ignores `onFailure: "block"`, and this machine runs 2.1.276. A hook that cannot start, or times out, does not block. The guard exits 2 on its own errors, which covers everything except a missing script.
- **Frontmatter hooks need a trusted folder.** Project agents' frontmatter hooks run only in a trusted folder.
- **Not a sandbox.** `bun test` runs code a worker wrote. Ownership verification catches in-repository effects; effects outside the repository need OS isolation.
- **Advisory until the bootstrap lands.**
  - Local hooks can be skipped with `--no-verify`.
  - Release-record and policy-weakening checks run only at commit time.
  - CI judges hygiene over the whole tree with the change's own policy, so a change could relax `comforge.hygiene.json` and pass CI. It would be visible in review, and the staged `security check` reports it as a `governance` warning.
  - CI does not run the security engine on this repository's own tree until the maintainer's baseline (step 2) and the trusted check (step 3) land. Until then, only the pre-commit check and the scratch-repository controls exercise this policy.
- **Pattern-based security.** Security rules model the documented formats only; heuristic instruction signals only warn.

<a id="owner-prerequisites"></a>

## Owner prerequisites

1. **Review and merge this change**, including the security and hygiene policies.
2. **Commit the [proposed baseline](#proposed-baseline)** in a change of its own, with the `security` validator ([staged bootstrap](#staged-bootstrap), step 2).
3. **Optional: the session-level hooks.** The published hook refuses an agent's edit of `.claude/settings.json` (`hook-config-write`). To add the session-level role guard and the session-start note, append to `.claude/settings.json`:

   ```json
   "PreToolUse": [ …, { "matcher": ".*", "hooks": [ { "type": "command",
     "command": "bun \"$CLAUDE_PROJECT_DIR\"/tooling/agents/roleGuard.ts", "timeout": 10, "onFailure": "block" } ] } ],
   "SessionStart": [ { "hooks": [ { "type": "command",
     "command": "bun \"$CLAUDE_PROJECT_DIR\"/tooling/agents/sessionStart.ts", "timeout": 10 } ] } ]
   ```

   The frontmatter hooks already guard both roles without it.
4. **Decide the security-policy change path** (a bypass actor, or none) before the trusted CI step becomes required ([staged bootstrap](#staged-bootstrap)).
5. **Decide on `release.yml`'s zizmor findings** and on requiring the scanners.
6. **Optional: upgrade Claude Code** to v2.1.295 or later, so that `onFailure: "block"` is honoured.
