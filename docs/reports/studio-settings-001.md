# Studio settings 001: repository identity, readiness, capabilities and policy-bound remote approvals (issue #206)

Comforge Studio 0.1.4 and 0.1.5 asked the engine for a repository by the wrong name, so a
repository's effective policy and doctor failed for every default route; it showed every stored
value as missing when one could not be read; and it called its own stopped dispatcher "started
outside this application" for up to 15 minutes. Dispatched jobs were blocked by prerequisites
nobody could see before approving them, an inconsistent completion result was resent forever, and
a remote signer had no engine-derived way to bind the policy dispatch 0.7 requires. This
initiative reproduced each cause first, fixed it at its layer, and rebuilt the repository
settings around outcomes and readiness. No permission, command, network destination or authority
was added: every change keeps or tightens what was enforced.

Specification: issue #206 (digest `830ca74b…`), its three input artifacts (a conceptual mockup,
the regression and release checklist, the readiness-first storyboard), pulled and verified by
SHA-256, and the owner's revisions R1 (readiness, liveness, completion recovery, configuration
activation), R2 (policy-bound remote approvals, consumer-update failures, reconciliation) and R3
(capability-first settings, root blockers, four access modes), confirmed in scope by the owner.

## Baseline

| What | State on 2026-12-21 | Evidence |
|---|---|---|
| `main` | `f3a75899`, the merge of #205 | `git log` |
| Published Studio | 0.1.0–0.1.5 (pre-releases); 0.1.5 is the latest | `gh release list` |
| Engine pinned by Studio | `@comforge/cli` 0.27.0, `@comforge/dispatch` 0.7.0 | `apps/desktop/package.json` |

## What was found

