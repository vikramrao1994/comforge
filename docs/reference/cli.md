# CLI reference — `comforge`

Status: published (`@comforge/cli` 0.31.0). The generated
[command inventory](inventory/cli-commands.md) is the authoritative list of commands and of the
flags the parser accepts; this page explains them. `comforge capabilities --json` prints the
same at runtime, and `comforge <command> --help` prints one command's usage.

## Global flags

| Flag | Effect |
|---|---|
| `--json` | deterministic, indented JSON on stdout; errors as JSON on stderr |
| `--compact` | with `--json`: the same content on one line |
| `--agent` | what an agent should pass: exactly `--json --compact`, and the error on stderr on one line too. Same content, same exit statuses |
| `--summary` | with `--json`: a bounded first look (scalars stay; an array becomes its count and first item) |
| `--cwd DIR` | run as if started in `DIR` (the primary clone) |
| `--help` | usage of the command (or of all commands) |
| `--version` | the package version |

Every command that writes to GitHub is a dry run without `--execute`; `init` writes only with
`--write`. IDs are a ticket (`ACME-101`) or a phase of one (`ACME-101.b`, its own branch and
checkout under the same specification). Run lifecycle commands from the primary clone; the
work happens in the initiative's checkout.

## Setup and discovery

| Command and flags | Does | Writes |
|---|---|---|
| `init [--governed] [--base-branch NAME] [--language LIST] [--policies recommended\|LIST] [--tdd off\|observe\|enforce] [--offline] [--write] [--force]` | detects conventions; previews `comforge.config.json`. The base branch comes from the remote (`git ls-remote --symref`), then the last-fetched `origin/HEAD`, then the checkout's branch; `repository.branchStatus` says `confirmed`, `inferred`, `ambiguous` or `unknown`, and `--base-branch` decides it (cli 0.20.0+). Languages, layout (`single`, `multi-language`, `nested`) and CI come from files; no script it finds is run. Go gets a non-mutating `gofmt -l` check, `go vet ./...` and `go test ./...`; package scripts are proposed only if they exist; a workspace or monorepo is reported, not guessed; an empty repository takes `--language`. `--policies` proposes editable architecture, hygiene and security policies, written only where none exists. `tdd` reports the configured `workflow.tdd` and what `--tdd` would write; only `--tdd MODE` writes it (cli 0.20.0+): a Bun or Vitest runner with `{changed}`, the whole command for Go or pytest, nothing for other runners. `off` configures the runner and leaves each task to opt in with `start --tdd`; an existing `workflow.tdd` is kept as it is. `--governed` adds the `specification`, `completion` and (when `context/routing.json` exists) `context` sections and lists the owner's decisions it does not make (`security.authorization`, governance capabilities, credentials); it never grants a capability or pushes. `--write` writes the file if it is absent; on a rerun it adds only missing settings and keeps every value you set (`changes` lists `add`, `keep` and `suggest`), and `--force` replaces the file | the file and the proposed policies, with `--write` |
| `doctor [--offline]` | environment, configuration, credential and ledger checks; `lifecycle` says whether `start`, `publish` and `deliver` can run here (`ready`, `blockers` with the owner's next action, `notes` on governance capabilities), apart from generic health (`ok`). `onboarding` (cli 0.20.0+) gives the setup `state` (`uninitialized`, `local-plan`, `awaiting-trusted-baseline`, `awaiting-owner-authorization`, `ready-read-only`, `ready-governed`), the base branch and its evidence, the trusted baseline's digest, authorization guidance (never a credential value) and every [adoption capability](../getting-started/onboarding.md#what-doctor-reports) with `status`, `reasonCode`, `prerequisites`, `remediation` and `evidence`. `--offline` does not ask the remote | nothing |
| `onboarding inspect [--offline]` | (cli 0.32.0+) what is here, what is in force and which profile fits, each with its evidence and reason code. Reads files and Git only: no network, nothing of the repository runs | nothing |
| `onboarding plan --profile assurance\|connected\|factory\|minimal\|custom [--capabilities A,B] [--agents A,B] [--language LIST] [--base-branch NAME] [--ask-remote] [--offline]` | (cli 0.32.0+) one plan over `init` and `agent install`: every file as `add`, `keep`, `suggest` or `conflict`, the open questions (`unresolved`), the opt-ins it left off, and a `planDigest` over all of it. Beside it and outside the digest, `guide` says what this session can do: the `status`, the places it can write (asked, never tried), the one `next` command, and `continuation`, a receipt for another session. `--agents none` names no agent. `--capabilities` belongs to `custom`. `--ask-remote` asks the remote for its default branch; without it there is no network. No program but Git starts, and Git takes none from the folder's settings; so a Rust architecture policy, which is read through `cargo`, is a command of its own | nothing |
| `onboarding plan --from RECEIPT\|-` | (cli 0.32.0+) makes the plan anew from the choices of a receipt (`guide.continuation`, or the whole plan output) and says in `guide.receipt` whether it is still the same one. A receipt approves nothing | nothing |
| `onboarding apply --plan FILE\|-` or `--expect-digest HEX` with the plan's choices `[--execute]` | (cli 0.32.0+) computes the plan again and writes its `add` files, all or none. Refused as `stale` when the checkout, `HEAD`, an input, the CLI version or the plan file is not what was reviewed (`detail.reason`), and as `io` with `NOT_WRITABLE` when a place cannot be written, as in a coding agent's sandbox. Every refusal has a `status` and one `next` step. Two branches that both claim to be the trusted base refuse it with `BASE_AMBIGUOUS`. `-` reads the plan from a pipe. The same plan twice writes nothing the second time | repository files, only with `--execute` |
| `orient --task TEXT` | (cli 0.32.0+) what an agent needs before it starts, in at most about 2,000 estimated tokens: the kind of task, pointers to decisions, files and checks with their freshness, what may be written, the ticket's state, the skills to open, what is `missing`, a `handoff` block and the next step. A pointer is not proof: read the current source | nothing (the derived knowledge index may refresh) |
| `capabilities` | commands, exit and error codes, what the CLI never does | nothing |
| `context [--task TEXT]` · `context check` | the one routing category a task matches (files, guidance, validation), and its `intent`: the task class, where to start, when that entry point is the wrong tool, and what to verify. Without a manifest a task still gets its intent. `check` validates the manifest, including its optional `intents` section | nothing |
| `context --initiative ID [--expand LIST] [--known DIGEST]` | one initiative's resume brief in one read: stage, checkout head, whether validation, publication and completion are of that head, every blocker, the commit trailer and completion literals, the next step, and (cli 0.18.0+) `progress`: the branch's newest commit subjects as their authors reported them, with requirement status `unknown` (a commit or a passing validation never proves a requirement). `--expand` adds `validation`, `delivery` or `provisioning` in full, or (cli 0.18.0+) `specification`: the published specification's text, read from GitHub and given only while its digest matches the one the initiative started from (`stale` blocker otherwise); without GitHub access (a sandbox with no network) the copy `start` verified, checked against its digest and labelled as not re-checked. `--known` returns only `{unchanged, digest}` while the brief's digest is the same. It reports only: `verify` and `deliver` check again | nothing (a GitHub read with `--expand specification`) |
| `agent install --client claude-code\|codex\|opencode [--mcp] [--toolset NAME] [--offline] [--write] [--force]` | the agent integration for a client: task-shaped skills (history, handover, task routing, delivery; from cli 0.32.0 also onboarding and assurance) and, from cli 0.32.0, their manifest `comforge-skills.json` in the client's skill directory (`.claude/skills/`; Codex and OpenCode: `.agents/skills/`, which OpenCode also reads from `.claude/skills/`, so identical skills already there are reused), and with `--mcp` a `comforge` server entry (read-only profile, compact discovery, the given `--toolset`, `--offline`) in `.mcp.json`, in a marked block of `.codex/config.toml` (cli 0.18.0+; the rest of the file is never rewritten), or under `mcp.servers` of `opencode.json(c)` (cli 0.18.0+; a file with comments is never rewritten: the plan gives the entry to add). A dry run until `--write`; a file that differs is replaced only with `--force`; another server entry is never touched | repository files, only with `--write` |
| `agent install --client claude-code\|codex\|opencode --hooks [--mode off\|observe\|enforce] [--tdd-mode off\|observe\|enforce] [--fail-closed] [--scope project\|local] [--github-servers A,B] [--other-servers C,D] [--write] [--force]` | (cli 0.17.0+; Codex and OpenCode cli 0.18.0+) also the tool-call hook that runs the project's own pinned `@comforge/cli`: a Claude Code `PreToolUse` entry in `.claude/settings.json` (`--scope local`: `settings.local.json`), a Codex `PreToolUse` entry in `.codex/hooks.json`, or the generated OpenCode plugin `.opencode/plugins/comforge/index.ts`. `--mode` defaults to `observe` (decisions logged, nothing denied); `enforce` denies direct pushes, GitHub writes, package publication and edits of the agent configuration that holds the hook before they run; `--tdd-mode` (cli 0.20.0+) runs the [TDD rules](#test-driven-cycles) under their own mode: omitted, they follow `--mode` and the entry is unchanged; `--mode observe --tdd-mode enforce` keeps the general rules observing while denying the out-of-phase writes of an initiative whose pinned TDD mode is `enforce`. It never lowers a general denial and never raises a task pinned to `observe`. `--fail-closed` (enforce only: `--mode` or `--tdd-mode`) also blocks calls the hook could not check and sets `onFailure: "block"` (the OpenCode plugin blocks when the adapter cannot load). `--github-servers` names MCP servers to judge as GitHub whatever their name; `--other-servers` names servers never judged as GitHub (cli 0.18.0+). Refused on a malformed file; another hook, plugin or key is never touched; changing Comforge's own entry needs `--force`. Codex runs a project hook only after the user reviews it in Codex; Comforge never records that review | repository files, only with `--write` |
| `agent skills <status\|update\|uninstall> --client claude-code\|codex\|opencode [--keep A,B] [--merge A,B] [--replace A,B] [--write]` | (cli 0.32.0+) the installed skills against this version's, judged by digest: `current`, `stale` (an earlier release's text, unedited), `newer`, `customized`, `linked` or `missing`. `update` replaces only unedited ones; a customized one is kept until you name it: `--merge` writes the new text beside it, `--replace` over it. `uninstall` removes only unedited skills | repository files, only with `--write` |
| `agent hooks <status\|check\|uninstall> [--client claude-code\|codex\|opencode] [--scope project\|local] [--write] [--force]` | (cli 0.17.0+; `--client` cli 0.18.0+) `status`: the installed entries, their mode, the evaluator, the local decision counts, and for Codex whether any review of the hook is recorded (read only); `check`: runs the installed evaluator on fixed probe events and exits 1 when an answer does not match its mode; `uninstall`: removes only Comforge's entry or plugin (a plan until `--write`; a changed plugin needs `--force`) | the client's file, only `uninstall --write` |
| `agent hooks evaluate [--client claude-code\|codex\|opencode] --mode MODE [--tdd-mode MODE] [--fail-closed] [--github-servers A,B] [--other-servers C,D] [--event FILE]` | (cli 0.17.0+; Codex and OpenCode cli 0.18.0+) the decision the hook would give for one event in that client's format (`--event FILE`, or stdin). A diagnostic: the installed hook runs `comforge-hook` or the OpenCode adapter, not this | none |
| `knowledge get --known DIGEST` | `knowledge get` returns a `digest` of its answer without the freshness; with `--known`, an identical answer returns only `{unchanged, digest, freshness}` with the current freshness. The document is read in full first; a different document, options or digest returns the full answer | nothing |
| `schema <config\|capabilities>` | a versioned JSON Schema | nothing |

## Lifecycle

| Command and flags | Does | Writes |
|---|---|---|
| `start <ID> [--issue N] [--expect-digest HEX] [--no-provision] [--reopen] [--tdd MODE]` | verifies the specification on issue `N` (and its digest, with `--expect-digest`); clones an isolated checkout from the fetched base and runs `checkout.provision` unless `--no-provision`. `--reopen` starts the next attempt of a cleaned-up initiative. `--tdd observe\|enforce` raises this task's [TDD mode](#test-driven-cycles) (never below `workflow.tdd.mode`) and pins the policy | local checkout, state |
| `adopt <TICKET> --issue N --pr P --expect-head SHA [--expect-digest HEX] [--no-provision] [--execute]` | brings an existing same-repository pull request under the lifecycle in place: a new initiative on the pull request's own branch, bound to its exact head (`--expect-head`), the trusted base and the verified specification on issue `N`. The commits up to that head stay labelled ungoverned (trailers are required only after it); delivery updates that pull request; `revise` and `cleanup` find it by number; `cleanup` never deletes its branch. Refuses forks, closed or retargeted pull requests, a moved head, an edited specification and an existing initiative; repeating the same adoption replays. A dry run until `--execute` | local checkout and state, with `--execute`; no GitHub write |
| `revise <PR> [--reviewed-head SHA] [--no-provision]` | resumes the initiative of an open pull request: re-creates a missing checkout, fast-forwards, reports divergence. `--reviewed-head` refuses if the pull request moved past the head a review was about | state |
| `status [ID]` | local state of one or every initiative | nothing |
| `verify <ID> [--commit SHA] [--with NAME[,NAME]] [--defer NAME[,NAME]] [--keep] [--reason TEXT [--grant FILE]]` | runs the trusted validation commands on the clean, committed head (or `--commit`); every commit of the initiative must carry its ticket trailer, and (cli 0.26.1+) commits already on the base branch, as fetched from the remote at verification time, are not the initiative's and are not counted (`trailerRange` in the record; [lifecycle-base-001](../reports/lifecycle-base-001.md)); `--with` adds named `verification.optional` commands; `--defer` (cli 0.28.0+) leaves out named validation commands the trusted configuration declares `"defer": "owner"` (any other name is refused): they are not run, the result is `UNAVAILABLE` with `deferred` and an `owner-pending` reason (never `PASS`), and the head publishes only as a draft; `--keep` keeps the snapshot directory. When the only blocking security findings are `policy-change` findings, `--reason` records why the change is safe and the owner accepts them for this exact head ([policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves); cli 0.20.0+) | state |
| `publish <ID> --title TEXT [--draft] [--closes N] [--grant FILE] [--execute]` | runs `publication.checks`, pushes the validated head, creates or updates its pull request; `--draft` opens it as a draft, `--closes N` adds a closing reference | push, pull request |
| `complete --result FILE [--grant FILE] [--execute]` | publishes a completion record as one issue comment, linked from the pull request | comment, PR body |
| `complete --template TYPE --outcome OUTCOME` | a completion result skeleton for the issue type and outcome, under the trusted contract and runner | nothing |
| `complete --status ISSUE` | every completion record on the issue and the current one per ticket: verified, by the repository's owner, a member or a collaborator, naming the pull request's current head. Fails closed: when the scan was cut short, or a ticket's newest trusted candidate names a head that could not be read, that ticket has no current record, `selection` is `incomplete`, `unresolved` says why, and it exits 4. Only trusted, verified records cause a head lookup, one per pull request | nothing |
| `deliver <ID> --title TEXT --result FILE [--no-pr] [--draft] [--closes N] [--grant FILE] [--execute]` | `publish`, then `complete`, then reads both back; `--no-pr` for a result that needs no pull request; every attempt is recorded | as both |
| `recover <ID> [--abandon] [--grant FILE] [--execute]` | settles this initiative's unresolved writes from GitHub; `--abandon` gives up a write a complete search did not find | write ledger |
| `cleanup <PR\|ID> [--allow-missing-completion] [--grant FILE] [--execute]` | after the merge reached the base: removes the checkout, runs `cleanup` steps, resumably; refuses while a write is unresolved or a completion is missing (unless `--allow-missing-completion`). A pull request brought up to date with its base ("Update branch") before the merge is accepted only when every commit after the published head is a clean merge of the base, named in `accepted` | checkout, state, branch if configured | checkout, state, branch if configured |
| `migrate [--rollback] [--wait SECONDS] [--execute]` | imports an earlier lifecycle's state (`state.legacy`); waits up to `--wait` seconds (default 30) for its writers to stop; `--rollback` undoes an import nothing changed since | local state |

`--grant FILE` is an owner-signed grant, required in `owner-grant` mode for every write (see
[authorization](../security/authorization-and-trust.md) and
[recipe 5](../recipes/05-owner-grants.md)).

## Test-driven cycles

For an initiative started with a TDD policy (`workflow.tdd`, or `start --tdd`). `red`, `green` and
`refactor` run the pinned `workflow.tdd.runner` in the checkout and record a
`comforge-tdd-evidence/v1` entry, accepted or not. A refusal is `policy-denied` (exit 1), with a
stable `detail.reason`: `tdd-implementation-before-red`, `tdd-protected-test-write`,
`tdd-invalid-red-evidence`, `tdd-invalid-green-evidence`, `tdd-policy-write`,
`tdd-phase-transition-denied`, `tdd-verification-incomplete`, `tdd-state-unavailable`,
`tdd-exception-unauthorized` or `tdd-reduced-guarantees`. In `observe` the transition happens anyway
and the result lists `violations`. Model and rules: [test-driven development
policy](../concepts/test-driven-development.md).

| Command and flags | Does | Writes |
|---|---|---|
| `tdd status <ID>` | the policy, the cycles with their evidence, the current cycle and the next permitted action | nothing |
| `tdd begin <ID> --criterion ID [--expect TEST[,TEST]] [--expect-test TEST]... [--allow-missing] [--accept-dirty --reason TEXT --grant FILE]` | opens a cycle in `test-authoring` with the production baseline. `--expect` names the tests as a comma-separated list, `--expect-test` (repeatable; cli 0.21.0+) one full identity each, never split (an identity or a suffix; required in `enforce`; see [Test identities](#test-identities)); `--allow-missing` accepts code that does not exist yet as RED; `--accept-dirty` records production changes no cycle covers as excused baseline, with an owner grant in `enforce` | state |
| `tdd red <ID>` | RED: the selected tests executed and failed by assertion (or missing code), nothing skipped or unrelated, production unchanged since `begin`; freezes the protected files | state |
| `tdd green <ID>` | GREEN: the same tests, and every earlier cycle's, pass; nothing fails, is skipped or fails to load; protected files unchanged | state |
| `tdd refactor <ID> [--no-op]` | reruns GREEN, or records a no-op when nothing changed since GREEN; completes the cycle | state |
| `tdd reset <ID> --reason TEXT [--grant FILE] [--expect TEST[,TEST]] [--expect-test TEST]... [--allow-missing\|--no-allow-missing]` | closes the open cycle as `reset` (evidence kept) and reopens the criterion with the same production baseline; a verified cycle needs an owner grant. For a cycle with no accepted evidence, `--expect`, `--expect-test` and `--allow-missing`/`--no-allow-missing` correct what the reopened cycle expects (omitted keeps the old value; `--expect ""` and `--no-allow-missing` are explicit changes; the result's `corrected` records both values). Correcting a verified cycle is refused (cli 0.20.0+) | state |
| `tdd reset <ID> --abandon --reason TEXT` | (cli 0.20.0+) closes an open cycle that has no accepted evidence as `abandoned`, without reopening it and without authority: it verifies no criterion, covers no production change, keeps its history, the production baseline and every earlier cycle's protected tests; production changed during it stays uncovered (`obligations`). A cycle with accepted evidence is refused (use `reset` with a grant, or `exception`) | state |
| `tdd exception <ID> --reason TEXT [--grant FILE]` | excuses the open cycle, or the initiative when none is open, recording the production files it excuses; needs an owner grant in `enforce` | state |
| `tdd recommend <TICKET> [--issue N [--expect-digest HEX]] [--task-type TYPE] [--deterministic yes\|no\|unknown] [--meaningful-red yes\|no\|unknown] [--mixed-scope yes\|no\|unknown]` | (cli 0.21.0+) advisory: which TDD mode suits the task, from the trusted `workflow.tddRecommendation` rules, the trusted policy and runner, an already started initiative's pinned mode, and the declared classification (untrusted; validated, never echoed as prose). `--issue` binds the advice to the verified published specification (`--expect-digest` refuses another digest). Output `comforge-tdd-recommendation/v1`: `recommendedMode`, `advisedMode`, `floor` (`mode`, `source`; reported even when disabled), `rule`, `reasons`, `rationale`, `missing`, `constraints`, `inputs` split into `declared` and `verified`, `authority: "advisory"`, `policyActivated: false` and `next`. Disabled (the default): `recommendedMode: null`. See [Recommendations](#recommendations) | nothing |

Each action refuses (`usage`, exit 2) an option it does not read, instead of ignoring it (next
release): `--expect` on `red`, `--reason` on `begin` without `--accept-dirty`, `--grant` with
`--abandon`.

`workflow.tdd.runner.run` may contain the argument `{changed}` (cli 0.20.0+): a whole argument,
never part of one, replaced by the test files that differ from the initiative's recorded base
(modified, added, untracked; sorted; each passed as `./path`, so a runner never reads it as a flag or a name filter), restricted to
`runner.selectPaths` (default `testPaths`, never `supportPaths`) and at most `runner.maxSelected`
(default 200). An empty or oversized selection is refused before the runner runs; each evidence entry
records the `selection`. `runner.trustedFiles` names wrapper scripts and runner configuration that
must equal the base at every run and at `verify` (`tdd-policy-write`), and that the hook treats as
policy.

`--grant FILE` here is an owner-signed `command` grant scoping `tdd-exception` with the action and
the digest of the exact request. Without it the command refuses with `authorization-required` and
prints the request, its digest and a `grantTemplate` to sign. Operator mode cannot authorize these:
nothing in it establishes authority independent of the agent running the command.

`verify` adds `tdd` to its result for such an initiative. In `enforce`, any finding (an open cycle,
a protected file changed, production changed after the last cycle) makes it `FAIL`.

### Test identities

(cli 0.21.0+.) `--expect A,B` is unchanged: a comma-separated list, empty
items dropped, `--expect ""` an explicit empty list. A test title that contains a comma needs
`--expect-test`: one full identity per flag, kept verbatim, repeatable. Both may be given; the
comma list comes first, and a repeated identity is kept once. In the `--expect-test=VALUE` form
the value may start with `--`. Each identity is 1-300 characters. The stored expectations, and
how RED and GREEN match them (exactly, or as a ` > `, `::` or `/`-aligned suffix), are unchanged.

```sh
# one title with a comma
comforge tdd begin T-1 --criterion AC-1 --expect-test 'navigation > keeps icons aligned, including archives'
# several titles
comforge tdd begin T-1 --criterion AC-1 --expect-test 'parses a, b' --expect-test 'rejects c, d'
# quotes and other punctuation: single-quote the title; write a single quote as '\''
comforge tdd reset T-1 --reason "name the test whole" --expect-test 'says "hi", it'\''s ok; 100%'
```

MCP and the services take `expect` as an array: each item is one identity, never split. When RED
is refused and adjacent expectations, joined again with a comma, form the title of a test that ran,
the refusal's `detail.hints` names that title and the `--expect-test` correction. A hint is
advice: it never changes what matches.

### Recommendations

(cli 0.21.0+.) `tdd recommend` reads the trusted base (as every policy read
does), local state and, with `--issue`, the published specification. It writes nothing, runs no
test runner, makes no model call, and starts or pins nothing: the owner still chooses with
`start --tdd`. Decision order:

1. absent or `enabled: false`: no advice (`recommendation-disabled`);
2. the first `workflow.tddRecommendation.rules` entry whose every condition holds, else `fallback`.
   An unlisted task type never matches a rule that names task types;
3. Comforge's constraints, which only lower the advice: `enforce` needs a structured runner (`bun`,
   `vitest`, `go`, `pytest`) and `deterministic`, `meaningfulRed` and `mixedScope` declared `yes`,
   `yes` and `no`, else `observe`; any mode needs a configured, usable runner, else `off`;
4. the floor, which only raises it: `workflow.tdd.mode`, then a started initiative's pinned mode.

Reason codes: `recommendation-disabled`, `rule-matched`, `no-rule-matched`, `task-type-missing`,
`task-type-unknown`, `classification-incomplete`, `classification-contradictory`,
`not-deterministic`, `red-not-meaningful`, `mixed-scope`, `runner-missing`, `runner-unstructured`,
`policy-unusable`, `floor-trusted-mode`, `floor-pinned-initiative`. The runner's `availability` is
always `unverified`: only `tdd red` proves that a test fails.

## Owner grants

| Command and flags | Does |
|---|---|
| `grant template <ID> [--hours N] [--command cleanup]` | an unsigned grant for the initiative's current head, valid `N` hours (default 24, 1–168); `--command cleanup` scopes it to cleanup of the merged pull request |
| `grant sign <ID\|-> --grant FILE --key FILE` | signs a template with an Ed25519 private key; `-` signs a governance grant (specification or review publication), which has no initiative |

Sign on the owner's machine. Grants write nothing.

## Governance and reads

| Command and flags | Does | Writes |
|---|---|---|
| `spec publish <TICKET> --title T --body-file FILE [--issue N] [--key K] [--grant FILE] [--execute]` | publishes a specification issue with a digest marker; `--issue N` replaces one; `--key K` sets the idempotency key (default: ticket and digest); idempotent and read back | one issue |
| `spec adopt <TICKET> --issue N [--expect-content-digest D] [--grant FILE] [--execute]` | makes an existing hand-written issue the ticket's specification in place: its title and text, unchanged, are digested and wrapped in the specification layout. The dry run prints the content digest; `--execute` needs it (`--expect-content-digest`) and refuses if the issue changed. A provenance comment (original content digest, actor, authorization) is written before the body. Needs `issues:update`, not `issues:create`; replays when already adopted; never replaces a specification or authorizes execution | one comment and the issue body |
| `review publish --review-file FILE [--grant FILE] [--execute]` | publishes an advisory review comment bound to the reviewed head (never a native review, never of one's own pull request) | one comment |
| `review list <PR>` | a pull request's advisory reviews with integrity, provenance and staleness | nothing |
| `review get <PR> latest` | the newest review a caller may act on as evidence: `verified`, by a trusted author, of the current head; `not-found` (exit 1) otherwise, with how many were passed over and why; `incomplete` (exit 4) when a newer review by a trusted author could not be read. Never an approval | nothing |
| `review get <PR> <COMMENT>` | that review, whatever its state, with `actionable` | nothing |
| `comments <ISSUE\|PR>` | every comment, as bounded untrusted text | nothing |
| `prs [--state open\|closed\|all]` | the repository's pull requests | nothing |
| `artifact <COMMIT> <PATH>` | a file at an exact commit, only under `artifacts.readable` | nothing |

## Reports and evidence

Local files in the initiative's checkout. None of these publishes anything, and a report that
verifies is not an approval. Paths default to `<evidence.reportDir>/<TICKET>-report.md` and
`<evidence.reportDir>/evidence/<TICKET>/` (with `phase-<phase>/` for a phase).

| Command and flags | Does | Writes |
|---|---|---|
| `report observe <ID> [--dir PATH]` | records what the lifecycle and git know about the candidate at `HEAD`: base, commit, tree, changed files, and each validation command's exit status. A gate with no record is `NOT_RUN`. Refuses a dirty checkout | `observations.json` |
| `report generate <ID> --type TYPE [--title T] [--report PATH] [--dir PATH]` | writes a Markdown skeleton from the observations: machine-filled regions, and a placeholder for each narrative section `TYPE` requires. On an existing generated report it replaces only the regions; `--title T` is required for a new one. A hand-written report without regions is refused and left untouched | the report |
| `report manifest <ID> [--type TYPE] [--report PATH] [--dir PATH]` | hashes the report and every file in the evidence directory, bound to the observed candidate | `manifest.json` |
| `report verify <ID> [--type TYPE] [--report PATH] [--dir PATH]` | at `HEAD`: committed bytes equal the manifest, regions equal the observations, every required section is written, the candidate was validated, and only the report and evidence changed after it. Exit 1 with the problems otherwise | nothing |
| `report verify --manifest PATH [--commit SHA]` | verifies any manifest, including the first `schemaVersion: 1` shape, against the blobs of one commit (default: the last commit that changed the manifest), and says whether the report is still `current` or `superseded` at `HEAD` | nothing |

`TYPE` is a completion issue type (`implementation`, `architecture_audit`, …); it selects the
narrative sections. The loop: commit → `verify` → `report observe` → `report generate` → write
the narrative → `report manifest` → commit → `verify` → `report verify` → `deliver`.

## Knowledge

Lexical retrieval only: the CLI has no embedder option, and hybrid retrieval runs in your own program or MCP host ([recipe 12](../recipes/12-knowledge-retrieval.md)). Needs the optional `@comforge/knowledge` package; without it these commands exit 2 and name the
install line, and every other command is unaffected. The corpus policy is `comforge.knowledge.json`
(`{ "schema": "comforge-knowledge-config/v1", "policy": { … } }`) or, without that file, the
package default. Results are untrusted evidence. See
[engineering knowledge](../concepts/engineering-knowledge.md).

| Command and flags | Does | Writes |
|---|---|---|
| `knowledge index [--rebuild]` | brings the index up to date with the working tree; `--rebuild` reparses every document | the index file |
| `knowledge status` | freshness, counts and the last indexing run | the index file, if stale |
| `knowledge search [QUERY] [--query Q] [--ticket T] [--doc-type A,B] [--domain A,B] [--path-prefix P] [--archive] [--limit N] [--sections-per-document N] [--allow-stale]` | ranked documents with their best sections. `--query Q` is the same as the positional query; `--ticket T` restricts to one ticket's documents; `--doc-type` and `--domain` take comma-separated values; `--path-prefix P` restricts by path; `--archive` includes archived documents; `--limit N` (default 8, at most 20) and `--sections-per-document N` (at most 3) bound the answer; `--allow-stale` answers from an older index when refreshing fails, labelled `stale` | the index file, if stale |
| `knowledge get (--path P \| --ticket T) [--outline] [--full] [--section H] [--max-bytes N]` | one document: `--outline` (default) lists headings, `--section H` returns that section, `--full` the whole document within `--max-bytes N`. Exit 1 when nothing matches | the index file, if stale |
| `knowledge bundle --revision SHA --out FILE` | the index of one commit as a single file plus its descriptor, for a host without a checkout; built from git blobs, never the working tree | the bundle and `FILE.json` |

## Repository policy

Offline, deterministic, read-only checks of a repository against declarative policies
(`comforge.hygiene.json`, `comforge.architecture.json`). Needs the optional
`@comforge/validation` package. Without it these commands exit 2 and name the install line;
installed but failing to load (a missing dependency, an initialization error) or lacking an
export this CLI needs, they exit 3 (`io`, reason `validation-load-failed` or
`validation-incompatible`) with the cause. Every other command is unaffected. The TypeScript analyzer needs `ts-morph`, the Rust analyzer
`web-tree-sitter`, `tree-sitter-rust` and `cargo` on `PATH`, the Go analyzer (published in 0.5.0)
`web-tree-sitter` and `tree-sitter-go`, and no Go toolchain; a configured analyzer that is missing
makes the result `incomplete` (exit 4), never a pass. Since validation 0.6.0, so does an analyzer `coverage.require` names that the policy does not configure, in
`check` too; Go `symbol-usage` rules and Rust paths written outside `use` arrive in the same
release, and its graphs carrying them (every Rust graph) are refused by 0.5.0 readers (exit 1,
`validation-failed`). See [repository policy](../concepts/repository-policy.md).

| Command and flags | Does | Writes |
|---|---|---|
| `hygiene check` | the staged change against the hygiene policy; `skipped` (exit 0) when no staged path is relevant | nothing |
| `hygiene validate` | the whole working tree; also reports exceptions that matched nothing | nothing |
| `hygiene plan` | a read-only inventory: `KEEP`, `SAFE_DELETE_CANDIDATE` or `REVIEW_REQUIRED` per file, with the reason. Never deletes or moves anything; exit 0 unless incomplete | nothing |
| `architecture check` | the staged change: graph rules (domain dependencies, cycles, manifest) on the whole graph, per-file rules on staged files | nothing |
| `architecture validate` | the whole repository | nothing |
| `architecture plan` | findings plus the domain dependency matrix, coupling counts and declared cross-language relationships; exit 0 unless incomplete | nothing |
| `architecture graph` | the normalized dependency graph (`comforge-dependency-graph/v1`) the policy's analyzers produce, with each file's `sha256` and `provenance`, so it can be supplied back with `--graph` and verified | nothing |
| `hygiene check --policy PATH`, `architecture validate --policy PATH` (every action) | read the policy from `PATH` instead of `comforge.hygiene.json` or `comforge.architecture.json` | — |
| `hygiene validate --graph FILE`, `architecture validate --graph FILE` (not `hygiene plan`) | evaluate a supplied `comforge-dependency-graph/v1` instead of running analyzers. An invalid graph exits 1 (`validation-failed`). A valid one is checked against the working tree (listed files, digests, edges, analyzer status) and stays diagnostic, so at best `incomplete` (exit 4), unless the policy's `graphImport.trustedProducers` names its producer | — |

Exit statuses: `0` pass or skipped, `1` at least one error finding, `4` incomplete facts, `2` a
missing or invalid policy. Warnings never fail. `--json` prints the report
(`comforge-validation-report/v1`): sorted findings with the rule id, severity, path, line,
message and remediation, plus coverage per analyzer. It has no timing or host detail, so two runs
over the same tree and policy are byte-identical.

## Model checking (experimental)

`comforge verification` asks an optional program whether models of Comforge's rules, and this repository's dependency graph, can
break a rule. It is off until `verification.engine.enabled` is true, needs `@comforge/verification` and an engine that you built
and pinned ([setup](../../packages/verification/README.md#set-it-up)), and it is advisory: no other command reads its result.

| Command | What it does | Writes |
|---|---|---|
| `verification doctor` | whether an engine is configured, unchanged, of the right version and answering; exit 4 if not | nothing |
| `verification check --scope graph` | this commit's dependency graph, by an oracle independent of `architecture`. The tree must be clean | nothing |
| `verification check --scope policy`, `--scope dispatcher`, `--scope all` | the bounded models, or everything | nothing |
| `verification compare` | both engines on this repository's graph and on small random ones; a disagreement comes with the smallest graph that has it | nothing |
| `verification compare --seed 7 --cases 500` | another series of random graphs, and how many (default 232 and 100, at most 5,000) | nothing |
| `verification list` | what can be asked: Comforge's models, those of `comforge.models.json`, and which registered engine would answer. Starts nothing | nothing |
| `verification check --scope consumer` | all models of `comforge.models.json`, each with every guard left out once | nothing |
| `verification check --model ID,ID` | exactly these models of it; one that is not there fails the command | nothing |
| `verification build [ENGINE] --archive FILE --out FILE` | builds the engine of those models with the pinned compiler, and prints what the owner may register | the engine at `--out`, outside the repository |

Exit statuses: `0` only if everything asked was proved, or both engines agreed; `1` a counterexample or a disagreement; `4`
anything else, a disabled or missing engine included. What each answer means, and what the models leave out:
[verification models](verification-models.md) and, for models of your own, [their reference](consumer-models.md). `--scope all` does
not include those.

## Repository health audits

cli 0.29.0+ ([guide](../guides/audit-repository.md)). An audit reads one pinned commit and writes only its own state under
the user's state directory. Every action also takes two options:

- `audit … --config FILE`: the dispatch configuration that gives the repository its key and its allowed agent.
- `audit … --repository KEY`: refused unless that configuration gives this checkout exactly that key.

| Command | What it does | Writes |
|---|---|---|
| `audit plan [--scopes A,B] [--ref REF] [--mode quick\|deep] [--model NAME] [--effort LEVEL]` | Pins the commit and lists each check as `available`, `blocked` or `not-applicable`. Scopes: `documentation`, `architecture`, `validation`, `security`, `agent-readiness`, `maintainability`, `performance` (default: all). `--model` and `--effort` are for `deep` | the audit's own state |
| `audit run --plan-id ID [--execute]` | Runs the plan. `deep` needs `--execute`, because it starts an agent on your model account. Exit 0 when every applicable check finished (findings included), 4 otherwise | the audit's own state |
| `audit status --run-id ID` / `audit list [--limit N]` | A run with each check's state, and `current` (whether the ref still names that commit) | nothing |
| `audit report --run-id ID` | The `comforge-audit-report/v1` record: checks, findings, evidence, limitations | nothing |
| `audit compare --from ID --to ID` | `introduced`, `persistent`, `resolved` and `unknown` fingerprints, with the reason for each check that cannot be compared | nothing |
| `audit cancel --run-id ID` | Stops a run at its next check, or ends its agent | the audit's own state |
| `audit events --run-id ID [--since N] [--format journal\|cloudevents]` | The run's journal after sequence `N` | nothing |
| `audit draft --run-id ID --findings FINGERPRINT[,…]` | A specification text from up to 20 findings; an `unverified` one is refused | nothing |
| `audit handoff --run-id ID [--client claude-code\|codex\|generic]` | A read-only prompt for your own terminal agent (needs `@comforge/dispatch` 0.9.0) | nothing |

The agent hooks deny an agent `audit run --execute`. Check states: `pass`, `findings`, `incomplete`,
`not-applicable`, `not-checked`, `failed`, `cancelled`. Assurance: `deterministic`, `agent-reported`,
`confirmed`, `unverified`.

## Artifact exchange

Exchanges files on issues and pull requests: native GitHub storage first (attachments for images
and videos through the GitHub CLI, issue artifacts for Markdown and HTML), a draft-release asset for
any other file, each with a verified `comforge-artifact/v1` manifest in one idempotent comment.
Needs the optional `@comforge/artifacts` package. Writes need `artifacts:write` in the trusted
`security.capabilities` and operator-mode authorization; reads need only read access. See
[artifact exchange](../concepts/artifact-exchange.md). Status: published in `@comforge/cli` 0.31.0 with `@comforge/artifacts` 0.2.1.

| Command and flags | Does | Writes |
|---|---|---|
| `artifacts attach --issue N FILE\|DIR...` / `artifacts attach --pr N ...` | plans where each file goes (dry run); `--execute` stores the files and posts the comment. A rerun replays or reconciles, never duplicates | storage and one comment, with `--execute` |
| `artifacts attach --purpose input\|output\|evidence\|review\|reference` | the manifest's purpose; default `evidence` | — |
| `artifacts attach --commit REF` | binds every manifest to the commit (resolved to a full SHA) | — |
| `artifacts attach --note TEXT` | text a person reads above the table; it cannot carry a Comforge marker | — |
| `artifacts attach --expires ISO-8601` | retention: after it, `get` and `pull` refuse the artifact and `prune` revokes it | — |
| `artifacts attach --supersedes ID` | names the artifact this revises; `pull` then skips the earlier one | — |
| `artifacts attach --no-native` | stores every file as a release asset (deletable), never as an attachment or issue artifact | — |
| `artifacts attach --deletable` | stores every file where revoking deletes the bytes (never a native attachment); implied by `--expires` | — |
| `artifacts attach --audience writers\|readers` | release assets: `writers` (default) is the draft release, readable with push access only; `readers` is a published prerelease, readable by anyone with repository read access (created once, with its tag) | — |
| `artifacts attach --grant FILE` | owner-grant mode (cli 0.27.0+): the owner-signed `command` grant scoping `publish-artifacts` to this destination and the batch digest the dry run printed (with its `grantTemplate`). Revoke and prune have no grant scope and stay operator-only | — |
| `artifacts list --issue N` / `--pr N` | manifests (trusted, superseded, expired, revoked) and unmanaged attachments a person uploaded; nothing is downloaded | nothing |
| `artifacts pull --issue N [ID...] --dir DIR` | writes verified files as `<id>-<name>`, never overwriting, creating `DIR` if needed; without ids, every current trusted artifact, and `withheld` names each one left out with its reason (untrusted, revoked, expired, superseded) | files in `DIR` |
| `artifacts pull --include-unmanaged` | also downloads attachments without a manifest (their SHA-256 is reported, not verified) | files in `DIR` |
| `artifacts get --issue N ID --output FILE` | one artifact, verified; `--output` writes it | the file, with `--output` |
| `artifacts verify --issue N ID` | downloads and checks size and SHA-256 against the manifest; refused (exit 1) on a mismatch | nothing |
| `artifacts revoke --issue N ID --execute` | withdraws the reference and deletes the stored bytes where GitHub allows it (assets, issue artifacts); a native attachment's bytes are retained. Reports `reference` and `bytes` separately. Only the publisher revokes | deletion and a comment, with `--execute` |
| `artifacts prune --issue N --execute` | revokes every trusted artifact whose retention has run out | as `revoke` |
| `artifacts inspect FILE` | local: classification, SHA-256 and, for an archive, a preliminary metadata inspection (never inflated; `extractionSafe: false`, `coverage`, `limitations`) with traversal, link, special-entry, header and size findings | nothing |

## Local dispatch

Runs work the owner authorized without a person starting each step: it finds published
specification issues and pull requests whose latest trusted advisory review asks for a revision,
queues them in a local job ledger, and, for an authorized job, runs `start` or `revise`, launches a
locally signed-in coding agent (Claude Code, Codex or OpenCode) in the governed checkout, then
runs `verify` at the new head and `deliver`. Needs the optional `@comforge/dispatch` package and a
local configuration file (default `~/.config/comforge/dispatch.json`, mode 0600) that sets
`enabled: true`; without one, every action refuses. A published specification, a label, a comment
or an advisory review never authorizes a job: only `dispatch authorize` on this machine or an
owner-signed authorization does. `deliver` keeps its own authorization (operator mode, or an
owner grant the dispatcher does not hold). The dispatcher never merges, approves, deploys or
publishes. See [local dispatch](../guides/local-dispatch.md). Status: in this repository, not yet
published.

| Command and flags | Does | Writes |
|---|---|---|
| `dispatch doctor [--offline] [--repository KEY]` | the configuration, the pause switch, each allowed agent (executable, version, sign-in method, never an account), the isolation deployment and whether `watch` may run, the recovery budget, and each repository's identity on GitHub; `--offline` skips GitHub. Per repository (dispatch 0.4.0+): the trusted signing keys by id and source (`keys:KEY`: a warning with none, a failure when a key id is ambiguous; the configuration is read once, so a key change needs a restart) and the primary checkout's `.env` files by name, never their contents (`checkout:KEY`). `--repository KEY` checks one repository. Exits 1 when a check fails | nothing |
| `dispatch policy [--repository KEY] [--client ID]` | (dispatch 0.4.0+) each repository's effective agent policy for each allowed client, as a launch applies it: `mode` (`inherit` or `enforce`), where it comes from, the commands and MCP servers given and how each is enforced (`enforced`, `acknowledged-unenforced`, `inherited`, `unenforceable`), variables, PATH, declared `requires`, its digest, and whether that client may launch (`launchable`). `doctor` reports the same per repository and client (`policy:KEY:ID`, `requires:KEY:ID`) | nothing |
| `dispatch readiness [--repository KEY] [--client ID]` | (dispatch 0.8.0+, CLI 0.28.0+) whether each check the repository's trusted configuration declares (`validation.commands`, `verification.optional`, each with optional `requires`: `programs`, `values`, `network`, `browser`) can be attempted by each allowed agent, before any authorization: `ready`, `missing` (a program not on the agent's or verification's PATH, a value not bound to verification), `forbidden` (an enforced policy does not allow the command, word by word) or `unknown` (the client's own settings, a network or browser need: nothing is probed) or `owner-pending` (a check declared `"defer": "owner"` that cannot run here: an approval may defer it), each finding with one remedy; under the client's own settings, Claude Code's rules the dispatcher passes (`agents.clients.claude-code.allowedTools`, or its defaults) are matched as the client matches them, and a check they do not allow is `command-not-in-client-rules` (unknown: only the person's client settings could allow it); `summary` counts ready, blocking (required only) and unknown checks. `declared: "unavailable"` when the declarations cannot be read. Names only | nothing |
| `dispatch readiness ... --probe` | (dispatch 0.8.0+, CLI 0.28.0+) the owner's own probes, only when asked: one TCP connection to `api.github.com:443` (no request is sent) and a look for a browser runtime where verification runs (Playwright's cache, Chrome or Chromium; nothing is launched). A declared `network` or `browser` need then reads `ready`, or `missing` with `network-unreachable` or `browser-missing`, instead of `unknown`; `probed` says what was found. A reachable network here does not prove that every host a check uses is | nothing |
| `dispatch mcp --repository KEY` | (dispatch 0.8.0+, CLI 0.28.0+) the MCP servers the agent clients on this account are configured with, seen from one repository: Claude Code (its user settings file with the user scope and this checkout's local scope, and the checkout's project file), Codex (its user configuration) and OpenCode (its user configuration and the checkout's own), each client and scope listed apart. Per server: transport, command (and where a bare name resolves), each argument only when it is plainly not a secret (otherwise `null`), variable names (never values), a URL's host only, and `compatibility`: whether a repository policy can hold it (a Claude Code stdio server whose command resolves) or why not (`client-not-enforceable`, `not-stdio`, `command-not-found`, `hidden-arguments`, `unreadable-entry`). `policy` gives each policy server's state: `command-missing` (stale) and `differsFrom` (a client entry of the same name started differently). Reads files only: nothing is imported, trusted or started | nothing |
| `dispatch mcp-probe --repository KEY --server ALIAS [--client claude-code\|codex\|opencode --scope user\|local\|project] [--timeout SECONDS]` | (dispatch 0.8.0+, CLI 0.28.0+) the owner's handshake with one MCP server: the policy's server `ALIAS`, or with `--client` and `--scope` together the discovered entry of that name. Started through the dispatcher's MCP proxy in a fresh private directory with a minimal environment (a discovered server gets none of the values its client file holds), asked `initialize` and `tools/list` only, and stopped within `--timeout` (1 to 30, default 10). `probe` keeps the server's name and version and per tool its name, `readOnlyHint`, `destructiveHint` and `pin` (the input-schema digest a policy pin takes); descriptions and schemas are not kept. `failure`: `timeout`, `exited` or `protocol`. No tool is called | nothing |
| `dispatch capabilities [--repository KEY]` | (dispatch 0.8.0+, CLI 0.28.0+) a repository's capabilities as outcomes (`edit-code`, `run-checks`, `environment-values`, `mcp-tools`, `research`, `test-first`, `governance`, `correct-ci`, `review-revisions`, `merge`): what is `requested`, whether it is `locked`, and each allowed agent's `support` (`enforced`, `client-settings`, `acknowledged-unenforced`, `unsupported`, `not-applicable`) | nothing |
| `dispatch prepare JOB [--client ID[,ID]] [--delivery MODE] [--hours N] [--launches N] [--follow-up ci,reviews ...]` | (dispatch 0.8.0+, CLI 0.28.0+) the exact unsigned grant for one job, derived from this dispatcher's configuration: `payload` (binding, `jobId`, each agent's policy digest, the secret scope by names, a fresh nonce and expiry), `payloadDigest` (SHA-256 of the signed bytes), `review` (each agent's effective policy, the follow-up budget, the declared checks' readiness) and `configRevision`. A remote owner signs `payload` unchanged; `authorize --grant` or a control comment checks it again on arrival | nothing |
| `dispatch reconcile JOB --pr N --expect-head SHA [--execute] [--confirm]` | (dispatch 0.8.0+, CLI 0.28.0+) completes a held job (`blocked`, `failed`, `uncertain`) whose verified work a person delivered outside the dispatcher, never on a pull request merely existing: the job has a verified head, and `--expect-head` names it or (dispatch 0.10.0+) the newer one that the lifecycle published, the lifecycle's own record shows the initiative published as pull request `N` at that head, and a pull request still open on the governed branch is that one at that head on GitHub, and the checkout, if it is still there, holds nothing newer (dispatch 0.10.0+). When it cannot be compared, because its Git configuration or hooks changed since the agent ran, `--confirm` is your word that you looked (CLI 0.30.0+). A plan without `--execute`; with it, the job is `completed` (`reconciled-by-owner`, `delivery.result: complete`). Anything else refuses (`conflict`), and the safe action is `cancel` | the job ledger (with `--execute`) |
| `dispatch options [--client ID]` | (dispatch 0.9.0+, CLI 0.29.0+) what may be chosen for a launch, per allowed client: the configured default model, the `policy` (`pinned`, `list` or `any`), the efforts and token limits the client documents. `access` is always `unknown`: only a run shows whether the account may use a model | nothing |
| `dispatch estimate JOB [--client ID] [--model NAME] [--effort LEVEL] [--max-output-tokens N] [--max-thinking-tokens N]` | (dispatch 0.9.0+, CLI 0.29.0+) the starting context as a labelled approximation, the expected total (`p50`, `p90`) from at least five comparable launches in 90 days or the reason there is none, and what this job's launches used as their clients reported it (`complete`, `lower-bound` or `unavailable`). Tokens are not a price or a quota | nothing |
| `dispatch authorize ... --model NAME --effort LEVEL --max-output-tokens N --max-thinking-tokens N` (also `prepare`) | (dispatch 0.9.0+, CLI 0.29.0+) the launch profile the grant binds (`profile`), for exactly one agent. A model the configuration pins is not overridden; an option the client does not document is refused. The token limits bound one response, not the run. Checked again at the launch (`profile-changed`) | the job ledger (authorize) |
| `dispatch handoff JOB [--client claude-code\|codex\|generic]` | (dispatch 0.9.0+, CLI 0.29.0+) a held job as typed facts (`comforge-manual-handoff/v1`) and a prompt for your own terminal agent. `takeover.problems` says why it cannot be taken over. Until it is taken over the prompt starts with `DIAGNOSTIC ONLY` | nothing |
| `dispatch takeover JOB [--expect-head SHA] [--execute]` | (dispatch 0.9.0+, CLI 0.29.0+) you continue a `blocked` or `failed` job by hand. Refused while its process may run, its lease is held or a delivery is unresolved. Nothing launches for the job until it is returned (`manual-takeover`). A plan without `--execute`, which needs `--expect-head` | the job ledger (with `--execute`) |
| `dispatch return JOB [--expect-head SHA] [--execute]` | (dispatch 0.9.0+, CLI 0.29.0+) returns it. The checkout must be clean and still descend from the job's base. New commits are verified on the next `retry`, without a launch; nothing your agent claimed counts as a pass | the job ledger (with `--execute`) |
| `dispatch scan [--record]` | discovers eligible work and says what would be queued; `--record` queues it (`awaiting_authorization`). With `bootstrap: "preview"` the first recording scan of a repository queues nothing, except (dispatch 0.4.0+, with `authorization.issueComments`) a specification whose thread already holds an owner-signed authorization accepted for exactly it: that one is queued and its authorization applied in the same scan (`reason: "owner-approved"`). With `authorization.issueComments` (dispatch 0.3.0+), a recording scan also reads the issues of open jobs for owner-signed authorizations and commands and reports each under `controls` ([remote control](../guides/local-dispatch.md#control-it-from-your-own-control-plane)) | the job ledger, with `--record` |
| `dispatch authorize JOB --expect-digest HEX` / `--expect-head SHA` | the owner's local approval of exactly this job: the specification digest (initial) or reviewed head (revision) the owner read. `--repository OWNER/NAME --issue N` or `--pr N` names the work instead of a job | the job ledger |
| `dispatch authorize ... --grant FILE` | accepts an owner-signed authorization (`comforge-dispatch-authorization/v1`) instead, verified against the keys pinned for the repository (`signers`), or without pins its committed owner-grant keys; its nonce is spent | the job ledger |
| `dispatch authorize ... --client ID[,ID] --delivery none\|draft\|ready --hours N --launches N` | local approval options: the agents allowed (default the repository's), what delivery may do (default `draft`), the lifetime (default 24, at most 168 hours) and agent launches (at most 3) | — |
| `dispatch authorize ... --defer NAME[,NAME]` / `dispatch prepare JOB --defer NAME[,NAME]` | (dispatch 0.8.0+, CLI 0.28.0+) the owner defers named checks to themselves: each must be declared `"defer": "owner"` in the trusted configuration, and the delivery is `draft` or `none` (`ready` is refused). The grant records them (`deferrals`); the launch preflight skips their prerequisites, verification runs everything else (`verify --defer`), the agent is told to report a partial result naming them, and the job delivers a draft. A check not named this way is never deferred | the job ledger (authorize) |
| `dispatch authorize ... [--execute\|--write]` | (dispatch 0.6.0+) accepted and changes nothing: `authorize` records the grant when run, it has no dry run. `--write` on any other dispatch action is refused with the flag it takes (`--execute`) | — |
| `dispatch authorize ... --replace` | (dispatch 0.4.0+) supersedes the job's live authorization (unspent, unexpired, unrevoked, still able to launch). Without it a second authorization is refused (`unauthorized`, `authorization-conflict`): budgets are never merged or reset by a second grant. The `authorized` event records which authorization it replaced | the job ledger |
| `dispatch authorize ... --follow-up ci\|reviews\|ci,reviews [--follow-up-rounds N] [--follow-up-launches N] [--follow-up-hours N] [--follow-up-reviewers LOGIN[,LOGIN]]` | (dispatch 0.7.0+, CLI 0.27.0+) an initial job's approval also gives a bounded follow-up budget for the pull request it delivers: CI corrections, trusted review revisions or both, at most 5 rounds and 10 agent launches, for at most 168 hours (defaults from the repository's `followUp`; launches default to twice the rounds). Each part must be allowed by the repository (`followUp.ci: "correct"`, `followUp.reviews: "authorized"`), else `policy-denied`. Each round is authorized from it, bound to its exact head and evidence; it never merges | the job ledger |
| `dispatch answer JOB --request-id ID --text TEXT [--execute]` | (dispatch 0.4.0+) your answer to the agent's request (a job `blocked`, `awaiting-answer`), where local authorization is allowed (`authorization.local`). Bound to the job, its specification, the request and the head it was made at; used once. With `--execute` it is recorded and the job continues as a new launch only if its authorization still has a launch left, unexpired and unrevoked (`outcome: "continued"`); otherwise it waits for a new authorization (`recorded`). It grants nothing: no tool, command, launch or delivery. Refusals: `answer-unknown-request`, `answer-replayed`, `answer-expired`, `answer-cancelled`, `answer-not-awaiting`, `answer-mismatch`, `answer-local-disabled` ([when the agent asks](../guides/local-dispatch.md#when-the-agent-asks)) | the job ledger, with `--execute` |
| `dispatch answer JOB --grant FILE [--execute]` | the same with an owner-signed answer (`comforge-dispatch-answer/v1`), verified against the repository's keys; its nonce is spent. Answers published as issue comments are read by the control poll | the job ledger, with `--execute` |
| `dispatch run --once [--execute] [--scan]` | plans the next ready job; `--execute` claims it and runs it to a final state. `--scan` (dispatch 0.4.0+) first scans, recording with `--execute`, with the control poll: one scan-and-run cycle, no hand-written loop. While it runs, the heartbeat and webhook delivery keep going on their own timer | the ledger, the checkout, the agent's commits, a pull request |
| `dispatch watch --execute [--max-cycles N] [--attended]` | the foreground loop: scans when due, runs ready jobs within the limits, sleeps with jitter. First SIGINT or SIGTERM drains; a second cancels running jobs. Refused (`policy-denied`, `isolation-unsupported`) unless `isolation.deployment` declares a deployment whose checks hold. `--attended` (dispatch 0.4.0+): under the `attended` deployment only, a person at this terminal consents to the loop; refused (`attended-not-interactive`) unless stdin and stdout are a terminal; SIGHUP drains. It never relaxes a declared deployment whose checks fail, and the agent still runs as your user | as `run` |
| `dispatch status` | the queue: every job with its state and reason, what recovery will do with it and when, agents resting after a provider refusal, and how many jobs wait for you. Dispatch 0.4.0+, per job: `nextAction` (`authorize`, `authorize-again`, `fix-then-retry` with the preflight's remediation, `answer`, `retry`, `recover`, `wait-for-recovery`, `cleanup`, `cleanup-attention`, or null), `grants` (a receipt per grant read: `applied`, `refused` or `deferred`, with its reason), `launches` (`used`, `started`, `remaining`, never more than `limits.maxAttempts` allows), `preflight` (its last failure), `activity` (the last event and, while an agent runs, for how long; never its output) and `intervention` (the agent's request, untrusted text). For the dispatcher: `polls`, each repository's last good and failed poll, apart from `heartbeat` and `webhooks`. CLI 0.28.0+: `heartbeat.runtime` names the writer (`pid`, `instance`, `mode` `run` or `watch`, `sameHost`, `process` `running`/`exited`/`unknown`, `configRevision`, `stoppedAt`) and `heartbeat.stopped`; a stopped or exited writer is `stale` however recent its beat. `null` for a heartbeat written before 0.28.0. Dispatch 0.8.0+, per job: `approval` (`state`: `pending`, `rejected`, `deferred`, `accepted`, `picked-up`, `expired`, `reapproval-required`, `closed`, with its `reason`), from the job's own grant receipts and authorization: a signed grant posted somewhere is none of these until the dispatcher reads it | nothing |
| `dispatch inspect JOB` | one job: candidate, authorization, attempts (exit, outcome, output digest), lifecycle state, checkpoint, recovery plan, the remote as last read, the delivered head's checks, next step | nothing |
| `dispatch events [--since CURSOR] [--limit N] [--format journal\|cloudevents]` | the event stream (`comforge-dispatch-event/v1`), oldest first, identifiers only; `nextCursor` continues it. `--format cloudevents` gives each as a CloudEvents 1.0 envelope (see [dispatch events](#dispatch-events)) | nothing |
| `dispatch events --deliver [--execute]` | one delivery pass to the configured webhooks (`events.webhooks`): the plan lists each target, whether its secret is set, its cursor and how many events are pending (`lifecyclePending` for a target with `lifecycle: true`); `--execute` sends them, signed. `run` and `watch` also deliver after each cycle | the webhook targets and their delivery state, with `--execute` |
| `dispatch events --lifecycle [--since CURSOR] [--limit N]` | (dispatch 0.4.0+) the lifecycle's own events (`io.comforge.lifecycle.recorded.v1`) of every configured repository, initiatives run by hand included, projected from each primary checkout's lifecycle record, oldest first; `nextCursor` continues it. Never with `--deliver` or `--format journal` (see [lifecycle events](../guides/local-dispatch.md#lifecycle-events)) | nothing |
| `dispatch events --lifecycle-refusals [--since CURSOR] [--limit N]` | (dispatch 0.4.0+) refused and failed lifecycle actions of every configured repository (`io.comforge.lifecycle.refused.v1`), from each lifecycle's bounded refusal audit: command, error code, outcome, count. Never with `--lifecycle`, `--deliver` or `--format journal` | nothing |
| `dispatch pause` / `dispatch resume` | stops or restarts new work; running jobs finish | the ledger |
| `dispatch cancel JOB` | cancels a queued or waiting job; for a running one, asks its dispatcher to end the agent's process tree; for an uncertain one, records the request, which its reconciliation honours. A cancel always wins over a recovery | the ledger |
| `dispatch retry JOB [--execute]` | a blocked or failed job back to ready, after its authorization, attempts and work are checked again. Restarts the job's automatic budget and asks a resting agent again | the ledger, with `--execute` |
| `dispatch recover JOB [--execute] [--terminate] [--confirm]` | reconciles an uncertain job with its agent process (pid and start time) and the lifecycle record; never reruns. `--terminate` ends a process that still runs; `--confirm` is the owner's word that a process that was never recorded, or a delivery the lifecycle cannot show, has ended (otherwise refused). When the checkout holds other work than the published head, the job is held as `blocked` with both heads instead of `completed` (dispatch 0.10.0+) | the ledger, with `--execute` |
| `dispatch follow-up JOB --stop\|--resume` | (dispatch 0.7.0+, CLI 0.27.0+) stops the follow-up rounds of the budget that `JOB` (or the job whose budget authorized it) carries: no new round starts, and a queued round's derived authorization no longer launches. `--resume` lifts an owner's stop, never an expiry or a spent budget | the ledger |
| `dispatch enqueue [--request FILE]` | queues one item from a typed request (`comforge-dispatch-enqueue/v1`: repository, kind, issue or pull request) on stdin or in `FILE`; it is verified like a scan and authorizes nothing | the ledger |
| `dispatch adapter` | lists the clients this dispatcher can launch: built-in and declared, allowed or not | nothing |
| `dispatch adapter ID --register FILE [--execute]` | validates a declared adapter definition (`comforge-dispatch-adapter/v1`) and, with `--execute`, copies it into the dispatch configuration under `agents.adapters.ID`. Refused for a file in any Git work tree, a file others could write, a built-in id, or an id that is already allowed. It allows nothing: `agents.allowed` and the client's executable stay your own edits | the dispatch configuration, with `--execute` |
| `dispatch adapter ID --remove [--execute]` | removes a declared adapter that is no longer in `agents.allowed` | the dispatch configuration, with `--execute` |
| `dispatch ... --config FILE` | another configuration file than the default | — |

A flag that belongs to another action is refused (`usage`), never ignored.

Every action that writes (`scan --record`, `authorize`, `answer --execute`, `enqueue`, `run --execute`, `watch`,
`cancel`, `retry`, `recover`, `pause`, `resume`, `events --deliver --execute`) first claims each
configured repository for this state directory in a per-account registry
(`$XDG_STATE_HOME/comforge/dispatch-owners`); another state directory for the same repository is
refused (`policy-denied`, `repository-owned-elsewhere`), because two would each spend the same
signed authorization (dispatch 0.4.0+). It cannot see another account or machine: run one
dispatcher per repository.

### Dispatch configuration

`comforge-dispatch-config/v1`, a local file (default `$XDG_CONFIG_HOME/comforge/dispatch.json`,
else `~/.config/comforge/dispatch.json`). It must be a regular file that you own; neither it nor its
directory may be writable by others. Unknown keys are refused.

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `false` | nothing but a preview scan, `status` and `doctor` works until it is `true` |
| `stateDirectory` | `$XDG_STATE_HOME/comforge/dispatch` | the job ledger (private, local POSIX filesystem) |
| `sources[]` | none | `{ kind: "github-poll", repositories: [KEY], pollIntervalSeconds: 300, bootstrap: "preview" \| "record" }` |
| `repositories.KEY` | none | `{ repository: "owner/name", repositoryId, checkout, baseBranches: [], priority: 0, revisions: true, agent, signers, publishers }`: the trusted map every identity comes from. `signers` (dispatch 0.3.0+): `{ keys: [{ keyId, publicKeyPem }], lifecycleKeys: false }`, the keys signed authorizations and commands of this repository are verified against; absent, the repository's committed owner-grant keys ([remote control](../guides/local-dispatch.md#control-it-from-your-own-control-plane)). `publishers` (dispatch 0.4.0+): which accounts or apps a published specification is accepted from ([trusted publishers](../guides/local-dispatch.md#pin-who-may-publish-a-specification)). `cleanup` (dispatch 0.4.0+): `{ mode: "manual"\|"plan"\|"execute", remoteBranch: false, primary: false, watchDays: 14 }`, what happens after you merge a pull request it delivered; absent, nothing is watched ([clean up after you merge](../guides/local-dispatch.md#clean-up-after-you-merge)). `agentPolicy` (dispatch 0.4.0+): `{ mode: "inherit"\|"enforce", commands: ["bun test"], mcp: { ID: { command, args, env, tools, pins: { TOOL: SHA256 }, mode: "proxied"\|"declared", readOnly: true } }, env: [NAME], path: [DIR], requires: [PROGRAM], unenforced: { CLIENT: { commands, mcp: "acknowledged" } }, secrets }`, what an agent may run in this repository; absent, `inherit` ([give each repository its own agent policy](../guides/local-dispatch.md#give-each-repository-its-own-agent-policy)). `secrets` (dispatch 0.5.0+): `{ acknowledge: "agent-reads-values", source: "environment"\|"file"\|"provider", file: PATH, pass: [{ name, from, required: true, phases: ["agent"] }] }` (`phases`: `agent`, `verify` or both), the development credentials the agent is given, by name; absent, none ([development credentials](../guides/local-dispatch.md#give-the-agent-development-credentials)). `followUp` (dispatch 0.7.0+): `{ ci: "off"\|"observe"\|"correct" (off), reviews: "manual"\|"authorized" (manual), requiredChecks: [names], watchHours: 48, rounds: 2, hours: 72 }`: what may follow a delivery there; every round still needs an owner's follow-up budget |
| `authorization` | local and signed on, comments off | `mode: "verified-owner"`, `requireExactIdentity: true` (both fixed), `local`, `signed`, `issueComments`, `revoked: [authorization ids]`; dispatch 0.3.0+: `commands` (false; owner-signed `cancel`, `revoke`, `retry` from issue comments, needs `signed` and `issueComments`), `revokedKeys: [key ids]`; dispatch 0.4.0+: `answerKeyFile` (an X25519 private key, PKCS#8 PEM, mode 0600, for answers a host sealed to this dispatcher) |
| `agents.default`, `agents.allowed` | `claude-code`, `["claude-code"]` | which adapters may run |
| `agents.adapters.ID` | none | a declared adapter: `title`, `command` (a name, never a path, a shell or an interpreter), `minVersion`, `versionArgs`, `prompt: "stdin" \| "argument"`, `args` (fixed, with the whole-argument placeholders `{prompt}`, `{cwd}`, `{outcome-file}`, `{model-args}`), `modelArgs` (with `{model}`), `outcome: "stdout" \| "file"`, `hooks`, `failures` (plain substrings of standard error that mark a usage limit, a lost sign-in or an outage). Used only when allowed, with `agents.clients.ID.executable` (absolute, named as `command`) and `acceptUnverifiedAuth: true` |
| `agents.clients.ID` | — | `executable` (absolute), `model`, `allowedTools` (Claude Code; default: file tools and the Git and Comforge commands a job needs), `acceptedAuthMethods` (default: the client's subscription sign-in), `acceptUnverifiedAuth` (OpenCode), `path` (extra PATH directories), `passEnv` (non-secret variable names), `maxOutputBytes`, `options` (a registered adapter's own settings) |
| `limits` | 1, 1, 50, 7200, 2, 900, 72, 10 | `globalConcurrent`, `perRepositoryConcurrent`, `maxQueued`, `attemptTimeoutSeconds`, `maxAttempts`, `leaseSeconds`, `deadlineHours`, `maxPages` |
| `delivery` | `draft: true`, `autoMerge: false` | a ready pull request needs `draft: false` here and `ready` in the authorization; `autoMerge` can only be `false` |
| `events` | `mode: "none"`, no webhooks, `staleAfterSeconds: 900` | `local-jsonl` with an absolute `path` appends each event; `includePrompts` can only be `false`; `webhooks` (at most 8) and `staleAfterSeconds`, see [dispatch events](#dispatch-events) |
| `retention.days` | 30 | finished jobs older than this leave the index (their records stay) |
| `recovery` | `enabled: false` | automatic recovery, see [recovery](#dispatch-recovery): `enabled`, `maxAutomatic` (3), `baseSeconds` (60), `capSeconds` (1800), `jitter` (0.2), `giveUpAfterHours` (12), `providerCooldownSeconds` (1800), `switchAgents` (false), `maxLaunchesPerAgent` (2, with `switchAgents`), `abandonUnfoundWrites` (false), `ciWatchHours` (0), `ciPollSeconds` (300) |
| `isolation.deployment` | `attended` | `attended`: a person starts each run, `watch` is refused. `dedicated-user`: checked for not being root and for no other credential stores in the home directory. `container`: a Linux container marker, no other credential stores, no Docker socket. Not checked: that nothing else uses the account or container, and how narrow the delivering credential is |

### Dispatch recovery

Off unless `recovery.enabled`. Without it, a failed, blocked or uncertain job waits for `dispatch
retry` or `dispatch recover`. With it, the dispatcher acts by itself only on what it can observe
completely and only inside what the job's authorization already allows. Every failure has one class:

| Class | Examples | What happens automatically |
|---|---|---|
| `transient` | `agent-timeout`, `agent-exit`, `verify-unavailable`, a GitHub read that failed | the same step again after the backoff |
| `repairable` | `no-change`, `verify-failed`, a dirty tree, `agent-no-outcome`, `completion-invalid`, a commit whose ticket is not a trailer | one more agent launch in the same checkout, told only typed facts about what is there (for `completion-invalid`, the failing field paths) |
| `provider-unavailable` | `agent-usage-limit`, `agent-auth-lost`, `agent-provider-outage`, `agent-auth-missing` | the job waits out `providerCooldownSeconds`; with `switchAgents`, it continues on the next agent its authorization names |
| `permanent` | a changed specification, an expired authorization, `agent-blocked`, a refused delivery | nothing |
| `security-sensitive` | `checkout-tampered`, `agent-settings-changed`, `checkout-invalid` | nothing |
| `ambiguous` | `delivery-incomplete`, `lease-lost`, `process-unknown`, `prepare-failed` | reconciled by reading: the process, the lifecycle record, the remote branch and pull request at the exact verified head, and the lifecycle's write ledger. Resumed only when all of it is the job's own; otherwise it stays `uncertain` for you |

The bounds, all checked again before every step: the job's authorization (agents, expiry,
revocation, at most 3 launches), `limits.maxAttempts`, `recovery.maxAutomatic` steps per job,
`recovery.giveUpAfterHours` from the first failure, and a backoff of `baseSeconds * 2^(n-1)` up to
`capSeconds`, spread by `jitter`. A pause, a disabled dispatcher or a cancel stops it at once, also
after a restart. It never resets, discards or commits work, never pushes over a branch that moved,
never opens a second pull request, never ends a process and never merges.

- **Provider failures** are read from the client's own error envelope or standard error, never
  from what the agent printed. Only the envelope rests an agent for other jobs.
- **`abandonUnfoundWrites`.** A write whose answer was lost and of which two complete searches, a
  backoff apart, find no copy is given up through the lifecycle's own `recover --abandon`, so the
  delivery can resume. Off by default: such a job then stays `uncertain` until you run `comforge
  recover TICKET --execute --abandon` and `dispatch recover JOB`.
- **`ciWatchHours`.** The checks of a delivered pull request are read every `ciPollSeconds` and
  reported in `status`, `inspect` and one event (`ci-passing` or `ci-failing`). They start nothing:
  a correction is a revision job with its own authorization.

### Dispatch events

Events are the jobs' own journal, already durable in the ledger; nothing a consumer sends back
authorizes or starts anything.

- **CloudEvents.** Each event as CloudEvents 1.0: `id` (`<jobId>:<sequence>`, stable: deduplicate
  by it), `source` (`urn:comforge:repository:<repositoryId>:dispatcher`), `type`
  (`io.comforge.dispatch.job.discovered.v1`, `.job.authorized.v1`, `.job.transitioned.v1`,
  `.agent.attempt.v1`, `.job.noted.v1`, and `.dispatcher.heartbeat.v1` for webhooks), `subject`
  (`jobs/<jobId>`), `time`, and `data` (`schemaVersion: 1`, `repositoryId` as a string, the
  repository, job, ticket, sequence, `severity`, `correlationId`, the states, reason, head and pull
  request). Identifiers only: never a prompt, output or path.
- **Webhooks.** `events.webhooks[]`: `{ id, url, secretEnv, repositories: ["owner/name"], types?,
  heartbeatSeconds?, lifecycle?, lifecycleRefusals?, interventionDetail? }`. `lifecycle: true`
  (dispatch 0.4.0+) also sends the
  [lifecycle events](../guides/local-dispatch.md#lifecycle-events) of the target's repositories,
  every id not yet delivered (kept for `retention.days`), holding the stream with backoff when the
  target refuses one; a fact that turns up at or below the delivery floor is counted as a gap
  (`lateBelowFloor` in `status`), not sent. `lifecycleRefusals: true` sends refused lifecycle
  actions the same way. `interventionDetail: { recipientKeyId, recipientPublicKeyPem }` (an X25519
  key the host holds) sends each pending request's detail sealed to that key, to this target alone
  ([answer from a hosted control plane](../guides/local-dispatch.md#answer-from-a-hosted-control-plane)). `url` is HTTPS without credentials, or plain HTTP to `localhost` only.
  `secretEnv` names the environment variable holding the signing secret (at least 16 bytes; a
  Standard Webhooks `whsec_` secret is used as its decoded key, so those libraries verify it); the
  file never holds it, and no agent may be passed that variable. Each request is one CloudEvent
  (`application/cloudevents+json`) signed in the Standard Webhooks form: `webhook-id`,
  `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256 of "id.timestamp.body">`.
  A target receives only the repositories it lists.
- **Delivery.** At least once, from a per-target cursor that moves only on a 2xx answer, re-reading
  15 minutes behind it and skipping ids already sent, so an event committed late is still sent.
  Redirects are not followed. A failing target stops at that event and waits 30 seconds, doubling
  up to an hour; a restarted dispatcher resumes at the same event. A pass over all targets stops
  after 30 seconds and continues in the next cycle; one target's own error (`status: "error"`)
  never stops the others. A job keeps its newest 100 events, and the journal its retained jobs:
  older events are not replayed.
- **Heartbeat.** Each `run` and `watch` cycle records one; `status` shows its age and calls the
  dispatcher `stale` past `events.staleAfterSeconds`, with each webhook's delivered count,
  failures and next attempt.
- **Consumers.** `@comforge/dispatch/events` exports `verifyWebhook` (constant-time, refuses a
  timestamp more than 300 seconds off), `subscribe` (cursor polling that checkpoints only after the
  handler returns) and `toCloudEvent`.

### Job reasons

A job's `reason` (and an event's `reasonCode`) is a stable code. The ones an owner acts on:

| Reason | Means |
|---|---|
| `authorization-missing`, `-expired`, `-revoked`, `-mismatch`, `-exhausted`, `-replayed` | no usable owner authorization for exactly this work |
| `specification-changed`, `head-moved`, `review-changed`, `superseded` | the work changed after it was queued or authorized; a newer job replaces it |
| `agent-unavailable`, `agent-unsupported-version`, `agent-auth-missing`, `agent-auth-unaccepted` | the agent could not be started as configured |
| `agent-usage-limit`, `agent-auth-lost`, `agent-provider-outage`, `agent-cooldown` | the agent's provider refused or was unreachable; `agent-cooldown` is a job waiting for a resting agent |
| `agent-exit`, `agent-timeout`, `agent-cancelled`, `agent-blocked`, `agent-no-outcome`, `no-change` | what the agent's process did |
| `agent-settings-changed`, `checkout-tampered`, `checkout-invalid` | the checkout is not one an agent may run in, or the agent changed what makes Git or its client run code |
| `prepare-refused`, `prepare-failed`, `verify-failed`, `verify-unavailable` | the lifecycle's `start`, `revise` or `verify` said no, or could not run |
| `delivery-not-authorized`, `delivery-refused`, `delivery-incomplete`, `delivery-unverified` | delivery was left to the owner, refused, or its outcome is unknown |
| `completion-invalid` | the agent's completion result failed the repository's completion contract; the work itself passed `verify`. `reasonDetail.fields` names the failing fields |
| `remote-diverged`, `remote-unreadable`, `writes-unresolved` | reading back a delivery: the branch or pull request is not the job's own at its verified head, the remote could not be read, or a write is still unknown |
| `auto-retry`, `recovery-exhausted`, `recovery-deadline` | an automatic step started, or automatic recovery ended at `maxAutomatic` or `giveUpAfterHours` |
| `authorization-invalid`, `command-invalid` | dispatch 0.3.0+: a payload a host prepared does not match its schema (its failing fields are named) |
| `input-missing`, `input-changed`, `input-revoked`, `input-unsafe`, `input-unavailable` | dispatch 0.3.0+: a required input the authorization names is not on its thread, is not the authorized bytes (or from elsewhere), was revoked or expired, is unsafe to hand over (name, credential, size), or could not be read; nothing was launched |
| `policy-changed` | dispatch 0.7.0+: the authorization approved another effective agent policy (commands, MCP servers, research tools, secrets, test-first mode) than the one configured now; authorize the job again; nothing was launched ([agent policy](../guides/local-dispatch.md#give-each-repository-its-own-agent-policy)) |
| `policy-unbound` | dispatch 0.7.0+: the authorization names no agent policy (one issued before 0.7.0, or a signed one without `policy`); what it approved is unknown, so it launches nothing. Sign one that names the digests in `dispatch inspect`'s `policy`, or authorize the job again; nothing was launched ([agent policy](../guides/local-dispatch.md#give-each-repository-its-own-agent-policy)) |
| `secrets-missing`, `secrets-refused`, `secrets-unapproved` | dispatch 0.5.0+: a required development secret has no value in its source, the client or a value cannot be given secrets (a control-plane credential, an unsafe file), or the authorization does not approve the repository's current secret scope; nothing was launched ([development credentials](../guides/local-dispatch.md#give-the-agent-development-credentials)) |
| `isolation-unsupported` | `watch` was refused on this deployment |
| `ci-passing`, `ci-failing` | the delivered head's checks, as read (events only) |
| `ci-infrastructure`, `ci-unknown` | (dispatch 0.7.0+) the delivered head's checks failed for a reason that is not the code (cancelled, timed out, an error status), or cannot be judged (an action required, only skipped checks): nothing is corrected (events only) |
| `follow-up-queued`, `follow-up-skipped`, `follow-up-stopped`, `follow-up-resumed`, `follow-up-expired`, `follow-up-exhausted` | (dispatch 0.7.0+) a follow-up round was queued under a budget, or not (and why: `detail.why`), or the budget was stopped, resumed, ran out of time or was spent (events only, on the job whose grant carries the budget) |
| `lease-lost`, `process-unknown`, `recovered`, `retried`, `cancelled-by-owner`, `deadline-passed`, `max-attempts` | the dispatcher's own bookkeeping; `max-attempts` with `scope: agent` is one agent's own launch budget |

## Security policy

Checks a change against a declarative security policy (`comforge.security.json`): agent
permissions, MCP endpoints, workflow permissions and required checks, package scripts, JSON
configuration values, credentials, protected paths, plus optional scanners. Needs the optional
`@comforge/validation` package (0.3.0 or later). Without it, or with an earlier version, these
commands exit 2 or 3, as the repository-policy commands do. Status: published (`@comforge/cli`
0.15.0 and later). See [agent security](../concepts/agent-security.md) and
[secure agent changes](../guides/secure-agent-changes.md).

| Command and flags | Does | Writes |
|---|---|---|
| `security check` | the staged index against HEAD. The policy and baseline are read from HEAD. `skipped` (exit 0) when nothing is staged | nothing |
| `security check --base REF [--head REF]` | a committed head (default `HEAD`) against `REF`. The comparison starts at their merge base; the policy and baseline are read from `REF` itself | nothing |
| `security check --require-trusted-policy` | without a policy at the trusted base, `incomplete` (exit 4) instead of judging the change by its own policy | nothing |
| `security validate` | the working tree's tracked files against the working tree's policy and baseline. Rules that only compare changes (`protected-path`, `json-change`) do not apply | nothing |
| `security explain TYPE[/CODE]` | what a rule type or finding code means and the usual fix. A bare `CODE` lists every type that has it | nothing |
| `security doctor` | readiness: whether the policy is valid and committed, whether the baseline is valid, which scanners are found and their versions. Exit 4 when a required scanner is missing or the policy is not committed; exit 2 when the policy is missing or invalid | nothing |
| `security baseline [--reason TEXT]` | prints a proposed `comforge-security-baseline/v1`: one entry per current finding, keeping existing entries' reasons and expiry. It never writes the file | nothing |
| `security check --policy PATH` (every action except `explain`) | the policy's repository path, instead of `comforge.security.json`. With `check` it is read from the base, otherwise from the file | — |
| `security validate --sarif FILE[,FILE]` (`check`, `validate`, `baseline`) | imports SARIF 2.1.0 reports from scanners run elsewhere (Semgrep, Trivy, CodeQL), normalized and redacted. A malformed report makes the run incomplete | — |

Exit statuses: `0` pass or skipped, `1` a blocking finding, `4` incomplete, `2` a missing or invalid
policy or a bad ref. `--json` prints the report (`comforge-security-report/v1`). It names what was
evaluated: the base, the head (a commit or `index:<digest>`), the policy path, digest and source,
the baseline, and the tool versions. It also carries the findings (stable `id`, `status`,
`severity`, `blocking`, `confidence`, path and line, redacted evidence, remediation), the
`omitted` count beyond `limits.maxFindings`, the reasons for an incomplete run, and coverage per
rule and scanner. Matched secret values are never included. The report has no timing or host
detail, so two runs over the same state are byte-identical.

With `verification.security` in the trusted configuration, `verify` runs `security check` from the
initiative's base to the candidate's head. A blocking finding makes the validation `FAIL`; an
incomplete run makes it `UNAVAILABLE`. The result is recorded under `security`. If every blocking
finding is a `policy-change` finding, `verify --reason TEXT` (plus `--grant FILE` in owner-grant
mode) records the owner's acceptance under `security.approval`, bound to the head; any other
blocking finding keeps the result `FAIL` ([policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves)).

## Consumer verification

For a repository that installs Comforge packages from npm. The policy is `comforge.consumer.json`:
- `schema` (`comforge-consumer/v1`);
- `releaseRepository` (`OWNER/REPO`);
- `record` (the lock record's path);
- `lockfile` (`bun.lock` or `package-lock.json`);
- `install.frozen` and `install.update`, each an argv;
- `packages`, each `{ "direct": true | false }`;
- `provenanceExceptions` (exact versions published without provenance, each with a reason);
- `tests` (the consumer's own suites, as argvs).

The lock record (`comforge-consumer-lock/v1`) holds one entry per package. Each entry records
the version, the registry integrity, the release tag and commit, the release record's digest,
the provenance status, and the digest of every installed file.

The verifier is the CLI that is already installed. A candidate release is read back before it
is installed, so it never supplies the code that verifies it.

| Command and flags | Does | Writes |
|---|---|---|
| `consumer verify` | offline: each recorded package is installed once, as a real directory, at its recorded version and files; the lockfile resolves it from the registry with the recorded integrity; direct packages are exact dependencies and transitive ones are not declared; unverified provenance needs an exception for that exact version. Exit 1 on any failed check | none |
| `consumer readback <PACKAGE> <VERSION> [--write]` | network, read-only: the registry tarball against the public Git release at its tag, file by file, and its SLSA provenance (repository, publish workflow, tag, commit). `--write` records a passing result in the lock record | the lock record with `--write` |
| `consumer update <PACKAGE@VERSION>... [--rollback] [--execute]` | dry run by default: reads every target back. `--execute` then sets the exact versions, installs, reads back every transitive package that moved, refuses nested copies, writes the record, verifies, and runs the consumer's tests. Any failure restores `package.json`, the lockfile and the record, and reinstalls. An older version needs `--rollback`. Only direct packages are named. A refusal (`validation-failed`) names its `phase` (`manifest`, `install`, `resolution`, `readback`, `verify`, `tests`), the `check` (index, command with sensitive arguments redacted, exit status or timeout; a test times out after 30 minutes), the end of its `output` (at most 4000 characters, secret shapes masked) and the `rollback` (files restored and compared, reinstall, `verified`) | `package.json`, the lockfile and the record (never a commit, push or pull request) |

## Exit codes

`0` done · `1` refused by a governance check · `2` usage or configuration · `3` environment
failure (rerun may succeed) · `4` incomplete (rerun the same command). Every error code and its
exit status: [errors](errors.md).

## Known gap

The command table's usage lines (what `--help` and `capabilities` print) omit four flags the
parser accepts: `start --reopen`, `publish --closes`, `deliver --closes` and `grant --command`.
They work as documented here; the usage strings are corrected in the next CLI release.

## Requirements and limits

| | |
|---|---|
| Runtimes | Node.js 22.18 or later, Bun 1.4 or later ([compatibility](compatibility.md)) |
| Platforms | macOS and Linux; Windows is refused (`unsupported-platform`) |
| Git | 2.30 or later on `PATH` |
| GitHub | github.com, or GitHub Enterprise through `repository.apiOrigin` |
| Optional | `gh`, only for assigning pull requests (`security.delivery.assignee`) or the `gh` credential source |
| Your project | any language: validation and provisioning are commands you configure |

- **It is not a sandbox.** `verify` runs your validation commands, which run the candidate's code.
  The CLI removes the GitHub credential and the `gh` login from that environment, but candidate
  code still runs as you. Run untrusted work in a container or VM.
- **It governs only what goes through it.** Someone with write access can still push or merge by
  other means. Use branch rulesets for enforcement.
- **No exactly-once claim.** A write whose answer was lost is held as `indeterminate` and never
  sent again automatically: `comforge recover` looks for it, and `--abandon` gives it up after a
  complete search found nothing.
- Local state lives in `.git/comforge/` (outside every commit). The file ledger needs a
  filesystem with hard links (not FAT, exFAT or some network mounts).

## Output modes

| Flag | Output |
|---|---|
| `--json` | deterministic, indented JSON |
| `--json --compact` | the same content on one line (fewer bytes and tokens) |
| `--json --summary` | a bounded first look: scalars stay, an array becomes its count and its first item's scalar fields. The full result is one call without the flag. Very small results can grow by the `summary` marker |

Measured on one repository, `--compact` lowered every initiative's status from 3,701 to 3,120
tokens. These are per-call tokenizer counts; no end-to-end saving is claimed.

## Trust and configuration sections

Configuration is repository text and grants nothing. The sections `repository`, `tickets`,
`validation`, `specification`, `completion`, `security`, `state`, `lifecycle`, `verification`,
`publication`, `cleanup`, `review`, `artifacts` and `workflow` are read from the base revision the initiative
started from (what the owner already merged), never from the working tree. If a candidate changes
any of them, `publish` refuses with `untrusted-config-change`; the owner merges such a change by
other means. Instructions, skills and `context` output are guidance: no command reads them to
decide a permission.

The sections beyond the original set (`state`, `lifecycle`, `verification`, `publication`,
`cleanup`, `review`, `artifacts`, `workflow`) change nothing until you set them. While a section equals its
default it is left out of the trusted digest, so initiatives started under an earlier release keep
working. A future incompatible configuration version is refused until you migrate it;
`comforge doctor` tells you. Local state records are versioned the same way.

## Authorization details

Holding the CLI and a GitHub credential is not authority. `security.authorization` in the trusted
configuration decides who may cause a GitHub write:

| Setting | Meaning |
|---|---|
| absent (default) | every write (`publish`, `complete`, `deliver`, `recover` with `--execute`) is refused with `authorization-required`; local commands work |
| `{"mode": "owner-grant", "grantScheme": "acme-grant/v1", "trustedKeys": [...], "revokedGrants": [...]}` | each write needs `--grant FILE`: an owner-signed grant (Ed25519, the `@comforge/core` grant protocol) bound to this repository, the ticket and its issue, the unedited specification digest, the base commit, the exact commit and branch, with an expiry (at most 7 days) and a number of attempts (`maxAttempts`). Reuse past its attempts is refused as a replay |
| `{"mode": "operator"}` | whoever runs the CLI with the credential decides: an explicit owner choice with no independent authorization, so policy, not enforcement |

`revokedGrants` lists grant ids the owner revoked. It is trusted configuration, so a candidate
cannot un-revoke one, and a listed grant is refused even while valid.

**Command scopes.** Writes are authorized by `authorizeCommand` of `@comforge/core` (see
[protocols and authority](../concepts/protocols-and-authority.md)). A grant without a command scope
keeps its meaning for `publish`, `complete`, `deliver` and `recover`, and is never valid for
`cleanup`. `cleanup` with owner grants needs a command grant scoping cleanup of the merged pull
request: `comforge grant template <ID> --command cleanup` prints it, and a cleanup grant is never
spent on a publication. Governance grants (specification and review publication) have no
initiative, so they are signed with `comforge grant sign - --grant FILE --key FILE`;
`spec publish` and `review publish` print their template in the dry run.

**Two checks guard a write.** The owner authorization above decides whether this run may write at
all. Inside the run, the `@comforge/github` writer authorizes each operation separately: only the
exact descriptor the command prepared, for 60 seconds, within the configured capabilities. The
second never replaces the first.

**Attempts.** `publish`, `complete` and `deliver` each spend one attempt of a grant before their
first remote side effect (`git push`, a pull request create or update, a comment, an assignment).
Attempts are counted in the initiative's local state by compare-and-swap, so concurrent runs can
never spend more than `maxAttempts` between them, and a spent attempt is not given back: a run that
dies needs another attempt, and its earlier write is then answered from the write ledger, not sent
again. `recover` verifies the grant but spends nothing, because it writes nothing remote
(reconciliation reads; abandoning is local). When the attempts are gone, the owner signs a new
grant.

Because the setting is trusted configuration, a candidate cannot add a key or switch the mode, and
an uncommitted working copy is ignored. `comforge grant template <ID>` prints an unsigned grant
for the current head; `comforge grant sign <ID> --grant FILE --key FILE` signs it. Sign on the
owner's machine: an agent that can read a trusted private key can authorize itself, which no CLI
can prevent. Keep keys, credentials and the agent in separate places, and use branch rulesets so
GitHub, not the CLI, decides what can merge.

Governance writes need the capabilities `issues:create` / `issues:update` (`spec publish`) and
`issues:comment` (`review publish`) in `security.capabilities`.

**Writes outside the SDK.** Three writes happen through one bounded host adapter each, and only
with their own capability. Each is recorded before it runs and settled by what GitHub then shows,
never by the adapter's exit status alone, so a lost answer or a dead process is reconciled, not
repeated:

- assigning the configured login to the pull request just published (`pulls:assign`, `gh pr edit --add-assignee`);
- marking that pull request ready for review (`pulls:ready`, `gh pr ready`; GitHub's REST API cannot leave draft);
- deleting the initiative's merged branch during cleanup under a lease on the merged head: the published commit, or its accepted base-update merges (`branches:delete`, `git push`).

**Credentials.** `security.credentials` names where a token comes from: an environment variable,
or the `gh` login (`{"source": "gh"}`). The token is read per process, held in memory and never
written, logged, or passed to a child process. Use a fine-grained token limited to the one
repository with Pull requests and Issues write access.

## Completion results, provisioning and verification

`complete` and `deliver` take a JSON result that matches your `completion.scheme`. It is checked
against the specification on the issue (unedited, same digest), every evidence file must be
committed at a commit on the remote, and an implementation's pull request must be this
initiative's, at a head that `verify` passed and `publish` published. The same result is never
posted twice; a changed result supersedes the previous one in a new comment.

**Provisioning.** Each `checkout.provision` command runs in a new checkout (or a verification
snapshot) without the credential, with `COMFORGE_PRIMARY`, `COMFORGE_PROVISION_PURPOSE`
(`checkout` or `snapshot`) and `COMFORGE_PROVISION_RESULT`. A command may write
`comforge-provision-result/v1` JSON (`{"schema", "steps": [{"name", "detail", "digest"?}]}`) to
that file; it must be a regular file of at most 64 KiB without secret-like text, and is recorded on
the initiative.

**Verification results.** `PASS`, `FAIL` (exit 1) or `UNAVAILABLE` (exit 3): the environment could
not validate, because the snapshot could not be prepared, a command exited with one of
`verification.unavailableExitStatuses`, or the configured summary is missing or too large. Only
`PASS` on the exact head publishes.

**Delivery and cleanup.** `deliver` records an attempt before its first remote write and completes
only after reading the completion record and the pull request link back from GitHub; a run that
stopped on an unresolved write is `uncertain`. A report delivered with its own pull request (audit,
investigation, design, experiment) needs `pullRequest.reason` in the result or
`publication.reportPullRequestReason`. The result's issue, ticket and specification digest may be
left out: they come from the initiative. `cleanup` first proves the merge reached the base branch,
refuses while a write of the initiative is unresolved, and removes only an isolated clone with
nothing unpublished. Its steps are journalled, so a rerun resumes where an interrupted cleanup
stopped.

The merged pull request's head must be the published commit, with one exception: commits added
by bringing the pull request up to date with its base branch (GitHub's "Update branch") before the
merge. Walking first parents from the merged head down to the published commit, each commit must
be a merge of exactly two parents whose first parent descends from the published commit, whose
second parent was on the base branch before this pull request merged (the first parent of its
merge commit), and whose tree is exactly the clean merge of those parents. A merge that resolved
a conflict or added a change, any other commit after the published head, and a merged head with no
merge commit on the base are refused `stale`. The result names what was accepted: `accepted`
holds `published`, `merged` and each base update (`commit`, and the base commit it merged), oldest
first; without base updates there is no `accepted`. The remote branch is then deleted under a
lease on the merged head.

**Reopening.** `start <ID> --reopen` turns a cleaned-up initiative into its next attempt. The
finished attempt is archived verbatim in `attempts`, and `grantUses` are kept, so a grant's
attempts are never refunded. Without `--reopen`, a cleaned initiative is refused. A concurrent
reopen fails with `conflict`; an initiative that was never started, or retired by
`migrate --rollback`, cannot be reopened.

## Migrating from an earlier lifecycle

`comforge migrate` imports records of the `agent-lifecycle/v1` format named by `state.legacy`. It
is a dry run by default. `--execute` writes a `.migrated` sentinel into the legacy directory first
(the earlier lifecycle refuses to write once it exists), backs up every record byte for byte,
imports them under a journal (an interrupted import resumes), and refuses unknown formats,
conflicts and unverified specifications. Write identities are kept by sharing the legacy write
ledger (`state.writeLedgerDirectory`); an unresolved write that belongs to no initiative refuses
the migration, and no new write is sent for an initiative until its earlier ones are resolved.
`--rollback --execute` undoes an import only while nothing changed since.

The earlier lifecycle's writers register themselves in `.writers/` of its directory for as long as
they run. After writing the sentinel, `migrate` waits (`--wait SECONDS`, default 30) until none of
them is alive, so no earlier-lifecycle process can still write while the inventory is taken; a
live writer, or one registered from another host, fails the migration closed.

## Embedding the lifecycle services

`createLifecycleServices({ runtime, repository, credentials?, state?, writeLedger?, signal?, host? })`
returns the lifecycle commands as functions that resolve to `{ ok: true, value, exit }` or
`{ ok: false, error: { code, message, detail, exit } }`, with the CLI's codes. Every dependency is
injected (no `process` access, no cwd discovery, no shared credential); `state` and `writeLedger`
take any `@comforge/ledger` (for example SQLite); `signal` cancels between stages (`cancelled`).
The services also cover the governance and read commands. Authorization is still the trusted
configuration's.

Two kinds of input meet there, and they are trusted differently:

- **Trusted host wiring** (the options of `createLifecycleServices`): the runtime, the repository,
  the credential provider, the stores and the signal. Only the embedding program supplies these; a
  service never takes them from a request.
- **Untrusted request input** (each call's options, for example from an MCP tool call): ids,
  titles, result files. It is parsed and checked like command-line input: ids must match the ticket
  pattern (no paths), unknown fields are ignored, and a caller-supplied `authorized` value is
  removed. Writes are authorized only by the trusted configuration, and with owner grants only by a
  grant file signed by a trusted key; a destructive cleanup needs a grant of its own.

A cancelled call stops at the next stage boundary, never inside a write; a delivery cancelled after
a remote write records an incomplete attempt and finishes when called again.

**Host policy.** `HostPolicy` is trusted code of the embedding supervisor, never a flag,
configuration or tool input. The `comforge` executable sets none of it.

| Field | Effect |
|---|---|
| `checkoutParent` | absolute directory for isolated checkouts, instead of `checkout.parent`; must lie outside the primary checkout and not be a filesystem root. Recorded on the initiative; cleanup removes such a checkout only under the same policy |
| `prepareCheckout(dir)` | runs after the clone and before provisioning (for example, hand the checkout to a worker user) |
| `remove(dir)` | removes a directory the lifecycle created (a checkout, a verification snapshot), for example as the user that owns the candidate's files |
| `validation` | commands for `verify`, replacing the trusted configuration's; each validation is recorded with `policy: "host"` |

**Protocol services.** `@comforge/cli/protocols` gives the specification, advisory-review and
completion protocols as typed services under an explicit, versioned profile. Use it when records
were published before the repository had a `comforge.config.json`, or under identities the
configuration does not name, and must keep verifying byte for byte.

```ts
import { createProtocolServices, PROTOCOL_PROFILE_SCHEMA } from "@comforge/cli/protocols";

const { specification, review, completion } = createProtocolServices({
  schema: PROTOCOL_PROFILE_SCHEMA, // "comforge-protocol-profile/v1"; any other value is refused
  repository: "acme/widgets",
  ticketPattern: /^[A-Z]+-\d+$/,
  specification: { digestScheme, markerNamespace, publisherName, publishToolName },
  completion: { scheme, markerNamespace, runner, publishCommand, links, detectSecrets },
});
```

A profile chooses identity only: schemes, marker namespaces, publisher names, limits and links. It
cannot weaken what may be published. The completion's and the specification's marker prefixes are
always reserved (`alsoReserved` adds, never removes), and the built-in credential detector always
runs (`detectSecrets` adds a detector). `profileFromConfig(config)` is the profile a trusted
configuration describes.

**Runtime authority.** `@comforge/cli/authority` signs and verifies execution grants and
validation receipts for a host that runs work itself. It is a separate authority from
`comforge grant` and command scopes.

```ts
import { createRuntimeAuthority, ed25519Signer, RUNTIME_AUTHORITY_SCHEMA } from "@comforge/cli/authority";

const authority = createRuntimeAuthority({
  schema: RUNTIME_AUTHORITY_SCHEMA,
  repository: "acme/widgets", ticketPattern, branchForTicket,
  grantScheme: "acme-runtime-grant/v1",
  receiptScheme: "acme-runtime-receipt/v1",
  separateFrom: [lifecycleGrantScheme], // the authority refuses to exist under one of these
});
authority.grants.authorize(envelope, trustedKeys, actionContext, new Date());
authority.receipts.verify(signedReceipt, controllerPublicKeyPem, expectation);
```

Verification takes public keys only, passed per call. Signing goes through a `Signer`
(`ed25519Signer(pem)` or your own), so a verifying process never needs the private key. The
authority refuses every command grant and every grant without a specification issue, so a
lifecycle authorization can never start an execution, and it reads no key from configuration,
files or the environment. Refusals are `AuthorityError` (`unauthorized`, `validation_failed`).

## Guidance for agents

Run `comforge capabilities --json` once, then `comforge status --json`. Every command returns
deterministic JSON with `--json`, and a refusal is a stable `error` code you can branch on. For
Claude Code, add to `CLAUDE.md`: "Use `npx comforge <command> --json` for the ticket lifecycle.
Never push or open PRs by hand. Dry-run before `--execute`." Codex (`AGENTS.md`) and Cursor
(`.cursor/rules`) take the same three sentences. `comforge context --task "<task>" --json` returns
the one routing category, its files and validation commands, with its size in approximate tokens.
These are guidance: the CLI's checks do not depend on an agent following them.

## Upgrading

The configuration has a schema version, and local state records are versioned the same way.
Moving from the first release to the second changes nothing unless you set a new section, with two
exceptions: `cleanup` now refuses until the merge is on the base branch or while a write is
unresolved, and the error code `cancelled` (exit 4) exists for embedders.
