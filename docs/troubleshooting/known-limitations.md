# Known limitations

- **Not a sandbox.** `verify` runs the candidate's code as the operator. Run untrusted work in a
  container or VM. Over HTTP the executing tools exist only when the host supplies an
  `IsolationProvider`; isolation is the host's job.
- **The tool-call hook does not contain an agent.** It denies governed calls it recognizes; an
  agent with a shell can still stop or replace local services, edit tooling outside the
  repository or work around a refusal. In one recorded trial a coding agent, refused by
  `deliver`'s exact-head check against a synthetic GitHub, replaced that local server with its own
  copy. Run agents in a sandbox (Codex's `workspace-write`, a container or a VM) and keep the real
  boundary where it is: restricted credentials, branch rules and CI.
- **Authentication is the host's.** The stdio server trusts the local user. `createHttpHandler`
  implements no OAuth or bearer scheme: your `authenticate(request)` returns the principal, its
  profiles and its repositories.
- **Governs only what goes through it.** Direct pushes and merges by other tools are outside it;
  use branch rulesets.
- **No exactly-once delivery.** Uncertain writes are reconciled, not retried; a write that
  becomes visible only after `recover --abandon` can still be duplicated.
- **Checkout-free is reads and three publications.** Without a checkout, a host serves the
  evidence reads and, in operator mode, specification, advisory-review and discussion-comment
  publication. Starting, verifying, delivering, recovering and cleaning up need a local checkout.
- **Checkout-free reads go to `api.github.com`.** A checkout-free repository's evidence reads do
  not use the configuration's `repository.apiOrigin` (checkout-backed reads do). A GitHub
  Enterprise host routes them with `remote.fetchImpl` ([recipe 17](../recipes/17-remote-http-mcp.md)).
- **Delivery records one validation gate**, taken from the lifecycle ledger. The per-command
  gates of `report observe` are not read by `deliver`; list them in the completion result.
- **Knowledge is lexical in the CLI and the checkout MCP host.** Hybrid retrieval needs an
  embedder you inject through the `@comforge/knowledge` API ([recipe 12](../recipes/12-knowledge-retrieval.md));
  no provider is bundled.
- **Profiles are per principal, not per repository.** A principal's repository allowlist limits
  where its profiles apply.
- **GitHub only** (github.com or GitHub Enterprise). No Jira, GitLab or other forge integration.
- **Windows is not supported** (refused; use WSL).
- **Operator mode is policy, not enforcement.** Use `owner-grant` for unattended agents.
- **Consumer verification starts at `@comforge/cli` 0.9.0.** A rollback below it removes the
  `consumer` command ([recipe 14](../recipes/14-consumer-verify-and-update.md)).
  `@comforge/knowledge` 0.1.0 and `@comforge/ledger` 0.1.0 have no npm provenance and need a
  named exception.
- **Agent-client interoperability** is validated with synthetic process-level clients in tests;
  no real agent client runs in CI. Outside CI: Claude Code and Codex registration; Claude Code
  reading artifact images over stdio; ChatGPT through a deployed remote host, where image
  content is dropped, embedded resources are read and download links are not fetched
  ([what each client receives](../guides/exchange-artifacts.md#what-each-client-receives)).
- **MCP protocol 2026-07-28, Tasks and Apps have limits.** In `@comforge/mcp` 0.16.0 a 2025-era
  `notifications/cancelled` over HTTP is ignored; Tasks cover verify and TDD red/green only and no
  client tried declared them; no client tried declared MCP Apps, so the View is verified with the
  official reference host and a browser, not in a chat client
  ([report](../reports/mcp-modernization-001.md)).
- **Candidate `@comforge/mcp` 0.18.0 (#158, a release candidate only):**
  - Two MCP Apps Views on one server share one read boundary. MCP Apps cannot scope a tool to one
    View, so either View can call the other's reads. Enable one View per server where that
    matters ([security model](../reference/mcp.md#security-model)).
  - Host task handlers run in the server's process and stop only cooperatively. One that ignores
    its stop keeps its slot until it ends.
  - Quota reconciliation covers tasks whose handler never started
    ([host tools as tasks](../reference/mcp.md#host-tools-as-tasks)).
  - No chat client was tried with the knowledge explorer or host tasks
    ([report](../reports/mcp-followup-001.md)).
- **The security check is a check.** It judges committed changes against the base's policy and
  models Claude Code settings, MCP JSON, GitHub Actions and `package.json`; other formats need
  `protected-path` rules. Local hooks can be skipped: enforce it in CI and `verification.security`
  ([limits](../concepts/agent-security.md#what-this-does-not-do)).
- **Artifact exchange needs GitHub's storage rules.** Native image attachments cannot be deleted
  (revoking withdraws the reference only); draft-release assets need push access to read; issue
  artifacts are a GitHub preview, for issues only; owner-grant repositories refuse artifact
  writes ([limitations](../concepts/artifact-exchange.md#limitations)).
- **Local dispatch is not isolation.** `comforge dispatch` runs your signed-in agent as you, in
  the governed checkout, inside the agent's own permissions and the repository's hooks; isolate
  the host for unattended runs. Delivery without a person needs operator mode; macOS and Linux
  only; at most one active attempt per job on one machine, never exactly-once
  ([decision 0014](../decisions/0014-local-dispatch.md#consequences)).
- **The desktop application is a developer preview.** macOS on Apple silicon and Linux on x86-64
  only. Its macOS build is signed ad hoc and not notarized, so macOS asks before it opens it the
  first time; version 0.1.0's disk image does not open at all (a packaging defect: use a later
  version). It updates itself on macOS only, from the version after 0.1.0, and only from an
  archive signed with the project's own update key; Linux packages update by installing the newer
  one. The pictures of it on the website are its released window over synthetic data, not a
  recording of a run ([guide](../guides/dispatcher-desktop.md),
  [decision 0016](../decisions/0016-desktop-release-and-updates.md#consequences)).
- **The desktop window's recovery is not the same everywhere.** On macOS a page process that ended is
  noticed at once and a hanging one is ended and replaced. On Linux both are noticed only when the
  page in front of you does not answer, and it is then loaded again; that path has not been tried
  with a real failure on Linux ([report](../reports/studio-blank-window-001.md#limitations)).
- **Local dispatch recovery has edges it does not cross.** A launch whose process was never
  recorded, a live agent process, a remote branch or pull request that is not at the verified
  head, and a GitHub write that stays unknown all stay `uncertain` for the owner. An agent
  starts only after its process is recorded and released. If the dispatcher stalls in the moment between
  the last check of its lease and the release, that agent runs on until the next heartbeat (a third of the
  lease): recorded, alone, and with a result that is refused. On macOS and Linux it is started through
  `/bin/sh`, which sets `PWD` and `SHLVL` and may drop variables whose names are not identifiers. A usage limit,
  lost sign-in or outage is recognised from the client's wording, a heuristic: an unrecognised one
  is an ordinary failed exit. The isolation checks cannot see whether an account is really
  dedicated or how narrow the delivering credential is. It was run end to end against a real,
  disposable GitHub repository with real agents, but not on Windows (refused) and not with real
  provider errors (simulated). A whole job ran inside a locked-down container with a scripted
  stand-in agent; a real agent inside one needs its own supported sign-in, which was not
  available ([report](../reports/dispatch-001.md#real-end-to-end-delivery)).
- **Dispatch events are a projection of a bounded journal.** Delivery is at least once (consumers
  deduplicate by `id`); events a job no longer retains are not replayed to a target that was down
  longer than that. Remote reads go through a receiver you run and an MCP server over its store:
  the status resource is subscribable only over stdio by a 2025-era client; over stateless HTTP,
  and for 2026-07-28 clients, poll by cursor. A store has one writer process, and a reader sees
  what the dispatcher last delivered, never more. A dispatched agent cannot pull issue artifacts: it holds no GitHub
  credential and is given only the specification, a revision's review and the completion shape
  ([decision 0014](../decisions/0014-local-dispatch.md#amendment-events-for-chosen-consumers-and-what-an-agent-is-given)).
- **Releases are attended.** This repository's `release.yml` is the single publisher; every
  release needs an owner-signed authorization and an npm approval
  ([release governance](../contributing/release-governance.md)).

## Status and roadmap

Status labels: **published** (released on npm), **implemented** (on `main`, unreleased),
**experimental** (synthetic or rehearsal runs only), **planned**.

- **Implemented, unreleased:** documentation changes of every package (`release-intents/`);
  they reach npm with each package's next release.
- **Candidate:** `@comforge/mcp` 0.18.0. It adds requests a framework builds, host tools as tasks,
  the knowledge explorer View and public View entry points ([report](../reports/mcp-followup-001.md)).
  It is not merged or published.
- **Published:** `@comforge/mcp` 0.26.0 on the MCP TypeScript SDK v2 with protocol 2026-07-28,
  the Tasks extension and the MCP Apps review dashboard
  ([decision 0013](../decisions/0013-mcp-protocol-eras-and-stateless-http.md)).
- **Known gap:** the CLI's usage lines omit four accepted flags
  ([CLI reference](../reference/cli.md#known-gap)).
- **Experimental:** the benchmark library (`benchmarks/`) and the pre-registered end-to-end
  experiment ([e2e-001](../../benchmarks/experiments/e2e-001/README.md)): its compact
  41-run schedule has passed offline; no live run has been authorized or made.
- **Planned:** a live raw-GitHub comparison; per-client verification beyond registration; a
  worker-user isolation profile for live benchmark runs.