| Finding | How it was established | Where it was fixed |
|---|---|---|
| Studio sent a GitHub `owner/name` to `dispatch policy` and `dispatch doctor`, which look up the configuration key: `no repository example/widgets in the dispatch configuration` for every short key (onboarding's default). The test double answered whatever it was asked, so no test saw it | reproduced through the pinned CLI on a real state directory (`engine/test/identity.test.ts`) | one identity resolver; the protocol takes `repositoryKey` (no slash); the double refuses as the engine does |
| The approval read the policy the same way and showed the first agent's policy, whichever it was | source | resolved by repository id with the name agreeing; the route's own agent; no approval without a readable policy |
| Every bound value read "No value stored" when the credential store refused one read: the native status call failed whole, and the window caught it as "nothing stored". The keychain service and account names did not change across 0.1.3–0.1.5 (`git log -p`); the owner's actual store state was not observed | source, history, a fault-injected store test | per-account `present`, `absent`, `unreadable`, `unmanaged`; the window says unknown, never missing, when the store cannot be asked |
| "Started outside this application" after Studio's own dispatcher stopped: the heartbeat (`{ at }` only) stays fresh for `staleAfterSeconds` (900 s by default), and a fresh heartbeat without a child was called external | real runtime child in the native tests: after a drain, the heartbeat is still fresh | Studio counts a beat no later than its own child's exit (kept across sessions) as its own; CLI 0.28.0 names the writer, and a stopped or exited one is stale |
| An inconsistent or unsafe completion result (`policy-denied`) was held as permanent `delivery-refused`; every retry resent the same stored result | reproduced in a CLI test with a real Git fixture | `completion-invalid` with the fields to redo; one bounded corrective launch |
| Remote grants: dispatch 0.7 refuses one without the agents' policy digests; nothing derived them for a remote signer; the guide's signing recipe left them out; a prepared record did not bind `policy` or `followUp` | source audit, tests | `dispatch prepare`; prepared records bind both |
| `consumer update` named a failed test only in its message, echoing the command, secret arguments included; restoration was assumed | reproduced in a test | phase, check, exit, bounded masked output, checked rollback |
| A blocked job whose work was delivered by hand cannot be completed by any command: `recover` takes only uncertain jobs, `adopt` makes a new initiative and never touches the job | source audit | not changed: see limitations |

## What changed

- **Identity.** A repository is named to the engine by its configuration key, always; a job is
  matched to its route by GitHub id and name together; missing, ambiguous and renamed routes fail
  closed with the next step. The CLI's usage text now says which flag takes a key and which a name.
- **Readiness (dispatch 0.8.0, CLI 0.28.0).** `dispatch readiness` evaluates each declared check
  (`validation.commands`, `verification.optional`, with optional `requires`) for each agent:
  programs on both PATHs, the enforced allowlist word by word, bound value names; network and
  browser are unknown. The launch preflight refuses, unspent, a declared program missing from the
  agent's PATH. Studio shows one prioritized list of root blockers and approval is disabled while a
  required check cannot run.
- **Capabilities.** `dispatch capabilities` describes outcomes and each agent's support; Studio's
  Capabilities tab shows them as rows, with locks for what is not a choice and a switch that allows
  each declared check's own command exactly.
- **Remote approvals.** `dispatch prepare JOB` returns the exact unsigned grant and what it
  approves, recording nothing; local approval and `prepare` share one builder.
- **Configuration in use.** The heartbeat carries the configuration revision the dispatcher loaded;
  Studio separates saved, in use and restart needed, and says "not reported" with an older engine.
- **Settings.** Six tabs (Overview, Readiness, Environment, Capabilities, Governance, Automation),
  one draft and one reviewed save; dispatcher-wide limits moved to Settings › Dispatcher, in exact
  human units; an environment of four access modes, by filter, with bulk choices that never take a
  privileged-looking name.

## Evidence

| Check | Result |
|---|---|
| Dispatch, CLI, MCP and contract tests (`packages/*/test`, `tests/cli`, `tests/mcp`) | 2076 pass, 0 fail after R2; the R3 additions pass |
| Studio window tests (Vitest) | 252 pass |
| Studio engine bridge tests (real pinned CLI) | pass, including `identity.test.ts` |
| Native tests (`cargo test`), clippy with warnings as errors, rustfmt | 100 pass; clean |
| Browser journeys (Playwright, Chromium and WebKit) | 188 pass; 2 fail, the same "a question is answered from the keyboard" test that fails on the base commit `f3a75899` (pre-existing, not changed here) |
| Accessibility (axe, WCAG 2.1 AA) on every repository tab, the import sheet and Settings › Dispatcher, light and dark | no violation |
| `bun run validate` | pass |

Synthetic fixtures only: no real repository, credential, provider call or packaged build was used.
The captures are the browser preview over synthetic data, not a packaged application.

## Measurements

The same synthetic repository, opened through the 0.1.5 Permissions route, in Chromium at
1180 × 780 (`e2e/settings-measure.spec.ts`, run on the base commit and on this branch):

| | 0.1.5 (one page) | This build (Capabilities, the default) |
|---|---|---|
| Visible words | 504 | 289 (−43%) |
| Scroll height | 2570 px | 1202 px (−53%) |
| Native reads in 10 s idle | 6 | 6 |
| Time to the panel | about the same (932 ms vs 985 ms, each including an 800 ms settle) | |

The Environment and Automation tabs add 90 and 115 words: the same information as before in
total, each screen holding one task. Time to an actionable blocker: before, a missing program or
a denied command surfaced only when a job's launch was refused; now Readiness lists it before any
approval. Not measured: time to import on a real `.env`, and packaged startup.

## Limitations

- **Release order.** The packages are versioned in this pull request. Studio's pins, lockfile and
  `release.json` (0.1.6) follow in the records pull request after the packages are published, as
  for #198: Studio's frozen lockfile cannot name unpublished versions. Until then Studio runs on
  CLI 0.27.0 and says so where readiness, capabilities and the configuration in use need 0.28.0.
- **Not reproduced on the owner's machine.** Why the owner's values read "No value stored" was not
  observed; the fix shows each value's own state, and no stored value is changed or migrated.
- **No packaged upgrade rehearsal** from 0.1.3–0.1.5 to the candidate was run for this change.
- **Not implemented:** reloading the configuration in a running dispatcher (a restart is named
  instead), owner-pending deferred checks, probing network or browser, evaluating a client's own
  allow rules under `inherit` (reported as unknown), and an MCP tool for `prepare` (the CLI and the
  `@comforge/dispatch` API carry it).
- **Reconciliation of work delivered by hand (R2 §3)** is not supported safely: no command binds
  a hand-opened pull request to a verified head and a job. The safe action is to cancel the job.
  The manual `recover` of an uncertain job also trusts the local stage without the remote head
  check the automatic path makes; noted, not changed.
- **A prepared record from dispatch 0.7** whose payload carries a policy is refused after the
  upgrade (it is at most an hour old): prepare it again.
