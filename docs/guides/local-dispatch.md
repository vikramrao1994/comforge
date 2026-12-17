# Run authorized work with a local agent dispatcher

Let a dispatcher on your own machine pick up the specifications and revision requests you
authorized. It runs your signed-in coding agent (Claude Code, Codex or OpenCode) in a governed
checkout and delivers a draft pull request for you to review. Use it when you want work to start
without opening an agent session for each issue. You still decide what runs, and you still merge.

```sh
npx comforge dispatch doctor     # what is missing before the first run; writes nothing
```

## Before you begin

- **Status.** `@comforge/dispatch` is not released yet. Until it is, it runs from a checkout of
  this repository, and `npm install @comforge/dispatch` fails. The outputs on this page come from
  a run of that candidate on a synthetic fixture: a fake GitHub and a stand-in agent.
- **Packages.** `@comforge/cli` with the optional `@comforge/dispatch` beside it, both exact
  versions (`npm install --save-dev --save-exact @comforge/cli @comforge/dispatch` once released).
- **Platform.** macOS or Linux, with Node 22.18+ or Bun 1.4+. The job ledger needs a local POSIX
  filesystem with hard links; Windows is refused.
- **A governed repository.** It needs a committed `comforge.config.json` with a `specification`
  section, so `start` can verify specifications (see [govern agent writes](govern-writes.md)).
  - **Delivery without a person** needs `security.authorization.mode: "operator"`. That is a
    repository-wide decision about who may make every governed GitHub write, not a dispatcher
    setting ([authorization](../security/authorization-and-trust.md)).
  - **In `owner-grant` mode** the dispatcher runs and verifies, then stops at delivery: `deliver`
    needs your grant, and the dispatcher never holds one.
- **An agent, signed in with its own login.** Run `claude`, `codex` or `opencode` once yourself and
  sign in.
  - The dispatcher checks the sign-in method without reading a credential. By default it accepts
    `claude.ai` for Claude Code and `chatgpt` for Codex, so an API-key sign-in is refused unless
    you list it in `acceptedAuthMethods`.
  - OpenCode's sign-in can only be listed together with its credentials, so the dispatcher never
    inspects it. Set `acceptUnverifiedAuth: true` for OpenCode to use it at all.
- **Costs and writes.** It reads GitHub with your configured credential, polling every five
  minutes by default. An agent run uses your agent subscription's quota. Writes stay local until
  `deliver`, which pushes the branch and opens one pull request.
