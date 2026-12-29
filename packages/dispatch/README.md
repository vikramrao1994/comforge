<p align="center">
  <a href="https://github.com/vikramrao1994/comforge">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-dark.svg">
      <img alt="Comforge" src="https://github.com/vikramrao1994/comforge/raw/main/docs/assets/brand/comforge-logo-light.svg" height="40">
    </picture>
  </a>
</p>

# @comforge/dispatch

A local dispatcher for Comforge. It finds the specifications and revision requests you
authorized, runs your signed-in coding agent (Claude Code, Codex or OpenCode) in the governed
checkout, and verifies and delivers through the Comforge lifecycle. It runs on your machine with
your agents' own logins: no hosted service, no daemon, no network listener. It never merges.

[![npm](https://img.shields.io/npm/v/@comforge/dispatch?label=npm&color=1f2937)](https://www.npmjs.com/package/@comforge/dispatch)
[![License](https://img.shields.io/npm/l/@comforge/dispatch?color=1f2937)](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)

Part of [Comforge](https://github.com/vikramrao1994/comforge). Most people use it through
[`@comforge/cli`](https://www.npmjs.com/package/@comforge/cli) (`comforge dispatch …`), which loads
it as an optional peer. [Guide](https://github.com/vikramrao1994/comforge/blob/main/docs/guides/local-dispatch.md)
· [decision](https://github.com/vikramrao1994/comforge/blob/main/docs/decisions/0014-local-dispatch.md)

## Install

```sh
npm install --save-exact @comforge/cli @comforge/dispatch      # or: bun add --exact …
```

## With the CLI

```sh
comforge dispatch doctor                       # configuration, agents' versions and sign-in method
comforge dispatch scan --record                # queue eligible work; it waits for you
comforge dispatch authorize JOB --expect-digest HEX
comforge dispatch run --once                   # plan: the job it would take
comforge dispatch run --once --execute         # start → agent → verify → deliver (draft)
comforge dispatch watch --execute              # the same, in a foreground loop
comforge dispatch status                       # the queue; inspect JOB for one job
```

The configuration is a local file (`~/.config/comforge/dispatch.json`, mode 0600), off until
`enabled: true`; the [guide](https://github.com/vikramrao1994/comforge/blob/main/docs/guides/local-dispatch.md)
walks through it.

## What decides that a job runs

Only an owner authorization bound to the job's exact identity: repository name and numeric id,
ticket, issue and specification digest, plus the pull request, reviewed head and review digest for
a revision. Its scope also names the agents, launches, delivery and expiry. It comes from
`dispatch authorize` on your machine, or as an Ed25519-signed `comforge-dispatch-authorization/v1`
checked against the keys the dispatcher's owner pinned for the repository (`signers`), or,
without pins, the repository's committed owner-grant keys (`signAuthorization` from
`@comforge/dispatch/sign` signs one, on the owner's machine). Since 0.3.0 an authorization may
also bind its job id and the exact artifact inputs the agent is given, which the dispatcher
reads, verifies and stages read-only itself. Owner-signed `cancel`, `revoke` and `retry`
commands (`comforge-dispatch-command/v1`) act on one job and its authorization. Both travel as
issue comments read by the existing poll. A host prepares and signs them through its own signing
port with `@comforge/dispatch/control`, and since 0.4.0 may persist that preparation as a portable
`comforge-dispatch-prepared/v1` record, so an approval survives the host's restart without the
host reimplementing approval or signing. A label,
comment text, an advisory review or a published specification never authorizes anything. The
authorization and the work are checked again before the launch and before delivery, and
`deliver` keeps its own authorization.

Since 0.4.0 a repository may also pin **who** may publish a specification (`publishers`). A
specification digest is integrity only — it is unkeyed, so anyone who can open an issue in the
repository can publish a marker whose digest matches their own text. The dispatcher weighs the
account or app the tracker authenticated as the author against the owner's pinned policy at every
read of a specification, prefers immutable provider ids to renameable logins, and refuses a
candidate it cannot place (`publisher-untrusted`). Without a policy nothing is weighed, exactly as
before. An accepted publisher is still not an authorization.

Since 0.5.0 a repository may name the development credentials its agent is given
(`agentPolicy.secrets`): exactly those values go into the agent process's environment at each
launch, read fresh from the dispatcher's environment, an owner-only env file outside every
checkout, or the embedding host's `secretProvider`. An authorization approves the repository's
secret scope by digest and names, never values; a changed scope needs a new one. Control-plane
credentials (GitHub and publication tokens, Comforge's own variables, webhook secrets) are refused
by name, by alias and by value. This is passthrough, not a broker: the agent and everything it
runs can read the values. [Development credentials](https://github.com/vikramrao1994/comforge/blob/main/docs/guides/local-dispatch.md#give-the-agent-development-credentials)

Since 0.6.0 a request's detail sent to a host can be signed with a dispatcher Ed25519 key
(`interventionDetail.signingKeyFile`), and a host that passes the pinned public key to
`openInterventionDetail` refuses any detail that key did not sign: the seal alone keeps the text
confidential but does not show who wrote it. `doctor` and the launch preflight check what the
repository's verification needs before an agent runs, a retry after a verification or delivery
stop verifies and delivers again without a launch, and a refused delivery says its stage and code.
[Sign the details](https://github.com/vikramrao1994/comforge/blob/main/docs/guides/local-dispatch.md#sign-the-details)

## Job states

```mermaid
stateDiagram-v2
  accTitle: Dispatch job states
  accDescr: A job is discovered, waits for authorization, becomes ready, is claimed, prepared, run, verified and delivered. Any step can block or fail it; an ambiguous one makes it uncertain, which only owner recovery leaves. A newer identity supersedes a queued job.
  [*] --> discovered
  discovered --> awaiting_authorization
  awaiting_authorization --> ready: exact owner authorization
  ready --> claimed: compare-and-swap, fencing token
  claimed --> preparing: rechecked
  preparing --> running: governed checkout validated
  running --> verifying: agent exited 0
  verifying --> delivering: verify PASS at the new head
  verifying --> completed: delivery left to the owner
  delivering --> completed: published, read back
  running --> failed: exit, timeout
  preparing --> blocked: refusal
  running --> uncertain: lease lost, crash
  delivering --> uncertain: ambiguous write
  uncertain --> blocked: dispatch recover
  blocked --> ready: dispatch retry
  failed --> ready: dispatch retry
  ready --> superseded: new digest or head
```

An `uncertain` job is never run again by itself: `dispatch recover` reconciles the agent process
(pid and start time) and the lifecycle record first. A publication completes it only when the checkout
holds nothing newer than the published head; otherwise it is `blocked` with both heads. A command that
looked at a job which changed meanwhile writes nothing and says so.

## As a library

```ts
import {
  AgentRegistry,
  BUILT_IN_AGENTS,
  createDispatcher,
  createDispatchStore,
  defaultPaths,
  loadDispatchConfig,
  stateDirectoryOf,
  systemProcesses,
} from "@comforge/dispatch";

const config = loadDispatchConfig(defaultPaths(process.env).config);
const dispatcher = createDispatcher({
  config,
  store: createDispatchStore({ directory: stateDirectoryOf(config, process.env), clock: Date.now }),
  agents: new AgentRegistry(BUILT_IN_AGENTS),
  repositories: (key, entry) => myPorts(entry), // your TrackerPort and LifecyclePort
  processes: systemProcesses,
  clock: Date.now,
  env: process.env,
});
await dispatcher.scan({ record: true });
```

- **Ports.** `TrackerPort` (GitHub reads), `LifecyclePort` (start or revise, verify, deliver,
  status), `TriggerSource` (`githubPollSource`, `fixtureSource`, your own webhook or CI source),
  `EventSink` and `ProcessPort`. They carry typed identifiers only, never a command, path, URL or
  prompt.
- **Adapters.** `claudeCode`, `codex`, `opencode`, and any `AgentAdapter` your program registers
  (`new AgentRegistry([...BUILT_IN_AGENTS, yours])`), or `agentRegistryFor(config)` for the
  built-in ones plus the configuration's declared adapters. A built-in adapter is code; a
  declared one (`agents.adapters`, `comforge-dispatch-adapter/v1`) is a validated launch
  contract in the trusted local configuration, never code and never a shell. Each
  declares its capabilities (including when the repository's hooks run: `always`, `trusted-only`
  or `plugin`), its minimum verified version and how it reads the client's sign-in status without
  a credential; its own settings arrive as `agents.clients.ID.options`, which it validates.
- **Records.** `comforge-dispatch-job/v1`, `-candidate/v1`, `-authorization/v1`, `-event/v1`,
  `-enqueue/v1`, `-outcome/v1` and `-config/v1`. A field is only ever added, as optional; a change
  in meaning is a new version.

## Model, usage and a person's own terminal

From 0.9.0 an authorization can bind a launch `profile`: a model, an effort and per-response token
limits for its one agent, within `agents.clients.<id>.model` and `models`. It is checked again at the
launch. Each attempt keeps the usage its client reported, and `estimate` forecasts only from five or more
comparable launches.

`handoff` describes a held job for an agent a person starts, `takeover` gives them the checkout once no
process, lease or delivery is unresolved, and `giveBack` returns it. Until then nothing launches for the
job. The returned head is verified like any other
([guide](https://github.com/vikramrao1994/comforge/blob/main/docs/guides/local-dispatch.md#continue-a-held-job-in-your-own-terminal)).

## Recovery

Off unless `recovery.enabled`. With it, a job that stopped is classed (`failureClassOf`:
transient, repairable, provider-unavailable, permanent, security-sensitive, ambiguous) and given a
plan (`planRecovery`): another launch in the same checkout with a continuation prompt of typed
facts, a repeated verification, or a resumed delivery. An ambiguous delivery is resumed only after
the embedder's `LifecyclePort.remote` and `reconcileWrites` show the job's own work at its verified
head; an embedder without them keeps such a job `uncertain`. Every step counts against the
authorization's launches, `limits.maxAttempts`, `recovery.maxAutomatic` and
`recovery.giveUpAfterHours`, and waits out a capped, jittered backoff (`backoffMs`). A provider
refusal (`AgentAdapter.classifyFailure`) rests the agent; with `recovery.switchAgents` the job
continues on the next agent its authorization names. Nothing here resets, discards or commits
work, sends a write twice, ends a process or merges.

`dispatch watch` runs unattended and is refused unless `isolation.deployment` declares a dedicated
user or a container and `isolationReport` finds its checks hold.

## Events

`@comforge/dispatch/events` turns the jobs' journal into something a tool you choose can consume;
nothing it sends back authorizes or starts anything.

- `toCloudEvent(event)`: one journal event as CloudEvents 1.0, with a stable `id`
  (`<jobId>:<sequence>`) to deduplicate by, `io.comforge.dispatch.*.v1` types and identifiers only.
- `subscribe(source, handler, { cursor, checkpoint, filter, signal })`: cursor polling that
  checkpoints only after the handler returns, so a failing consumer resumes at the event it failed.
- `events.webhooks` in the configuration and `deliverWebhooks`: signed HTTPS delivery (Standard
  Webhooks headers) at least once, from a per-target cursor, with bounded backoff, no redirects and
  only the repositories a target lists. The secret comes from an environment variable no agent is
  given.
- `verifyWebhook({ body, headers, secret })` for a receiver: constant-time, over the exact raw
  body, refusing a stale timestamp.
- A heartbeat each cycle: `status().heartbeat` says when the dispatcher last ran and whether that is
  stale.

`CloudEventProducer` is the producer interface (`journalProducer(source)` over the journal), and
`parseDispatchEvent` is the one contract a consumer checks a delivery against.

`@comforge/dispatch/receiver` is the other end, for a receiver you run (for example to read the
dispatcher's state from a remote MCP server, `@comforge/mcp` `createStoreDispatch`):

- `createDispatchReceiver({ config, store, env })` answers deliveries (`nodeListener` adapts it to
  `node:http`): each sender has its own secret and repositories, every field is checked against the
  published contract, replays are stale or deduplicated, and 2xx follows an fsync.
- `openEventStore(dir, retention)` (one writer) and `openStoreReader(dir, …)` (any reader): per
  repository, bounded by count and age; jobs are projected with verification, publication and CI
  kept apart, and a reader behind retention is told the `gap`. A crash mid-write is repaired on
  open, and a damaged state file stops the writer rather than reuse sequence numbers.

## Limits

- macOS and Linux, on a local POSIX filesystem with hard links; Windows is refused.
- The checkout is not a sandbox: agents run as you, inside their own permissions and the
  repository's hooks. Isolate the host for unattended use.
- Unattended delivery needs the lifecycle's operator mode; with owner grants, it stops at verified
  work.
- At most one active attempt per job on one machine; exactly-once is not claimed.
- Development secrets (`agentPolicy.secrets`) are readable by the agent and everything it runs;
  exact values are masked in kept output, which cannot catch encoded or deliberate leakage.
- Recovery leaves for the owner what it cannot observe: a launch whose process was never recorded,
  a live process, a remote that is not at the verified head, a write that stays unknown. Provider
  refusals are recognised from the clients' wording, a heuristic.
- Tested runtimes: Node 22, 24 and 26 and Bun 1.4. Clients verified: Claude Code 2.1.276, Codex CLI
  0.175.0 and OpenCode 2.4.5.

## License

[Apache-2.0](https://github.com/vikramrao1994/comforge/blob/main/LICENSE)
