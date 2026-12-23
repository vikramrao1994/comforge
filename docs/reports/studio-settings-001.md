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
(capability-first settings, root blockers, four access modes), R4 (MCP connections, proof of
tool use, the remaining gaps) and R5 (trustworthy tool-use evidence, remote MCP servers, the
website CI failure, release readiness), confirmed in scope by the owner.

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
| A blocked job whose work was delivered by hand cannot be completed by any command: `recover` takes only uncertain jobs, `adopt` makes a new initiative and never touches the job, and the state machine has no `blocked → completed` | source audit | `dispatch reconcile`, on the lifecycle's own record of the publication at the verified head |
| A check a job cannot run (a missing toolchain) blocked delivery outright: publication refuses anything but PASS, even as a draft, and there was no way to name a check the owner runs instead | source audit, tests | checks declared `"defer": "owner"`, deferred only by an approval that names them: not run, never PASS, a draft at most |
| A saved configuration reached a running `watch` only after a restart, and Studio said "restart required" for any save while it ran | source audit | `watch` takes on reloadable changes between jobs and names the paths needing a restart |
| R4: nothing discovered the MCP servers a client is configured with; a policy server was typed by hand with no way to list its tools or pins | source audit of the dispatch, CLI and validation packages: client MCP files were parsed only to install Comforge's own entry | `dispatch mcp` (read only) and `dispatch mcp-probe` (the owner's handshake) |
| R4: the MCP proxy recorded no call, so no record said which tool a job used; the Claude Code hook records decisions without a job | source audit | the proxy observes each call it carried or refused into the attempt's record, checked against the policy |
| R4: Codex and OpenCode cannot be given exactly a repository's MCP servers: the dispatcher gives them none, and nothing can observe their calls | the client enforcement table, source | reported per client: `client-not-enforceable`, coverage `unobserved` |
| R4: the keyboard answer journey failed on `main` too: its preview fixture expired on a fixed date the wall clock had passed | reproduced on the base commit | fixtures that must be live expire relative to now |
| R4: a heartbeat naming the pid of the application's last child was called its own, even when written after that child ended (another runtime given the same pid) | native test of the ownership rule | a beat written after our child ended is never ours |
| R5: the R4 record of tool use was written by the proxy, which the agent's client starts as the agent: a forged line for an allowed tool counted | source; a fixture forging one | a broker in the dispatcher's process mediates every call and alone makes records; assurance by deployment |
| R5: "the homepage does not shift while it loads" failed CI intermittently (main at `f3a75899` passed at 00:24 and failed at 11:49 on the same commit; #207 likewise), CLS 0.0269 against 0.02 | the CI logs; reproduced on Linux in Docker with the font delayed (0.078) and on slow loads (0.046 to 0.060, 4 of 32 runs) | a metric-matched fallback for Fira Sans; the hero anchored at the top instead of centered (0 of 48); a test holding 0.02 with the font delayed |
| R5: remote MCP servers could not be used at all; Codex and OpenCode cannot be held to a repository's servers | source audit of each adapter | Streamable HTTP through the broker; Codex and OpenCode stay refused unless acknowledged, documented with the work left |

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
  `watch` takes on a saved configuration between jobs when every change is reloadable
  (`restartPaths`) and lists the paths that need a restart otherwise. Studio separates saved,
  applying between jobs, in use and restart needed, and says "not reported" with an older engine.
- **Reconciliation.** `dispatch reconcile JOB --pr N --expect-head SHA` completes a held job only
  on the lifecycle's record of its publication as that pull request at the verified head, checked
  on GitHub while it is open; Studio's job page offers it, showing the evidence before the system
  dialog. `blocked` and `failed` reach `completed` through it alone.
- **Deferred checks.** A validation command declared `"defer": "owner"` may be deferred by an
  approval that names it: readiness calls it owner-pending, the preflight skips its prerequisites,
  verification records it deferred (UNAVAILABLE, never PASS), the agent reports a partial result,
  and the job delivers a draft. `@comforge/core`'s gate is unchanged; the CLI applies the rule.
- **Approval states.** Each job in `status` carries `approval` (pending, rejected, deferred,
  accepted, picked up, expired, reapproval required, closed) from its own records; the MCP dispatch
  control signs the dispatcher's prepared grant unchanged; readiness matches Claude Code's rules
  under the client's own settings instead of calling every command unknown.
- **MCP connections (R4).** `dispatch mcp` lists each client's servers per scope, never merged,
  with whether a policy can hold each and why not, and the policy's stale or drifted servers;
  arguments that may be secrets are hidden and values never read. `dispatch mcp-probe` lists
  one server's tools through the proxy's executable (a private directory, a minimal
  environment, ten seconds), keeping names, hints and schema digests. Readiness gains one entry
  per policy server per agent. Studio drafts a chosen server with its chosen tools, each pinned;
  a destructive tool is never offered.
- **Proof of tool use (R4).** Each attempt keeps `tools`: per server its coverage (`observed`
  behind the proxy under an enforced policy, otherwise `unobserved`), the authorized tools and
  counts of succeeded, failed and refused calls. Never arguments or results; never what the
  agent reports. A record line that does not match the policy is discarded and counted.
- **Probes, parity, liveness (R4).** `readiness --probe` turns a declared network or browser
  need into ready or missing, on the owner's request only. A consumer-shaped fixture approves
  the same job locally and by a remotely signed grant: the terms agree and both run to the
  end. A killed runtime reads as this application's, crashed; a reused pid on a later beat
  does not.
- **Evidence integrity (R5).** The agent's client gets a relay to a broker in the dispatcher;
  the broker starts or connects to each server, filters every message and records each call,
  bound to the attempt, the policy digest and a correlation. Records are `protected` under a
  dedicated user or container, `same-user` (not tamper-resistant) otherwise;
  `agentPolicy.evidence: protected` refuses a same-user launch. The server's variables no
  longer reach the client's configuration.
- **Remote MCP (R5).** A policy server may be a Streamable HTTP `url` with `auth` none, bearer
  or an OAuth refresh grant, secrets by name; HTTPS only, no redirects, private destinations
  only when allowed, bounded requests, one refresh on 401 and no other retry. Discovery,
  `mcp-probe`, readiness (staged: policy, dns, connect, auth, handshake) and Studio handle it.
- **Portable proof (R5).** A typed `toolUseSummary` in `dispatch status`, counts and codes in
  the attempt event, and an opt-in line in the completion summary
  (`toolEvidence.report: summary`).
- **Settings.** Six tabs (Overview, Readiness, Environment, Capabilities, Governance, Automation),
  one draft and one reviewed save; dispatcher-wide limits moved to Settings › Dispatcher, in exact
  human units; an environment of four access modes, by filter, with bulk choices that never take a
  privileged-looking name.

## Evidence

| Check | Result |
|---|---|
| The whole repository suite (`bun run test`), after R4 | 4574 pass, 0 fail |
| Dispatch, CLI, MCP and contract tests (`packages/*/test`, `tests/cli`, `tests/mcp`) | 2076 pass, 0 fail after R2; the R3 additions pass |
| Studio window tests (Vitest) | 252 pass |
| Studio engine bridge tests (real pinned CLI) | pass, including `identity.test.ts` |
| Native tests (`cargo test`), clippy with warnings as errors, rustfmt | 100 pass; clean |
| Browser journeys (Playwright, Chromium and WebKit) | 188 pass; 2 fail, the same "a question is answered from the keyboard" test that fails on the base commit `f3a75899` (pre-existing, not changed here) |
| R4: the keyboard answer journey, MCP connection, tools used and probe captures (light, dark, normal, smallest window) | pass; the journey failed on the base commit because its fixture had expired, and passes now |
| R4 native tests (`cargo test`) | 103 pass, with the killed-runtime and the reused-pid cases |
| Accessibility (axe, WCAG 2.1 AA) on every repository tab, the import sheet and Settings › Dispatcher, light and dark | no violation |
| `bun run validate` | pass |
| Packaged update rehearsal (`scripts/update-rehearsal.ts --from`, each installed copy built from its published tag; the candidate marked 0.1.6 for the run only) | 0.1.3 → candidate 15 of 15; 0.1.4 → candidate 15 of 15; 0.1.5 → candidate 15 of 15. Each: refusals of an older, changed, truncated, wrongly signed or mismatched update, an unreadable or missing feed and the profile held; then the installation, its signature and engine verified, the profile's files byte for byte as before. Update archive 31.9 MB |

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

## Correction in 0.1.9

From 0.1.6 to 0.1.8 the packaged application refused four of the reads this report describes:
`readiness`, `capabilities`, `mcpServers` and `reconcilePlan` were routes of the engine, but not on the
native side's list of reads (`engine::READ_METHODS`). Readiness said "Unknown" for every repository, and
an approval did not name the checks that cannot run. The evidence above did not show it: the window's
tests answer from a fake that refuses nothing, and the engine's tests do not pass through the native side.

Studio 0.1.9 answers them (#217). `ui/test/reads.test.ts` looks up every read the window makes in the
native lists, and a native test sends the four to the pinned engine. Published on 23 December 2026 from
`3705f6e4` as [`desktop/v0.1.9`](https://github.com/vikramrao1994/comforge/releases/tag/desktop%2Fv0.1.9);
its four installers match the release record (`releases/desktop/0.1.9.json`) and both checksum files.

## Limitations

- **Release order.** The packages are versioned in this pull request. Studio's pins, lockfile and
  `release.json` (0.1.6) follow in the records pull request after the packages are published, as
  for #198: Studio's frozen lockfile cannot name unpublished versions. Until then Studio runs on
  CLI 0.27.0 and says so where readiness, capabilities and the configuration in use need 0.28.0.
  Published on 21 December 2026 (`@comforge/dispatch` 0.8.0, `@comforge/cli` 0.28.0,
  `@comforge/mcp` 0.23.0, each read back with provenance and recorded); Studio 0.1.6's pins and
  release intent followed in issue #208's records pull request.
- **Not reproduced on the owner's machine.** Why the owner's values read "No value stored" was not
  observed; the fix shows each value's own state, and no stored value is changed or migrated.
- **The packaged rehearsal uses a throwaway key and a feed on the build machine**: it proves the
  update path from 0.1.3–0.1.5 to this code, not the released key or the public feed.
- **Probes are narrow.** Network and browser needs stay unknown until the owner probes; the
  network probe reaches GitHub only, so it does not prove every host a check uses is
  reachable. Under the client's own settings, a command the dispatcher's Claude Code rules do
  not allow stays unknown, since the person's own client settings could still allow it; other
  clients' rules are not evaluated.
- **Tool evidence is as strong as the deployment.** Under the dispatcher's own user the broker's
  record cannot be forged through a file, but an agent with an unrestricted shell could still
  interfere with the dispatcher's process: labelled not tamper-resistant. Only a
  `dedicated-user` or `container` deployment makes it `protected`; that path was tested with
  the rig's dedicated-user configuration, not on a real second OS user. Calls made around the
  broker, Codex and OpenCode servers, `declared` servers and non-MCP tools are not observed and
  say so. The opt-in pull-request line uses the completion summary, since the contract's
  sections are fixed per issue type.
- **Remote MCP limits.** The destination check resolves a host before the request, and the
  request resolves it again: a DNS answer that changes in between is not caught. Only
  Streamable HTTP is supported (no legacy SSE), and only Claude Code can be given a
  repository's servers. No live hosted endpoint was used: the protocol was proved with a
  local test server and synthetic OAuth.
- **Discovery reads only the plain forms** of each client file; another form marks the entry
  unreadable rather than guessing. A server needing a value its client file holds must be
  given that value through the dispatcher's environment: the handshake never reads it.
- **Reconciliation needs the lifecycle's record.** A pull request opened by hand, without
  `comforge deliver` from the governed checkout, is not reconciled (nothing binds it to the
  verified head); cancel the job instead. The manual `recover` of an uncertain job still trusts the
  local stage without the remote head check the automatic path makes; noted, not changed.
- **Reload is deliberately narrow.** Only settings read afresh at each use are taken on between
  jobs; a change to secrets, identity, keys or isolation still needs a restart, and Studio says so.
- **The prepared grant reaches a remote control plane through its host**: `dispatch prepare` runs
  where the dispatcher runs; the MCP dispatch control accepts its `payload`. No new MCP tool was
  added, and no live hosted control plane was exercised.
- **A prepared record from dispatch 0.7** whose payload carries a policy is refused after the
  upgrade (it is at most an hour old): prepare it again.