- **Isolation.** The checkout is not a sandbox: the agent runs as you, inside its own permission
  system and Comforge's hooks. For unattended runs, use a separate user account, VM or container
  that holds only this repository and credentials it may use. The unattended loop is refused
  until you declare one ([keep it running](#keep-it-running)).

## 1. Write the configuration

The dispatcher reads one local file, `~/.config/comforge/dispatch.json`. It is never committed and
holds no secret. Neither it nor its directory may be writable by anyone but you (`chmod 600`
recommended). The dispatcher is off until the file says `enabled: true`.

```json [~/.config/comforge/dispatch.json]
{
  "schema": "comforge-dispatch-config/v1",
  "enabled": true,
  "sources": [{ "kind": "github-poll", "repositories": ["widgets"], "bootstrap": "preview" }],
  "repositories": {
    "widgets": { "repository": "acme/widgets", "repositoryId": 4242, "checkout": "/work/widgets" }
  },
  "agents": {
    "default": "claude-code",
    "allowed": ["claude-code"],
    "clients": { "claude-code": { "allowedTools": ["Read", "Edit", "Write", "Glob", "Grep", "Bash(git add:*)", "Bash(git commit:*)", "Bash(git status:*)", "Bash(comforge context:*)", "Bash(bun test:*)"] } }
  },
  "limits": { "globalConcurrent": 1, "perRepositoryConcurrent": 1, "attemptTimeoutSeconds": 7200 },
  "delivery": { "draft": true, "autoMerge": false }
}
```

- **`repositoryId`** is GitHub's numeric id (`gh api repos/acme/widgets --jq .id`). A renamed or
  look-alike repository is refused.
- **`checkout`** is your primary clone. Agents never work in it.
- **`bootstrap: "preview"`** means the first scan queues nothing, so an old backlog never starts
  by itself.
- **`allowedTools`** is what Claude Code may do without asking; everything else is denied, not
  asked. Add your own build and test commands (`Bash(bun test:*)` here). Unrestricted `Bash` is
  never the default.
- Every key is in the [configuration reference](../reference/cli.md#dispatch-configuration).
  Unknown keys are refused.

## 2. Check the setup

```sh
npx comforge dispatch doctor
```

```text [output]
comforge dispatch doctor: ok
  pass  enabled                  enabled
  pass  paused                   running
  pass  agent:claude-code        Claude Code 2.1.276 at …/claude, signed in; hooks: always
  warn  isolation                attended: watch is refused: isolation.deployment is "attended" (the default): set it to "dedicated-user" or "container" in the dispatch configuration. run --once is not affected
  pass  recovery                 off: a failed, blocked or uncertain job waits for retry or recover
  pass  repository:widgets       acme/widgets (4242)
```

`doctor` exits 1 when a check fails, so a start script can gate on it. A `warn` does not fail
it: `attended` is the default and is right for this guide's steps. A `fail` names its cause:

- `config`: there is no configuration file, or an unsafe one;
- `agent-auth-unaccepted`: an API-key sign-in;
- `agent-unsupported-version`: an older client;
- `agent-unavailable`: the client was not found, or was found inside a repository checkout.

## 3. Find the work

`scan --record` reads the configured repositories. With `bootstrap: "preview"`, the first
recording scan only sets the cursor and lists what exists, with the digest of each specification:

```sh
npx comforge dispatch scan --record
```

```text [output]
comforge dispatch scan: 1 item(s)
  bootstrap-preview  acme/widgets · ACME-101 issue 100 · job-e2d3e5b3b0627f5139a49a65ec45257d
    digest f0b7ce4120533184173a3be74f9c4e1fd62d7c4f5975493bd48de36711f8ac64
```

Later scans queue only what changed since the cursor: new or edited specifications, and pull
requests with a new review. Each one waits for you (`awaiting_authorization`).

A specification counts only while its issue body still matches its published digest. A pull
request counts when it is open, from this repository and belongs to an initiative, and its latest
verified review by a trusted reviewer asks for a revision of its current head. Labels and comment
text never queue anything.

## 4. Authorize one job

Read the specification, then approve exactly what you read. For a specification, that is its
digest; for a revision, the reviewed head (`--pr N --expect-head SHA`).

```sh
npx comforge dispatch authorize --repository acme/widgets --issue 100 --expect-digest f0b7ce4120533184173a3be74f9c4e1fd62d7c4f5975493bd48de36711f8ac64
```

```text [output]
comforge dispatch authorize
  jobId: job-e2d3e5b3b0627f5139a49a65ec45257d
  state: ready
  authorizationId: fc0a0929-af5f-4bc5-9c79-5158dacbee99
  expiresAt: 2030-03-18T17:46:40.000Z
```

- **Defaults.** The approval lasts 24 hours, allows a draft pull request, and covers
  `limits.maxAttempts` agent launches (2 by default, never more than 3). Change them with
  `--hours`, `--delivery none|draft|ready` and `--launches`.
- **Void.** An edited specification or a moved head makes the approval void.
- **Queued jobs.** For a job already in the queue, `dispatch inspect JOB` prints the full digest
  or head and the exact `authorize` command.

To authorize from somewhere else, sign an authorization with your owner key instead:

1. Trust the key on this machine: pin its public half under the repository's `signers` in the
   dispatcher's configuration (see [Control it from your own control plane](#control-it-from-your-own-control-plane)).
   Without pinned keys, the keys of the repository's committed
   `security.authorization.trustedKeys` (owner-grant mode) are used, as before; an operator-mode
   repository has none.
2. Sign on your own machine with `signAuthorization` from `@comforge/dispatch/sign`.
3. Either pass the file (`dispatch authorize JOB --grant authorization.json`), or set
   `authorization.issueComments: true` and post it on the specification issue in a `json` block
   under the marker `<!-- comforge-dispatch-authorization:v1 -->`. Every `scan --record` (and
   every `watch` cycle) reads the issues of jobs still waiting, so a comment posted after the job
   was queued is found on the next poll.

The signature is what counts, not who posted it, and each nonce is accepted once.

## 5. Run it

`run --once` plans: it names the job it would take and starts nothing.

```sh
npx comforge dispatch run --once
```

```text [output]
comforge dispatch run: nothing run (planned)
  ACME-101 · ready · job-e2d3e5b3b0627f5139a49a65ec45257d
  next: dispatch run --once --execute
```

`--execute` runs that job to a final state:

```sh
npx comforge dispatch run --once --execute
```

```text [output]
comforge dispatch run: ran
  ACME-101 · completed · job-e2d3e5b3b0627f5139a49a65ec45257d
```

The run goes through these steps in order:

1. The authorization and the issue are checked again.
2. The agent's version and sign-in are checked.
3. `start` creates the governed checkout.
4. The agent's settings in the checkout are compared with the base, and must be the same.
5. The agent runs there, headless. It holds no GitHub credential, so the dispatcher writes the
   verified specification (and, for a revision, the review) and the completion result's shape as
   files in the checkout's Git directory, where Git never tracks them; the prompt names them.
6. The dispatcher requires a new, clean, committed head, unchanged Git configuration and hooks,
   and unchanged agent settings.
7. `verify` runs your validation at that head.
8. The authorization is checked once more.
9. `deliver` opens a draft pull request with its completion record.

A step that fails stops the job with a reason. Nothing is retried by itself unless you turn
[recovery](#let-it-recover-by-itself) on.

## Verify the run

```sh
npx comforge dispatch inspect job-e2d3e5b3b0627f5139a49a65ec45257d
```

```text [output]
comforge dispatch · ACME-101 · COMPLETED
  job: job-e2d3e5b3b0627f5139a49a65ec45257d
  work: acme/widgets / issue 100 · initial
  specification digest: f0b7ce4120533184173a3be74f9c4e1fd62d7c4f5975493bd48de36711f8ac64
  authorization: local · draft delivery · launches 1/2 · expires 2030-03-18T17:46:40.000Z
  agent: claude-code · attempt 1 (exited) · exit {"code":0,"signal":null,"timedOut":false,"cancelled":false}
  lifecycle: ACME-101 · head 849239b2e7cd · PR 101
  next: people review the pull request; the dispatcher never merges
```

`COMPLETED` means the lifecycle recorded the publication: `comforge status ACME-101` shows the same
pull request. What the agent said about itself is kept as evidence, never as the result.
`dispatch status` lists every job with its state, reason and authorization.

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `doctor` fails `config` | no configuration file, or one others could write | write it (step 1); `chmod 600` the file, and keep its directory yours |
| `policy-denied` (exit 1), `reason: disabled` | `enabled` is not true | set `"enabled": true` |
| `scan --record` lists `bootstrap-preview` and queues nothing | the first scan with `bootstrap: "preview"` | authorize the item by name (step 4) |
| `doctor` says `agent-auth-missing` under a scheduler, but `claude auth status` works in your terminal | the scheduler starts without `USER` and `LOGNAME`, which Claude Code's macOS keychain lookup needs | set them in the unit (`Environment=USER=you LOGNAME=you`, or launchd's `EnvironmentVariables`) |
| job `blocked`, `agent-blocked` | the agent stopped and said why (often a denied tool) | `dispatch inspect` shows its summary; add the tool to `allowedTools`, then `dispatch retry JOB --execute` |
| job `blocked`, `delivery-refused` | `deliver` needs an owner grant (owner-grant mode) | deliver it yourself: `comforge deliver ACME-101 --title … --result … --grant …` |
| job `blocked`, `no-change` | the agent committed nothing | read `dispatch inspect`; `dispatch retry JOB --execute` once the cause is fixed |
| job `blocked`, `completion-invalid` | the work passed `verify`, but the agent's completion result did not follow the repository's contract; `reasonDetail.fields` names the fields | with recovery on and a launch left, one more launch fixes it; otherwise `dispatch retry JOB --execute` |
| job `blocked`, `verify-failed` with `problem: trailer` | a commit's last paragraph does not hold the `Ticket:` trailer (often prose and trailers in one paragraph) | with recovery on and a launch left, one more launch rewords it; otherwise reword the commit in the checkout and `dispatch retry JOB --execute` |
| `status` shows `heartbeat.stale: true` | no `run` or `watch` cycle within `events.staleAfterSeconds` | check that `watch` is running (its scheduler, `dispatch doctor`) |
| a webhook target shows `failures` and a `nextAttemptAt` | the receiver answered other than 2xx, redirected, or was unreachable | fix the receiver; delivery resumes at the event that failed, or run `dispatch events --deliver --execute` |
| job `blocked`, `agent-settings-changed` or `checkout-tampered` | the checkout's agent settings differ from the base, or the agent changed Git configuration or hooks | inspect the checkout; nothing was verified or delivered |
| job `superseded`, `specification-changed` or `head-moved` | the work changed after you authorized it | authorize the new job |
| job `uncertain` | a dispatcher stopped mid-run, or a delivery's outcome is unknown | with recovery on, read `dispatch inspect` first: it says whether the dispatcher is still reconciling or stopped, and why. Then `dispatch recover JOB` (plan), then `--execute`; for a delivery, `comforge recover ACME-101` first; if its process was never recorded, confirm none runs (look for `COMFORGE_DISPATCH_JOB` in its environment) and pass `--confirm` |
| job `uncertain`, `remote-diverged` | the branch or pull request on GitHub is not at the head this job verified | someone else moved it, or it is not this job's. Look at the branch; nothing was pushed over it |
| job `uncertain`, `writes-unresolved` | a GitHub write's answer was lost and no copy was found | `comforge recover ACME-101 --execute --abandon`, then `dispatch recover JOB --execute --confirm` and `dispatch retry JOB --execute`: the delivery resumes at the verified head, without another agent launch. Or set `recovery.abandonUnfoundWrites` |
| job `failed`, `agent-usage-limit`, `agent-auth-lost` or `agent-provider-outage` | the agent's provider refused | with recovery on it waits out the cooldown; sign in again if needed, then `dispatch retry JOB --execute` asks the agent again at once |
| `recovery: … nothing automatic: stopped by max-attempts` | the launches ran out | raise `limits.maxAttempts` (at most 5) or authorize again; an authorization covers at most 3 launches |
| `watch` exits 1, `isolation-unsupported` | no unattended deployment is declared, or its checks failed | `dispatch doctor` names each problem ([keep it running](#keep-it-running)) |
| `dispatch adapter … --register` is refused | the file is in a Git work tree, others can write it, or the id is already allowed | keep the definition beside the dispatch configuration, `chmod 600`, and remove the id from `agents.allowed` before replacing it |
| the hook refuses `comforge dispatch authorize` in an agent session | `dispatch-control`: steering the dispatcher is yours | run it in your own terminal |

Command errors and their exit codes are in [errors](../reference/errors.md). Job reasons are in the
[CLI reference](../reference/cli.md#job-reasons).

## Let it recover by itself

By default a job that stops waits for you. With `"recovery": { "enabled": true }` the dispatcher
repairs what it can observe completely, inside the launches you already authorized:

- a timeout, a failed exit or a GitHub read that failed is tried again after a backoff;
- no commit, a dirty tree or a failing `verify` gets one more agent launch in the same checkout.
  The work so far stays: nothing is reset, discarded or committed by the dispatcher, and the agent
  is told only typed facts (which launch this is, the heads, whether the tree is dirty);
- a usage limit, a lost sign-in or an outage rests that agent; the job waits, or with
  `"switchAgents": true` continues on the next agent its authorization names (`authorize
  --client claude-code,codex`);
- a delivery whose outcome is unknown is read back first: the branch and pull request on GitHub
  must be the job's own at the head that passed `verify`. Then the lifecycle's own delivery resumes
  where it stopped. A branch someone moved, or a write that stays unknown, is left for you.

```text [output]
comforge dispatch · ACME-101 · FAILED (verify-failed)
  job: job-39e8d51093e7deeff6d5ecc07f6418f9
  work: acme/widgets / issue 12 · initial
  authorization: local · draft delivery · launches 1/2 · expires 2026-12-16T10:00:00.000Z
  agent: claude-code · attempt 1 (exited) · exit {"code":0,"signal":null,"timedOut":false,"cancelled":false}
  lifecycle: ACME-101 · head 222222222222 · PR - · checkpoint agent-exited
  recovery: repairable · starts an agent again in the same checkout at 2026-12-15T10:01:00.000Z (0 automatic step(s) so far)
  next: nothing: the dispatcher starts an agent again in the same checkout at 2026-12-15T10:01:00.000Z. To stop it: comforge dispatch cancel job-39e8d51093e7deeff6d5ecc07f6418f9
```

It stops at every budget: your authorization's launches and expiry, `limits.maxAttempts`,
`recovery.maxAutomatic` steps and `recovery.giveUpAfterHours`. `dispatch doctor` prints the
effective figures. `dispatch pause` or `dispatch cancel JOB` stops it at once, also across a
restart. A changed specification, a refused delivery, changed agent settings or Git configuration
are never retried. The classes and keys are in the
[recovery reference](../reference/cli.md#dispatch-recovery).

## Add another client

A client that is not built in is described as data, a declared adapter, in your dispatch
configuration. It is a launch contract, never code, and never read from a repository:

```json [~/.config/comforge/relay-adapter.json]
{
  "schema": "comforge-dispatch-adapter/v1",
  "title": "Relay",
  "command": "relay",
  "minVersion": "3.0.0",
  "prompt": "stdin",
  "args": ["--out", "{outcome-file}"],
  "outcome": "file",
  "hooks": "plugin"
}
```

```sh
npx comforge dispatch adapter relay --register ~/.config/comforge/relay-adapter.json            # plan
npx comforge dispatch adapter relay --register ~/.config/comforge/relay-adapter.json --execute
```

Registering allows nothing. Read the launch line it prints, then make it usable yourself: set
`agents.clients.relay` to `{ "executable": "/absolute/path/relay", "acceptUnverifiedAuth": true }`,
add `"relay"` to `agents.allowed`, and run `dispatch doctor`. A definition is refused when it names
a shell or an interpreter, or carries a flag that looks like a permission bypass. That list is a
net, not a proof about an unknown client: what the client may do is still its own permission
system, and you are the one who read its arguments.

## Keep it running

`dispatch watch --execute` repeats scan and run in the foreground; it has no daemon and no network
listener. Press Ctrl-C once to let running jobs finish, twice to cancel them; a cancelled job stays
retriable.

`watch` runs without you, so it is refused until the configuration declares where it runs:
`"isolation": { "deployment": "dedicated-user" }` or `"container"`. An agent with a shell runs as
the dispatcher's operating-system user and can read what that user can, whatever the hooks say. So:

- **`dedicated-user`**: an account used for nothing else. Checked: it is not root, and its home
  holds no other credentials (SSH keys, cloud, registry, Git, container or cluster credentials).
- **`container`**: a Linux container. Checked: a container marker, no other credentials in its
  home, no Docker socket. Not available on macOS or Windows.
- **Not checked, and yours to get right**: that nothing else uses the account or container, and
  that the GitHub credential it delivers with is limited to this repository's contents and pull
  requests.

To keep it running, let your system's scheduler start it:

```ini [~/.config/systemd/user/comforge-dispatch.service]
[Unit]
Description=Comforge dispatcher

[Service]
WorkingDirectory=/work/widgets
Environment=USER=%u LOGNAME=%u
ExecStart=/work/widgets/node_modules/.bin/comforge dispatch watch --execute
Restart=on-failure
# A refusal (isolation, configuration) is not a crash: do not restart into it.
RestartPreventExitStatus=1 2
KillSignal=SIGTERM
# Longer than limits.attemptTimeoutSeconds, so a stop lets a running agent finish.
TimeoutStopSec=7500

[Install]
WantedBy=default.target
```

On macOS, a `launchd` agent with the same program, `EnvironmentVariables` and `KeepAlive` does the
same. `dispatch pause` stops new work, and `resume` restarts it.

In a container, give the dispatcher its own GitHub credential by environment variable and mount
nothing else of yours. These are the options a whole job was delivered with (uid 1000, read-only
root, no Docker socket, no credential store in the home):

```sh
docker run --rm --user 1000:1000 --read-only \
  --tmpfs /run/agent-home:rw,exec,uid=1000,gid=1000 --tmpfs /tmp:rw,exec \
  --cap-drop ALL --security-opt no-new-privileges \
  -e HOME=/run/agent-home -e WIDGETS_GITHUB_TOKEN \
  your-image comforge dispatch watch --execute
```

The agent is not given the dispatcher's credential (only the variables in `passEnv` reach it), so
it cannot push or read the remote itself. It still needs its own sign-in: a supported headless
mechanism such as `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or `codex login` inside the
container. Never copy a credential file from your own home into the image.

## Feed it from another system

Another tool, such as n8n or a CI job, can queue an item but never authorize one. It passes the CLI
a typed request on stdin, or in a file with `--request FILE`; anything else in the request is
refused:

```sh
echo '{"schema":"comforge-dispatch-enqueue/v1","repository":"acme/widgets","kind":"initial","issue":100}' \
  | npx comforge dispatch enqueue --json
```

A dashboard reads status from `dispatch events --since CURSOR --json`: versioned events that carry
identifiers only, never a prompt, output or path. Set `events.mode: "local-jsonl"` to also append
them to a file.

## Send events to your own tools

The dispatcher can tell a tool you choose what happened: a job blocked, an agent switched, a pull
request published. Each event is a CloudEvents 1.0 envelope, so no particular service is assumed,
and nothing a tool sends back authorizes or starts anything.

To send them to a webhook, for example an n8n workflow that posts to Slack or ntfy, add a target
and keep its secret in the dispatcher's environment, never in the file:

```json [~/.config/comforge/dispatch.json (excerpt)]
{
  "events": {
    "webhooks": [
      {
        "id": "n8n",
        "url": "https://n8n.example.com/webhook/comforge",
        "secretEnv": "COMFORGE_WEBHOOK_SECRET",
        "repositories": ["acme/widgets"],
        "types": ["io.comforge.dispatch.job.transitioned.v1"],
        "heartbeatSeconds": 600
      }
    ]
  }
}
```

```sh
npx comforge dispatch events --deliver             # the plan: each target, its secret, what is pending
npx comforge dispatch events --deliver --execute   # send now; run and watch also send after each cycle
```

- **Delivery** is at least once: a target that is down is retried with a growing wait, and a
  restarted dispatcher resumes where it stopped. Deduplicate by the event `id`.
- **Verify** each request before you act on it: the signature covers the exact raw body, and a
  stale timestamp is refused. Answer 2xx only once the event is stored.

```ts
import { verifyWebhook } from "@comforge/dispatch/events";

const v = verifyWebhook({ body: rawBody, headers: request.headers, secret: process.env.COMFORGE_WEBHOOK_SECRET ?? "" });
if (!v.ok) return new Response(null, { status: 401 });
// v.id: skip it if you have seen it; otherwise store the event, then answer 204.
```

- **Without a webhook**, poll by cursor: `dispatch events --since CURSOR --format cloudevents --json`
  from a script, or `subscribe` from `@comforge/dispatch/events` in your own program, which
  checkpoints only after your handler returns.
- **Is it running?** `dispatch status` shows the last cycle's heartbeat and calls the dispatcher
  `stale` past `events.staleAfterSeconds` (15 minutes by default); with `heartbeatSeconds`, a
  webhook also receives a heartbeat event.

## See it from somewhere else

To check on the dispatcher from a phone, a dashboard or an agent on another machine, let it send
its events out to a receiver you run, and point an MCP server at the receiver's store. Nothing
connects to your machine: the dispatcher only sends, and the MCP server only reads the store.

1. Describe who may send what, in the receiver's configuration. Each sender has its own secret
   and the repositories it may report:

   ```json [receiver.json]
   {
     "schema": "comforge-dispatch-receiver/v1",
     "sources": [
       { "id": "my-laptop", "secretEnv": "LAPTOP_WEBHOOK_SECRET", "repositories": ["acme/widgets"] }
     ]
   }
   ```

   The secret is a random value of at least 16 bytes (for example
   `openssl rand -base64 32`). The receiver reads it from `LAPTOP_WEBHOOK_SECRET`, the
   dispatcher from the variable its target names: the names may differ, the value may not.

2. Run the receiver where your MCP server can read its store. It speaks plain HTTP on this
   machine only; put an HTTPS proxy in front of it (the dispatcher sends to `https` URLs, and
   to `http` only on the same machine):

   ```js [receiver.mjs]
   import { createServer } from "node:http";
   import { createDispatchReceiver, nodeListener, openEventStore, readReceiverConfig } from "@comforge/dispatch/receiver";

   const config = readReceiverConfig("receiver.json");
   const receiver = createDispatchReceiver({ config, store: openEventStore("store", config.retention), env: process.env });
   if (receiver.unusableSources.length > 0) console.error("no usable secret for:", receiver.unusableSources);
   createServer(nodeListener(receiver)).listen(8787, "127.0.0.1", () => console.log("receiver on 8787"));
   ```

   `receiver.stats()` counts what it stored and refused, by reason.

3. Send the events there, in the dispatcher's configuration:

   ```json [~/.config/comforge/dispatch.json (excerpt)]
   {
     "events": {
       "webhooks": [
         {
           "id": "monitor",
           "url": "https://hooks.example.com/comforge",
           "secretEnv": "COMFORGE_MONITOR_SECRET",
           "repositories": ["acme/widgets"],
           "heartbeatSeconds": 300
         }
       ]
     }
   }
   ```

   Leave `types` out: a job's attempts and CI results are their own event types. A target's
   cursor is its own, so a new receiver gets a new target `id`, or it starts where the old one
   stopped and never receives the history.

4. Serve the store over MCP, read-only. With the stdio server, in a clone of the repository (or
   with `--repository DIR`): `comforge-mcp --dispatch-store store --dispatch-receiver
   receiver.json`. Remotely, mount `createHttpHandler` with your own authentication and
   `dispatch: await createStoreDispatch({ directory: "store", configFile: "receiver.json" })`
   ([a complete handler](../reference/mcp.md#dispatch-monitoring)).

Then ask your MCP client. The repository is named by its id, the lowercased repository name:
`comforge_dispatch_status` with `{ "repository": "widgets" }` says whether the dispatcher is
alive (`fresh`, `stale` or `never`) and what its jobs are doing; `comforge_dispatch_events` pages
what happened since your last `nextCursor`. A job's `verification`, `published` and `ci` are
separate: a published pull request is not a passing one. A declared repository is served from
the start, so an idle dispatcher shows up by its heartbeat alone.

- **Tenants** are kept apart twice: the receiver refuses an event for a repository its sender was
  not given, and the MCP server answers a principal only for the repositories it may use.
- **Retention** is bounded per repository: 5,000 events by default (up to a tenth more between
  trims) and 30 days, applied whenever an event or heartbeat arrives and when the receiver
  starts. A cursor that fell behind is answered with `gap`; one past everything the store
  holds (a replaced store) with `ahead`.
- **Offline receiver**: the dispatcher keeps working and retries with a growing wait (30 seconds,
  doubling, at most an hour). Once the receiver is back, everything still in the dispatcher's
  journal arrives, at least once and stored once; events a long outage outlived (a job keeps its
  last 100) do not.
- **A refused event**: one the receiver will never accept (409, 413 or 422: a contract or
  identity refusal) is passed over and counted in `dispatch status` (`rejected`, `lastRejected`),
  so it cannot block the rest. A 401 or 403 says the configuration is wrong (secret, repositories)
  and is retried until you fix it.

## Control it from your own control plane

An owner can approve one exact job, or cancel, revoke or retry it, from a hosted control plane
or an MCP host, without opening a port on this machine. The host signs, posts the signature as an
issue comment, and the dispatcher finds it on the poll it already makes. The comment is only a
carrier: the dispatcher verifies every signature against keys you pinned here, binds it to the
job as it reads it now, and accepts each nonce once.

1. Pin the keys this machine trusts, per repository, and turn on reading them from comments:

   ```json [~/.config/comforge/dispatch.json (excerpt)]
   {
     "repositories": {
       "widgets": {
         "repository": "acme/widgets",
         "repositoryId": 4242,
         "checkout": "/work/widgets",
         "signers": {
           "keys": [{ "keyId": "0123456789abcdef", "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n" }]
         }
       }
     },
     "authorization": { "issueComments": true, "commands": true }
   }
   ```

   - `keyId` must be the id of `publicKeyPem` (`keyIdFor` from `@comforge/core`), or the
     configuration is refused.
   - Pinned keys replace the repository's owner-grant keys. Add `"lifecycleKeys": true` to
     `signers` only if you want both.
   - A key id that names two different keys refuses every signature. List a lost or rotated key
     under `authorization.revokedKeys`.

2. The host prepares exactly what the owner approves with `@comforge/dispatch/control`:
   `prepareAuthorization` or `prepareCommand`, then `signThrough` with a signing port the host
   owns. The private key never leaves the port. `controlComment` gives the comment body and an
   idempotency id. An MCP host can compose all of this with `createDispatchControl` from
   `@comforge/mcp` (see below).

3. The dispatcher's next `scan --record` reports what it did with each signed comment it read,
   under `controls`: `applied`, `refused` (with a reason) or `no-op`.

The commands are `comforge-dispatch-command/v1`, each naming one job and the authorization it acts
on, valid for at most 24 hours:

| Command | What it does | What it does not do |
|---|---|---|
| `cancel` | Cancels a queued job; asks a running one to stop (its process tree is ended, then the job is `cancelled`). | Undo a pull request already opened. |
| `revoke` | Withdraws that authorization: nothing more is launched, retried or delivered under it, and a ready job waits again. | Interrupt an agent already running (that is `cancel`); its delivery is refused at the recheck before it. |
| `retry` | Puts a blocked or failed job back in the queue, as `dispatch retry` does. | Add a launch: it is refused once the authorization's launches are spent. |

### Hand the agent its input files

An authorization can name the exact files the agent is given, each by artifact id, size and
SHA-256 (`inputs`, published with `comforge artifacts attach --purpose input` on the specification
issue, or on the pull request of a revision).

- **Who reads them.** Before the launch, the dispatcher reads each one with its own credential
  through the verified artifact read (untrusted, revoked, expired and altered artifacts are
  refused), hashes it again, and compares every field with the authorization. The agent never
  reads GitHub.
- **Where they go.** The files are written read-only into a fresh directory for that attempt,
  next to an `inputs.json` manifest. The prompt names the manifest as untrusted data. The
  directory is removed when the attempt ends, and anything a crash left behind is removed before
  the next one.
- **What is refused.** Path separators, links, traversal, names a desktop or a shell would run,
  credentials in the bytes, and more than 16 files or 64 MiB. Archives are never unpacked.
- **What blocks.** A missing, changed or revoked *required* input blocks the job before any
  launch is spent (`input-missing`, `input-changed`, `input-revoked`, `input-unsafe`,
  `input-unavailable`). An optional one is listed as missing in the manifest.

Read-only mode bits are not isolation. An agent running as your user can change them, and can
read anything you can. Keeping other repositories and users out is the job of
`isolation.deployment` (a dedicated user or a container).

### Compose it in an MCP host

`createDispatchControl(host)` from `@comforge/mcp` gives a host three calls:

- `prepare`: validates a request and returns the exact payload and digest.
- `submit`: signs and publishes. Signing happens only after the host's own `approve` returns that
  same digest, and only if the dispatcher's pinned keys verify the signature. Publication is one
  `issue.comment` through the host's `@comforge/github` writer, so a repeat is answered from the
  writer's ledger, not posted twice.
- `inspect`: reads the signed comments on an issue and checks them. It returns no key material.

The host supplies the principal check (`admit`, on every call), the owner's approval channel, the
signer and the writer. No tool is registered for it: a model's tool call can neither approve nor
sign. Each answer names its stage (`prepared`, `refused`, `approval-denied`, `published` or
`publication-uncertain`) and never claims the job ran. Whether it ran is in the dispatcher's own
events (`comforge_dispatch_job`).

### What to expect

- **Latency.** A comment takes effect on the next poll (`pollIntervalSeconds`, 300 by default).
  An offline dispatcher acts when it is back, if the signature has not expired by then.
- **Ambiguous writes.** If the host's write is uncertain, reconcile it with the writer before
  posting again. Posting the same envelope twice changes nothing: its nonce is spent once.
- **No exactly-once.** A command is recorded on its job and applied once per job, also after a
  restart. A cancel cannot undo a side effect that already happened; the job's events say what
  actually did.
- **Who can authorize.** A compromised signer can authorize anything within the bounds of the
  dispatch configuration. Keep the signing key off the dispatcher's machine and out of agents,
  and revoke its key id here if it is lost.

## Next steps

- Every command, configuration key and job reason: [CLI reference, local dispatch](../reference/cli.md#local-dispatch).
- Why it works this way, and what it does not protect against: [decision 0014](../decisions/0014-local-dispatch.md).
- The library, adapters and event schema: [`@comforge/dispatch`](../../packages/dispatch/README.md).
