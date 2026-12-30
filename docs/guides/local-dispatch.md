# Run authorized work with a local agent dispatcher

Let a dispatcher on your own machine pick up the specifications and revision requests you
authorized. It runs your signed-in coding agent (Claude Code, Codex or OpenCode) in a governed
checkout and delivers a draft pull request for you to review. Use it when you want work to start
without opening an agent session for each issue. You still decide what runs, and you still merge.

```sh
npx comforge dispatch doctor     # what is missing before the first run; writes nothing
```

## Before you begin

- **Status.** Published: `@comforge/dispatch` 0.10.0 with `@comforge/cli` 0.31.0. The outputs on
  this page come from a run on a synthetic fixture: a fake GitHub and a stand-in agent.
- **Packages.** `@comforge/cli` with the optional `@comforge/dispatch` beside it, both exact
  versions (`npm install --save-dev --save-exact @comforge/cli @comforge/dispatch`).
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
    "clients": { "claude-code": { "allowedTools": ["Read", "Edit", "Write", "Glob", "Grep", "Bash(git add *)", "Bash(git commit *)", "Bash(git status *)", "Bash(comforge context *)", "Bash(bun test *)"] } }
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
  asked. Add your own build and test commands (`Bash(bun test *)` here). Unrestricted `Bash` is
  never the default.
- **Write a rule with a space before `*`.** `Bash(bun run test *)` allows `bun run test` with any
  arguments. A script whose name has a colon needs its own rule:
  `Bash(bun run test:affected *)`. The older `Bash(bun run test:*)` form never allows
  `bun run test:affected`, and under `dontAsk` the agent is denied without a prompt. `doctor`
  warns about each `:*` rule it finds.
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
- `agent-unavailable`: the client was not found, or was found inside a repository checkout;
- `verification:<repository>:security-engine`: the repository's `verification.security` needs
  `@comforge/validation`, and it is not installed next to the CLI the dispatcher runs. Install it
  with the CLI. Until then every launch is refused before it starts (`verify-unavailable`, check
  `verification`), instead of after a whole agent run;
- `detail-signing:<target>`: the request-detail signing key cannot be used
  ([sign the details](#sign-the-details)).

Two warnings are worth acting on: `allowed-tools:<client>` names allow rules in the `:*` form, and
`detail-signing:<target>` says a host's request details are not signed.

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
| job `blocked`, `delivery-refused` | the lifecycle refused the delivery before it wrote anything: `reasonDetail` names the `stage` and `code`. Often `deliver` needs an owner grant (owner-grant mode) | fix what the code names, then `dispatch retry JOB --execute`: the verified head is delivered again without another launch. Or deliver it yourself: `comforge deliver ACME-101 --title … --result … --grant …` |
| job `blocked`, `verify-unavailable` | verification could not run (for one, `@comforge/validation` is missing next to the CLI); the agent's work is kept | fix it (`dispatch doctor` names it), then `dispatch retry JOB --execute`: the same head is verified again and no launch is spent (the retry's plan says `step: verify`, `spendsLaunch: false`) |
| job `blocked`, `authorization-exhausted` after a refused retry | the authorization has no launch left: the job needs a new grant, whatever it waited for before | authorize again (step 4). The job's reason and its last event say so, so a host shows the right next step |
| job `blocked`, `no-change` | the agent committed nothing | read `dispatch inspect`; `dispatch retry JOB --execute` once the cause is fixed |
| job `blocked`, `completion-invalid` | the work passed `verify`, but the agent's completion result did not follow the repository's contract; `reasonDetail.fields` names the fields (and `stage`, when the contract refused it during the delivery) | with recovery on and a launch left, one more launch fixes it; otherwise `dispatch retry JOB --execute` |
| job `blocked`, `verify-failed` with `problem: trailer` | a commit's last paragraph does not hold the `Ticket:` trailer (often prose and trailers in one paragraph) | with recovery on and a launch left, one more launch rewords it; otherwise reword the commit in the checkout and `dispatch retry JOB --execute` |
| `status` shows `heartbeat.stale: true` | no `run` or `watch` cycle within `events.staleAfterSeconds` | check that `watch` is running (its scheduler, `dispatch doctor`) |
| a webhook target shows `failures` and a `nextAttemptAt` | the receiver answered other than 2xx, redirected, or was unreachable | fix the receiver; delivery resumes at the event that failed, or run `dispatch events --deliver --execute` |
| job `blocked`, `agent-settings-changed` or `checkout-tampered` | the checkout's agent settings differ from the base, or the agent changed Git configuration or hooks. Every changed or untracked file under `.claude`, `.codex`, `.opencode`, `opencode.json*` and `.mcp.json` counts; an ignored file under `.claude` counts only if Claude Code reads it (settings, `CLAUDE.md`, agents, commands, skills, hooks, output styles, rules, plugins) | inspect the checkout; nothing was verified or delivered. If the repository's own hooks or tools wrote the file, make them write elsewhere or ignore it in `.gitignore`: they can tell a dispatched run by `COMFORGE_DISPATCH_JOB` in their environment |
| `dispatch run --write` (or `retry`, `answer`, `cancel`) is refused | those write with `--execute` | use `--execute`. `dispatch authorize` takes either flag: it records the grant when run |
| job `superseded`, `specification-changed` or `head-moved` | the work changed after you authorized it | authorize the new job |
| you update to dispatch 0.10.0, or go back from it | the two write a running agent's start time in different forms, and an older one takes an agent that a newer one started for ended | first stop every dispatcher that uses the ledger, and let no agent run |
| job `uncertain` | a dispatcher stopped mid-run, or a delivery's outcome is unknown | with recovery on, read `dispatch inspect` first: it says whether the dispatcher is still reconciling or stopped, and why. Then `dispatch recover JOB` (plan), then `--execute`; for a delivery, `comforge recover ACME-101` first; if its process was never recorded, confirm none runs (look for `COMFORGE_DISPATCH_JOB` in its environment) and pass `--confirm` |
| job `blocked`, `recovered`, with `newerWork` | the first delivery was published, and the checkout has other work that nobody checked (`head` beside `publishedHead`, or `uncommitted`) | look at the checkout. `dispatch retry JOB --execute` goes on with the job, with another agent if the last one was cut off; or put the checkout back to the published head and use `dispatch reconcile`; or `dispatch cancel JOB` |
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
- a completion result its contract refuses (its shape, or from dispatch 0.8.0 its consistency and
  content: completed with a failing gate, a gate without its reason, an @mention outside code) is
  `completion-invalid`: one launch is spent to redo the result, and the agent is told only which
  fields to change. The same result is never sent again as it was;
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

From CLI 0.28.0 the heartbeat names its writer: `dispatch status --json` reports
`heartbeat.runtime` (process id, a per-run instance, `run` or `watch`, a digest of the host, and
the revision of the configuration it loaded). A writer that has exited, or a `watch` that stopped,
is stale however recent its last beat; one on another host keeps its age as before
(`process: "unknown"`). Compare `configRevision` with the SHA-256 of your configuration file: a
difference means the running dispatcher still uses an earlier one, until it restarts.

A configuration saved while `watch` runs (CLI 0.28.0) is taken on at the next moment no job runs,
when every change is reloadable: limits, retention, delivery, recovery, `enabled`, revocations, and
each repository's command policy, research tools, test-first mode, follow-up and cleanup. Anything
else (a repository's identity or checkout, secrets, MCP servers, agents' executables, signing keys,
sources, events, isolation, the state directory) keeps the running configuration: the heartbeat
lists those paths (`heartbeat.runtime.restartRequired`) until you restart it. A running job keeps
the configuration it started with.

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
docker run --rm --init --user 1000:1000 --read-only \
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

## Pin who may publish a specification

A specification digest is integrity, not provenance. It says the issue's title and body still hash
to the digest its marker records — nothing about who wrote them. The digest is unkeyed, so anyone
who can open an issue in the repository can publish a marker whose digest matches their own text,
and the dispatcher would read it as a verified specification. From dispatch 0.4.0 you pin which
accounts or apps a published specification is accepted from, per repository:

```json [~/.config/comforge/dispatch.json (excerpt)]
{
  "repositories": {
    "widgets": {
      "repository": "acme/widgets",
      "repositoryId": 4242,
      "checkout": "/work/widgets",
      "publishers": { "mode": "enforce", "accountIds": [1001], "appIds": [77] }
    }
  }
}
```

- **Pin ids, not names.** `accountIds` is GitHub's immutable numeric account id
  (`gh api users/alice --jq .id`); `appIds` is the numeric id of an app a specification is
  published through (`performed_via_github_app`). A login is renameable and, once released,
  reusable, so `logins` and `appSlugs` are weighed only with `"allowLogins": true` and are
  reported as a weak match. Pinning a login beside ids refuses an account whose login matches and
  whose id does not: a same-name, different-identity account never inherits the pinned one's trust.
- **Apps and bots are separate.** A person publishing *through* an app is reported as
  `delegated-app` and matches on whichever of the two you pinned. Pinning only the app does not
  also trust everyone who can drive it, and pinning only the person does not trust the app.
- **Nothing in the repository can add a publisher.** The policy is read here and nowhere else:
  not from the base branch, a task branch, an issue, a comment, an artifact or an agent.
- **Where it is enforced.** Every read of a specification: discovery, when a candidate is bound,
  and at every recheck before a launch, a retry or a delivery. A publisher revoked after an
  approval stops the launch. A refused candidate is `publisher-untrusted`, with the exact
  provenance reason in its detail, and it is never retried automatically.
- **Fail closed.** With `"mode": "enforce"` and no identity to weigh — a tracker that reports
  none — the candidate is refused rather than accepted on the digest alone.
- **Migration.** Without `publishers`, nothing changes: no publisher is weighed, exactly as before
  0.4.0. Start with `"mode": "observe"`, which computes the same verdict, refuses nothing, and
  reports each refusal's reason in `dispatch scan`, so you can see which ids to pin before you
  enforce. `"mode": "disabled"` weighs nothing even with ids pinned. An enforcing policy that pins
  nothing is refused by the configuration itself.
- **Revocation.** `revokedAccountIds`, `revokedAppIds` and `revokedLogins` refuse an identity
  wherever it is pinned; a revocation always wins.

An accepted publisher is still not an authorization. The owner's signed authorization, the exact
issue, head, review digest, artifact binding and launch budget are all still required.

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
           "keys": [{ "keyId": "<the key's id>", "publicKeyPem": "-----BEGIN PUBLIC KEY-----\n<base64>\n-----END PUBLIC KEY-----\n" }]
         }
       }
     },
     "authorization": { "issueComments": true, "commands": true }
   }
   ```

   - `keyId` is the id of `publicKeyPem`, as `keyIdFor` from `@comforge/core` computes it. A wrong
     id is refused, and the error names the right one. In JSON, the PEM's line breaks are `\n`.
   - Pinned keys replace the repository's owner-grant keys. Add `"lifecycleKeys": true` to
     `signers` only if you want both.
   - A key id that names two different keys refuses every signature. List a lost or rotated key
     under `authorization.revokedKeys`, then restart the dispatcher (`watch` reads its
     configuration once, at start).
   - An agent runs as the dispatcher's operating-system user, which can edit a file that user
     owns. Make the file owned by root and not writable by group or others (`sudo chown
     root:wheel` or `root:root`, `chmod 644`). The dispatcher accepts that, and an agent cannot
     change the keys.
   - Run one dispatcher per repository and key: nonces and command history are kept per state
     directory, so two dispatchers would each accept the same grant.

2. The host prepares exactly what the owner approves with `@comforge/dispatch/control`, signs it
   through a signing port it owns, and posts the comment. The private key never leaves the port:

   ```ts [host.ts]
   import { controlComment, inputFromManifest, jobIdOf, prepareAuthorization, SCHEMAS, signThrough, validateEnvelope } from "@comforge/dispatch/control";
   import { randomBytes, randomUUID } from "node:crypto";

   const jobId = jobIdOf({ repositoryId: 4242, ticket: "ACME-101", issue: 100, specDigest });
   const { authorization, payloadDigest } = prepareAuthorization({
     schema: SCHEMAS.authorization,
     authorizationId: randomUUID(),
     nonce: randomBytes(16).toString("hex"),
     repository: "acme/widgets",
     repositoryId: 4242,
     ticket: "ACME-101",
     issue: 100,
     specDigest,
     kind: "initial",
     jobId,
     agents: ["claude-code"],
     maxLaunches: 1,
     delivery: "draft",
     issuedAt: new Date().toISOString(),
     expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString(),
     inputs: [inputFromManifest(briefManifest, { required: true })],
     // dispatch 0.7.0+: each named agent's effective policy digest, from `dispatch prepare JOB`
     // (or `policy` in `dispatch inspect JOB`). Without it the grant is refused (`policy-unbound`).
     policy: { "claude-code": inspected.policy["claude-code"] },
   });
   // Show the owner `authorization` and `payloadDigest`; on approval, sign through your port.
   const envelope = await signThrough(authorization, signingPort, signerPublicKeyPem);
   const check = validateEnvelope(envelope, pinnedKeys, new Date());
   if (!check.ok) throw new Error(check.reason);
   const { body, operationId } = controlComment(envelope); // post `body` on issue 100, once
   ```

   - `specDigest` is the specification digest `dispatch scan` and `dispatch inspect` print;
     `jobIdOf` gives the job id they print.
   - With the MCP dispatch control (`createDispatchControl`), pass the dispatcher's own grant as
     `prepared` in an `authorize` request (@comforge/mcp 0.23.0+): it is signed unchanged once it
     is checked to bind exactly the job asked for.
   - Where an approval stands is in each job of `dispatch status` (dispatch 0.8.0): `approval`
     is `pending`, `rejected` (with the reason), `deferred`, `accepted`, `picked-up`, `expired`,
     `reapproval-required` or `closed`. A signed grant posted on the issue is none of these until
     the dispatcher reads it.
   - Rather than assembling the grant yourself, let the dispatcher derive it (CLI 0.28.0):
     `npx comforge dispatch prepare JOB [--client ID] [--hours N] [--launches N] [--delivery MODE]`
     prints `payload` (the exact unsigned grant: the job's binding and id, each agent's policy
     digest, the secret scope by names, a fresh nonce and expiry), its `payloadDigest`, `review`
     (each agent's commands, MCP servers, research tools, test-first mode and value names, the
     follow-up budget and the declared checks' readiness) and the `configRevision` it came from.
     Show `review` to the owner, sign `payload` unchanged, and post or apply the envelope. It
     records nothing: a grant prepared before the repository's policy changes is refused
     (`policy-changed`); prepare it again.
   - `payloadDigest` is the SHA-256 of the exact bytes that are signed: what the owner approves.
     The envelope's `envelopeDigest` (what `validateEnvelope` returns) is another hash: the
     dispatcher's replay identity of the whole envelope.
   - `operationId` is stable per envelope. A host that lost the answer of its write finds its
     comment by it, instead of posting another.
   - A malformed payload is refused with `authorization-invalid` or `command-invalid`, and its
     failing fields as `path: message`.
   - A repository that passes [development credentials](#give-the-agent-development-credentials)
     takes only a grant naming its secret scope: add `secrets: { scope, names }` as the job's
     `secrets` shows them in `status --json`, so the owner sees the names before signing.

3. Each `dispatch scan` (and each `watch` cycle) reports what its poll did with the signed
   comments it read, under `controls`:

   | Outcome | Means |
   |---|---|
   | `applied` | the grant is attached, or the command took effect |
   | `requested` | a cancel of a running or uncertain job: it is stopped at its next check |
   | `refused` | with a reason (below); nothing changed |
   | `no-op` | a cancel of a job already finished |
   | `deferred` | not decided yet; read again on the next poll |

   Reasons besides the job reasons: `no-trusted-key`, `key-ambiguous` (no key here can verify
   anything), `comments-unreadable`, `keys-unreadable`, `recheck-failed`, `journal-full`
   (deferred), `commands-disabled`, `cancel-requested` (a retry over a pending cancel). A cancel
   that came after the delivery had started is logged on the job as `too-late`.

The commands are `comforge-dispatch-command/v1`, each naming one job:

| Command | What it does | What it does not do |
|---|---|---|
| `cancel` | Cancels a queued job, authorized or not; asks a running one to stop (its process tree is ended, then the job is `cancelled`). | Undo a delivery already under way: the job completes and the cancel is logged `too-late`. |
| `revoke` | Withdraws the authorization it names, even one the dispatcher has not seen yet: nothing is launched, retried or delivered under it, and a ready job waits again. | Interrupt an agent already running (that is `cancel`); its delivery is refused at the recheck before it. |
| `retry` | Puts a blocked or failed job back in the queue, as `dispatch retry` does, under the authorization it names, which the job must carry. | Add a launch, or pass over a pending cancel. |

- **Cancel and revoke are timeless.** They only narrow what may happen, so they are verified
  whenever they are read and are never refused for being late. A revoke read after its own
  expiry still revokes. A retry lives at most 24 hours.
- **Order.** On each issue the poll settles cancels and revokes first, then grants, then
  retries. A grant is never accepted ahead of a revoke posted for it.
- **Once, for good.** A command is reserved on its job before anything is spent, and leaves that
  journal only in the write that applies it. It is applied once, also across crashes, restarts
  and concurrent pollers, even if its comment is deleted. Settled grants and commands are
  recorded on their nonce and never accepted again.

### Hand the agent its input files

An authorization can name the exact files the agent is given, each by artifact id, size and
SHA-256 (`inputs`, published with `comforge artifacts attach --purpose input` on the specification
issue, or on the pull request of a revision). `inputFromManifest` builds one from an artifact's
manifest.

- **Who reads them.** Before the launch, the dispatcher reads each one with its own credential
  through the verified artifact read (untrusted, revoked, expired and altered artifacts are
  refused), hashes it again, and compares every field with the authorization.
- **Names and types.** A name is letters, digits, `.`, `_` and `-`, starts with a letter or digit,
  is at most 128 characters, and has one of these extensions: `md`, `markdown`, `txt`, `text`,
  `json`, `jsonl`, `yaml`, `yml`, `toml`, `csv`, `tsv`, `log`, `diff`, `patch`, `png`, `jpg`,
  `jpeg`, `gif`, `webp`, `pdf`. What the bytes are (as the artifact exchange sniffs them) must
  agree with the extension. Archives, scripts, programs and pages are never staged.
- **Limits.** At most 16 files, 25 MiB each and 64 MiB in all.
- **Credentials.** A file that looks like it holds a credential (common token formats, private
  keys, also in UTF-16) is refused. This is a heuristic: a credential inside compressed data (a
  PDF stream, an office document) or encoded (base64) is not found.
- **Where they go.** The files are written read-only into a fresh directory for that attempt,
  next to an `inputs.json` manifest. The prompt names the manifest as untrusted data and no
  longer points the agent at GitHub for its inputs. Everything the dispatcher wrote for the
  attempt is removed when it ends; leftovers of a crash are removed before the next staging in
  that checkout. A cleanup that fails is recorded on the job.
- **What blocks.** A missing, changed or revoked *required* input blocks the job before any
  launch is spent (`input-missing`, `input-changed`, `input-revoked`, `input-unsafe`,
  `input-unavailable`). An optional one is listed as missing in the manifest.
- **A job with inputs runs alone.** While it is active no other job starts, and it does not
  start beside another one, so another job's agent cannot read its files.

What this does not give you:

- **Separate users.** Every agent runs as the dispatcher's operating-system user, and read-only
  mode bits are not isolation: an agent can change them, read anything that user can, and on
  Linux read the dispatcher's environment through `/proc`. Running jobs one at a time keeps
  concurrent jobs apart. Isolating one job from another for real takes a user or a container per
  job.
- **A credential-free agent in attended mode.** An agent there runs as you, with your `gh` login
  and keychain. The dispatcher hands it no credential, but nothing stops it using yours. Use
  `isolation.deployment` `dedicated-user` or `container` for unattended work.

### Compose it in an MCP host

`createDispatchControl(host)` from `@comforge/mcp` gives a host five calls:

- `prepare`: validates a request and returns the exact payload and its `payloadDigest`, and the
  portable record of that preparation (`prepared`).
- `restore`: reads one persisted record back and verifies it. Reads only.
- `submit`: signs and publishes. It takes back only a payload `prepare` issued to the same
  principal within the hour, or the record of that same preparation. Signing happens only after
  the host's `approve` returns that digest and an approver who is not the requester. The
  dispatcher's pinned keys must verify the signature. Publication is one `issue.comment` through
  the host's `@comforge/github` writer, so a repeat is answered from the writer's ledger, not
  posted twice.
- `reconcile`: settles a publication whose answer was lost.
- `inspect`: reads the signed comments on an issue and checks them. It returns no key material.

The host supplies the repositories it serves (with their numeric ids), the principal check
(`admit`, on every call), the owner's approval channel, the signer, its copy of the dispatcher's
keys and the writer. No tool is registered for it: a model's tool call can neither approve nor
sign. Each answer names its stage (`prepared`, `restored`, `refused`, `approval-denied`,
`expired`, `stale`, `claimed`, `published`, `publication-unverified` or `publication-uncertain`)
and never claims the job ran. Whether it ran is in the dispatcher's own events
(`comforge_dispatch_job`).

### Let an approval survive a restart

An approval is a person's, so preparing a request and approving it are minutes apart. By default a
prepared request lives in that process only and a restart loses every pending approval. Supply a
`prepared` store and the host can read the request back afterwards and submit it as if nothing had
stopped:

```ts [host.ts (excerpt)]
const control = await createDispatchControl({
  ...hostHooks,
  prepared: () => ({
    async put({ requestId, recordDigest, expiresAt, record }) {
      db.query("insert into prepared values (?, ?, ?, ?, 0)").run(requestId, recordDigest, expiresAt, JSON.stringify(record));
    },
    async get(requestId) {
      const row = db.query("select record, recordDigest from prepared where requestId = ?").get(requestId);
      return row ? { record: JSON.parse(row.record), recordDigest: row.recordDigest } : null;
    },
    // One transaction, one winner: the only thing keeping two hosts from publishing twice.
    async claim(requestId) {
      return db.query("update prepared set claimed = 1 where requestId = ? and claimed = 0").run(requestId).changes === 1;
    },
    async forget(requestId) {
      db.query("delete from prepared where requestId = ?").run(requestId);
    },
  }),
});

const prepared = await control.prepare(principal, "widgets", request);
// … the process restarts; the owner is still deciding …
const again = await control.restore(principal, "widgets", { requestId: prepared.prepared.requestId });
if (again.stage === "restored") await control.submit(principal, "widgets", { requestId: again.prepared.requestId });
```

- **A record is the request, never the approval.** It carries no owner decision, no signature, no
  key id and no credential, and restoring one asks the owner again, signs through your port again
  and publishes through your writer again. Nothing is skipped and nothing is renewed: `expiresAt`
  is the preparation's, so a record that has outlived it is `expired`, not refreshed.
- **A record is untrusted input on the way back in.** Every read checks its schema and version,
  its digest against its own bytes, the payload's digest re-derived from the payload, that the
  record and its payload agree about repository, issue, job and revision, and the expiry. A
  payload edited in your store is `stale`, not signed as the approved one. A record of another
  schema or version is refused, never partly read.
- **It is bound to its requester.** A record names the principal that prepared it, so another
  principal — admitted or not — can neither read it back nor submit it.
- **Your store is the authority.** Once you supply one, a record is always read back from it by
  its own request id, even when the caller also hands the bytes in, so a record your host never
  prepared (or has already forgotten) is `not-prepared` rather than published. Only a host with no
  store is answered from the record it passes, where that record is its own copy by construction.
- **What you must guarantee.** Keep records where only your host writes them (its own
  authenticated row or trusted store), never where a caller or a model can put one: a digest says
  only that the bytes are self-consistent, not who wrote them. Make `claim` a real
  compare-and-set, so it returns true at most once per record across processes and hosts. `forget`
  a record once it is published, refused or expired. Never add a token or a key to one.
- **Duplicates and lost answers.** A second submit of a claimed record is `claimed`: nothing is
  approved, signed or published. A publication whose answer was lost is still settled by
  `reconcile`, which reads GitHub — never by submitting again. Nothing here claims exactly-once
  delivery of an external effect.
- **SQLite is an illustration.** The library needs no database, no network service and no key: any
  durable store with a transaction will do, and the ephemeral default stays available.

### What to expect

- **Latency.** A comment takes effect on the poll that reads its issue. One poll reads at most
  25 issues of open jobs, taking turns, so with `n` such issues a comment is read within
  `ceil(n / 25)` polls of `pollIntervalSeconds` (300 by default). New jobs' issues go first.
- **Offline.** A dispatcher that was offline acts when it is back. Cancels and revokes still
  count. A grant or a retry that expired in the meantime is refused.
- **Flooding.** Each job reads its whole thread once, then only what changed. A thread with more
  comments than one listing returns (1,000 by default) cannot be read the first time. Its jobs
  report `comments-unreadable`, and you cancel or revoke locally (`dispatch cancel`,
  `authorization.revoked`).
- **Ambiguous writes.** If the host's write is uncertain, reconcile it before posting again.
  Posting the same envelope twice changes nothing: its nonce is spent once.
- **Who can authorize.** A compromised signer can authorize anything within the bounds of the
  dispatch configuration. Keep the signing key off the dispatcher's machine and out of agents,
  and revoke its key id here if it is lost.

## Run it attended, without a loop of your own

From dispatch 0.4.0 you do not write a shell loop around `run --once`. Two supported ways:

```sh
npx comforge dispatch run --once --scan --execute     # one cycle: scan, apply controls, run one job
npx comforge dispatch watch --execute --attended      # the loop, while you sit at this terminal
```

- `run --once --scan` scans (recording, with the control poll) before it chooses the job, so an
  approval you published is observed and applied in the same command.
- `watch --attended` is for the `attended` deployment only, and only from a terminal you are at:
  stdin and stdout must be a terminal (`attended-not-interactive` otherwise), and closing that
  terminal (SIGHUP) drains the loop like a first Ctrl-C. It never relaxes a `dedicated-user` or
  `container` deployment whose checks fail.
- **What it is not.** The agent still runs as your operating-system user and can read what you
  can. Attended mode is a convenience for a trusted operator, not isolation from a hostile agent.
  A terminal multiplexer (tmux, screen) counts as a terminal: detaching it is not leaving.
- While an agent runs, the heartbeat and webhook delivery keep going on their own timer (a third
  of `events.staleAfterSeconds`, at most 30 seconds), so a long run is visible mid-run. The
  heartbeat says the dispatcher made progress recently or is sleeping between cycles on purpose:
  a loop stuck on a hung read stops it and goes stale, and a dead process never looks alive.

One state directory per repository: two dispatchers with different state directories would each
spend the same signed authorization, so the second is refused (`repository-owned-elsewhere`)
before it records anything. The registry is per account (`$XDG_STATE_HOME/comforge/dispatch-owners`):
it does not see another account or machine, and the dispatcher makes no exactly-once claim across
them. To move a repository to another state directory, stop the old dispatcher and delete the
repository's entry there.

### One authorization at a time

A job carries one effective authorization. A second one (local or signed) is refused with
`authorization-conflict` while the first can still launch: unspent, unexpired, unrevoked, bound to
the job's current work. Budgets are never merged. To narrow or replace it on purpose:

```sh
npx comforge dispatch authorize job-4c29d9… --grant narrower.json --replace
```

The `authorized` event records which authorization was replaced. `status` names the effective one
(`authorization.source`, `authorizationId`, `keyId`) and the budget (`launches.used`, `authorized`,
`remaining`, never more than `limits.maxAttempts` still allows). A grant whose budget is spent,
expired or revoked never blocks a new one.

### Approve work that was already published

With `bootstrap: "preview"`, the first scan of a repository queues none of its existing backlog.
An owner-signed approval posted on one of those issues still counts: the first scan reads each
backlog issue's thread (with `authorization.issueComments`), queues the item whose authorization
verifies for exactly it (key, repository, ticket, issue, digest, expiry, agents, unspent nonce),
and applies it after the thread's cancels and revokes. Everything else in the backlog stays
unqueued.

## Keep the agent inside its checkout

Before a launch is spent, the governed checkout is walked (installed packages included, up to
200,000 entries) for links that resolve outside it. A linked `.env` (or any link into the primary
checkout or your home directory) blocks the job as `checkout-unsafe`, with only the link's name in
the job. Nothing is read from the file. `dispatch doctor` warns when the primary checkout holds
`.env` files, by name, so you fix a checkout setup that links them before the first job.

What this check is not:

- **Copies and hard links.** A setup step that copies a secret file into the checkout cannot be
  told apart from a committed file. Do not provision secrets into a governed checkout.
- **A sandbox.** Command and hook allowlists are checks inside the agent client. They are not an
  operating-system boundary and do not confine the network. Use a `container` or `dedicated-user`
  deployment for that.

If your checkout setup links `.env` from the primary checkout today, change it to write a
placeholder (or nothing) and give secrets to the processes that need them outside the agent's
checkout. The dispatcher refuses the link until then.

## Clean up after you merge

The dispatcher's job is complete when its pull request is published. From dispatch 0.4.0 it can
also observe your merge and run the lifecycle's own `cleanup`, per repository, if you ask:

```json [~/.config/comforge/dispatch.json (excerpt)]
{
  "repositories": {
    "widgets": {
      "repository": "acme/widgets",
      "repositoryId": 4242,
      "checkout": "/work/widgets",
      "cleanup": { "mode": "execute" }
    }
  }
}
```

| `mode` | After your merge |
|---|---|
| absent | nothing is watched |
| `manual` (default when the section is present) | the merge is observed and recorded; nothing is removed (`awaiting-authorization`, `cleanup-manual`) |
| `plan` | the lifecycle's exact steps are recorded (`eligible`); nothing runs |
| `execute` | the lifecycle's `cleanup` runs those steps, with its own checks and authorization |

- **What it may remove.** Only what the dispatcher made: its checkout, the initiative's local
  branch, and the lifecycle's own "cleaned" mark. Deleting the remote branch needs
  `"remoteBranch": true` here and the repository's own `cleanup.deleteRemoteBranch` and
  `branches:delete` capability. Fast-forwarding the primary checkout and the repository's `after`
  commands need `"primary": true`. Any other step waits for you (`step-not-allowed`). The cleanup
  that runs is bound to the steps approved: the lifecycle refuses anything else before a step runs.
- **What stops it.** A pull request closed without a merge (`skipped`, `closed-unmerged`); merged
  at another head than the one published (`blocked`, `head-changed`); a revision of the pull
  request still running (`revision-active`); the lifecycle refusing (a dirty checkout, a grant it
  needs). An adopted pull request's branch is never deleted.
- **What it never does.** Merge, approve, or rewrite a delivery. The job stays `completed`; the
  cleanup is its own record (`status` shows `cleanup.state`), so a failed cleanup never turns a
  delivered job into a failed one. A failure is retried at most five times.
- **How long.** A delivered pull request is watched for `watchDays` (14 by default), never longer
  than `retention.days`. Waiting states are re-read at most every five minutes.

Whatever the mode, the merge enters the lifecycle's own timeline as observed (verified by the
lifecycle: merged at the published head and on the base), so a merge left for you is not missing
from it. Recording it removes nothing.

To clean up by hand instead: `npx comforge cleanup <PR> --execute`.

## Follow up after delivery

From dispatch 0.7.0 a delivered pull request can be followed: its checks are read and classified,
and, within a budget you approve with the job, a failed check or a trusted review's request can
start a corrective round on the same pull request without asking you again for each round.

Allow it per repository. This permits rounds there; it authorizes none:

```json [~/.config/comforge/dispatch.json (excerpt)]
{
  "repositories": {
    "widgets": {
      "repository": "acme/widgets",
      "repositoryId": 4242,
      "checkout": "/work/widgets",
      "followUp": {
        "ci": "correct",
        "reviews": "authorized",
        "requiredChecks": ["test", "lint"]
      }
    }
  }
}
```

| Setting | Values | Effect |
|---|---|---|
| `ci` | `off` (default), `observe`, `correct` | `observe` reads the delivered head's checks for `watchHours` (48); `correct` also lets a budget start a correction |
| `reviews` | `manual` (default), `authorized` | `authorized` lets a budget run a trusted review's revision instead of waiting for your approval |
| `requiredChecks` | check names | the checks that must pass; without them a head is never called ready |
| `rounds`, `hours` | 2, 72 | what an approval offers; the budget you approve is what counts |

Then approve the job with a budget:

```sh
npx comforge dispatch authorize job-… --expect-digest <hex> \
  --follow-up ci,reviews --follow-up-rounds 2 --follow-up-hours 72 --follow-up-reviewers alice
```

What happens after the delivery:

1. **The head's checks are classified.** Check runs and commit statuses of exactly the delivered
   head: `pending`, `passing`, `failing` (a test or a build failed), `infrastructure` (cancelled,
   timed out, an error status) or `unknown` (an action required, only skipped checks). Only
   `failing` is corrected. `status` shows the verdict, whether it is complete, and the failing
   names.
2. **One round per head.** A failing head, or a trusted review by a reviewer the budget names, queues
   a revision job of the same pull request. It is counted against the budget first, then
   authorized from it: the same agents, policy, secrets and delivery, bound to that head and that
   evidence, expiring with the budget. A second event for the same head starts nothing.
3. **The round runs like any revision.** The agent gets the failing checks by name (`ci.json`, data
   only, no logs) or the review, works in the initiative's checkout, and is verified and delivered
   to the same pull request. Its new head is followed in turn, while the budget lasts.

What stops a round, and what you see:

| Situation | Outcome |
|---|---|
| no budget, or the budget does not cover CI or reviews | reported only (`ci-failing`, `follow-up-skipped`) |
| cancelled, timed out, error status, action required, only skipped checks | `ci-infrastructure` or `ci-unknown`: nothing is corrected |
| you stopped the rounds (`dispatch follow-up JOB --stop`) | no new round; a queued round does not launch (`authorization-revoked`) |
| rounds or launches spent; budget expired | `follow-up-exhausted`, `follow-up-expired`: a further correction needs your approval |
| root grant revoked or replaced; signed or local authorization turned off | no round, and a queued one does not launch |
| policy or secret scope changed since you approved | `follow-up-skipped` (`policy-changed`, `secrets-unapproved`) |
| the pull request moved to another head, closed or merged | the round's own checks refuse it (`head-moved`, `pull-request-closed`) |
| a review by a reviewer the budget does not name, or any plain comment | nothing: the review waits for your own approval as before |

Resume rounds you stopped with `dispatch follow-up JOB --resume`; it never extends an expired or
spent budget. Nothing in a round merges, approves, force-pushes, changes CI configuration, weakens
a test, or adds a secret or a permission. A signing host puts the budget in the grant's `followUp`
beside its `policy` (the MCP dispatch control from 0.22.0).

### Prove it on a throwaway repository

The tests run every step against a fixture. To see a full cycle on GitHub, use a repository you
can delete, a development credential with spending limits, and nothing you mind losing:

1. Configure it with `followUp: { "ci": "correct", "reviews": "authorized", "requiredChecks":
   [<your test check>] }` and a trusted reviewer in its committed `review` section.
2. Publish a specification whose obvious implementation fails one test, approve it with
   `--follow-up ci,reviews --follow-up-rounds 2`, and run `dispatch watch --execute --attended`.
3. Watch `dispatch status`: the delivered job's `ci` turns `failing`, a round is queued
   (`follow-up-queued`), runs, and its new head's checks turn `passing`.
4. Publish a trusted review asking for a change at that head (`comforge review publish`); a second
   round runs and delivers.
5. Merge on GitHub yourself, then `npx comforge cleanup <PR> --execute`.

## Lifecycle events

The dispatcher's events describe its jobs. The lifecycle keeps its own record of every
initiative: start, each verification, delivery, publication, completion, writes, the observed
merge and cleanup. From dispatch 0.4.0 that record is projected as CloudEvents
(`io.comforge.lifecycle.recorded.v1`), initiatives you ran by hand included:

```sh
npx comforge dispatch events --lifecycle --limit 50
```

- **Read, deliver, receive.** A webhook target with `"lifecycle": true` is sent them beside the
  journal's events, and a receiver source with `"lifecycle": true` accepts them under the same
  repository scope and identity pins. Both are off by default, so an older receiver is never sent
  the type. A receiver that refuses them holds the stream (with backoff) rather than draining it.
- **Identity and order.** An event's id is derived from the repository, initiative, attempt and
  the record entry it comes from, so it never changes across restarts. Events are ordered by time,
  then by the step's place in the lifecycle. There is no total order across producers.
- **Completeness.** Events come only from what the lifecycle recorded: an action taken outside it
  (a merge, a deleted branch) appears once the lifecycle observed it (`origin:
  "observed-external"`). Refusals write no lifecycle state, so they are not lifecycle events. A
  fact the record holds no time for (a record written before `startedAt` existed) is left out.
- **What is in one.** Identifiers and closed codes only: no free text, prompt, log, URL or host
  path.
- **How far back.** A fact older than the retention (`retention.days`) is not sent. Each target
  keeps at most 20,000 delivered ids; when older ones are dropped, the floor rises to the newest
  dropped time (`floorAt` in its delivery state, kept across restarts), so nothing at or below it
  is sent again.
- **Gaps are reported, not hidden.** A fact that becomes readable only after the floor passed it
  (a repository unreadable for a while) is not sent. It is counted as a late arrival
  (`lateBelowFloor`, with `lastGapAt`, under the target's `lifecycle` in `status`). The local
  record stays authoritative: reconcile that window from `dispatch events --lifecycle`. Delivery
  is at least once with deduplication by id, never exactly once.
- **Refused actions.** A lifecycle action that was refused or failed (start, verify, deliver,
  cleanup, recover and the rest, by hand or by the dispatcher) leaves a bounded audit record beside
  the initiative's, never in it: the command, the error code, the outcome, when and how often.
  `dispatch events --lifecycle-refusals` reads them as `io.comforge.lifecycle.refused.v1`, sent to
  targets with `"lifecycleRefusals": true` and accepted by receiver sources that opt in the same
  way. They say an action was turned down, never that anything happened. An unknown initiative and
  a usage error leave nothing. Each kind is sent once: its `count` is as of that first send, so read
  the audit itself (`--lifecycle-refusals`, or `comforge status`) for the current count. A reader
  that pages by cursor can miss a refusal recorded a moment late by another process; delivery to a
  target cannot, because it tracks delivered ids.
- **Every stream in `status`.** Each webhook target lists the streams it takes (`lifecycle`,
  `lifecycle-refusals`, `intervention-detail`) with their own failures, next attempt, floor and
  gaps. Within one pass each stream gets its share of the budget, so one backlog does not hold up
  the others.

## Give each repository its own agent policy

By default an agent runs under its client's global settings (`agents.clients.<id>`), the same in
every repository. From dispatch 0.4.0 a repository can carry its own policy, and in `enforce`
mode that policy is the whole of what the agent gets:

```json [~/.config/comforge/dispatch.json (excerpt)]
{
  "repositories": {
    "widgets": {
      "repository": "acme/widgets",
      "repositoryId": 4242,
      "checkout": "/work/widgets",
      "agentPolicy": {
        "mode": "enforce",
        "commands": ["bun test", "bun run lint"],
        "mcp": {
          "knowledge": {
            "command": "/usr/local/bin/comforge-mcp",
            "args": ["--profile", "read-only", "--repository", "{checkout}"],
            "tools": ["comforge_knowledge_search", "comforge_knowledge_get"],
            "readOnly": true
          }
        },
        "path": ["/opt/homebrew/bin"],
        "requires": ["bun"]
      }
    }
  }
}
```

- **Commands.** Plain words, matched as a prefix (`bun test` allows `bun test --watch`). No shell
  syntax: a rule cannot hide a second command. A script with a colon in its name is a command of
  its own: `bun run test` does not allow `bun run test:affected`, so list both. Claude Code is
  given each as `Bash(<words>)` and `Bash(<words> *)`. The Git and Comforge commands every job needs are
  always allowed. Nothing in `agents.clients.<id>.allowedTools` is added.
- **MCP.** Only the servers listed, started from that program with those arguments (`{checkout}` is
  the governed checkout). The checkout's own `.mcp.json` and your user-level servers are not
  loaded. By default a server is `proxied`: the dispatcher's own MCP proxy starts it and admits
  only the `tools` you list, from the server's own inventory. It never admits one the server marks
  destructive, or one whose input schema differs from its `pins` (a SHA-256 of the schema), and it
  refuses every other call, resource, prompt and server-to-client request before it reaches
  either side. What the server says about itself never grants anything. The server runs in a
  private directory outside any checkout, with only the variables you name (`env`) and a small
  base. An argument that is a relative path is refused. What still reaches the agent from the
  server: its notifications, its `initialize` instructions and the descriptions of admitted tools.
  That is untrusted text and grants nothing, but it can try to steer the agent like any other text
  it reads. A server started as is
  must say `"mode": "declared"`: `readOnly` and `tools` are then only your word, and `dispatch
  policy` shows it as unverified.
- **Variables and PATH.** Only `env` here, besides the dispatcher's small base set; secret-looking
  names are refused (name development keys in `secrets` instead). PATH is `path` here, plus the client's own directory and the system
  directories (`/usr/local/bin`, `/opt/homebrew/bin`, `/usr/bin`, `/bin`, `/usr/sbin`, `/sbin`).
- **Settings.** User and local settings files are not loaded, so they cannot widen the list. The
  repository's committed `.claude/settings.json` still applies (its hooks run), and a launch is
  refused (`policy-widened`) if it allows more than the policy, holds any key besides `hooks`,
  `permissions` and `$schema` (helper commands and plugins change what runs), or cannot be
  read. An `env` key is refused too, and named in `reasonDetail.envKeys`, unless it only picks a
  model, a token budget or telemetry: `CLAUDE_CODE_SUBAGENT_MODEL`, `ANTHROPIC_MODEL`,
  `ANTHROPIC_SMALL_FAST_MODEL`, `ANTHROPIC_DEFAULT_OPUS_MODEL`, `ANTHROPIC_DEFAULT_SONNET_MODEL`,
  `ANTHROPIC_DEFAULT_HAIKU_MODEL`, `CLAUDE_CODE_MAX_OUTPUT_TOKENS`, `MAX_THINKING_TOKENS`,
  `DISABLE_TELEMETRY`, `DISABLE_ERROR_REPORTING`, `DISABLE_AUTOUPDATER`, `DISABLE_COST_WARNINGS`
  and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`. The agent may not edit `.claude/` or `.mcp.json`
  during the run.

- **Research tools** (dispatch 0.7.0+). `"research": { "webSearch": true, "webFetch": false }`
  gives the client its own web search tool, its URL-reading tool, or neither. Absent, the policy
  says nothing about them, and Claude Code's enforced allowlist leaves both out, as before. This
  is a tool permission, not a network boundary: an allowed command, a script or an MCP server can
  still reach the network, and so can the client's own sign-in traffic. Turn research on for a
  repository that also passes secrets only if you accept that the agent can send what it reads.
- **Test-first mode** (dispatch 0.7.0+). `"tdd": "observe"` or `"enforce"` beside `agentPolicy`
  (on the repository entry) makes each new initiative the dispatcher starts here ask for that
  mode (`start --tdd`). It can only raise the repository's committed `workflow.tdd.mode`, never
  lower it; a revision keeps its initiative's mode. Whether the agent's hooks enforce it is
  the repository's own committed hook setup (`comforge agent install --hooks --tdd-mode`).

Each client enforces what it can:

| Client | Commands | MCP | Research tools | User settings |
|---|---|---|---|---|
| Claude Code | enforced (its allowlist) | enforced (strict MCP configuration) | enforced (`WebSearch`, `WebFetch` on its allowlist, or denied) | left out |
| Codex | not enforced: its own sandbox decides | not enforced | not enforced | applied |
| OpenCode, declared adapters | not enforced | not enforced | not enforced | applied |

A client that cannot enforce a part is refused for that repository (`policy-unenforceable`),
before a checkout is made, unless you accept it explicitly:
`"unenforced": { "codex": { "commands": "acknowledged", "mcp": "acknowledged", "research": "acknowledged" } }`.

From dispatch 0.7.0 an authorization records the digest of each named agent's effective policy:
its commands, MCP servers, research tools, secrets and test-first mode. If you change any of them
after authorizing a job, the job is held before its launch (`policy-changed`) until you authorize
it again under the policy in force (`authorize --replace`).

A grant issued before 0.7.0 binds no policy, so what it approved is not known. After the upgrade
such a grant launches nothing: a queued, held or retried job waits with `policy-unbound` until you
authorize it again. The old grant, its signature and the job's history are kept as they were, and
a job already running finishes as it started. A host that signs grants (the MCP dispatch control)
puts the digests from `dispatch inspect` (`policy`, per allowed agent) into the grant's `policy`;
one without them is refused with a receipt. A dispatcher before 0.7.0 refuses a grant that binds
a policy.

See what a launch would get before it runs:

```sh
npx comforge dispatch policy --repository widgets
```

What each part enforces, and by whom:

| Part | Enforced by | What it does not do |
|---|---|---|
| command rules (`commands`) | Claude Code's allowlist, configured by the dispatcher | limit what an allowed command runs or reads |
| MCP server selection | Claude Code's strict MCP configuration | limit what a selected server does |
| MCP tool operations (`proxied`) | the dispatcher's MCP proxy | prove that an admitted tool only reads: admitting it is your decision |
| filesystem and network confinement | only a `dedicated-user` or `container` deployment | anything about the agent's commands |

Codex, OpenCode and declared adapters enforce none of the first three; for them each part is
refused until you acknowledge it (`unenforced`).

What a policy is not: the client's own permission checks, configured by the dispatcher. It is not
an operating-system sandbox, does not confine the network, and does not limit what an allowed
command reads. A command that runs code from the checkout (`bun test`, `sh check.sh`, `make`, an
interpreter) runs whatever the agent wrote there: such a rule narrows the list, it does not confine
the agent. The repository's hooks are its own commands and run outside the list. For confinement,
use a `dedicated-user` or `container` deployment.

## Give the agent development credentials

An agent that runs a repository's live integration tests, or a script that asks a model for a
commit message, needs the same API keys a developer has in their shell. From dispatch 0.5.0 you
can name those keys for one repository, and the dispatcher puts exactly those values in the
agent's process environment at each launch. The agent's commands inherit them, so
`bun run test:llm` and `bun commit` run unchanged, through the repository's own hooks.

This is direct passthrough. The agent, and every command, interpreter, hook and model call it
runs, can read these values and send them anywhere its network allows. A command allowlist does
not stop that, and an agent running as your own user is not isolated from you. Give it a key you
would hand a new contributor for a day:

- a dedicated development or test key, never a production one;
- the least privilege the provider offers, and a spend limit set at the provider;
- a short life: revoke or rotate it when the work is done.

```json [~/.config/comforge/dispatch.json (excerpt)]
{
  "repositories": {
    "widgets": {
      "repository": "acme/widgets",
      "repositoryId": 4242,
      "checkout": "/work/widgets",
      "agentPolicy": {
        "secrets": {
          "acknowledge": "agent-reads-values",
          "source": "environment",
          "pass": [
            { "name": "OPENROUTER_API_KEY" },
            { "name": "OPENAI_API_KEY", "from": "WIDGETS_DEV_OPENAI_KEY" }
          ]
        }
      }
    }
  }
}
```

- **`acknowledge`** is required and has one value, `agent-reads-values`: your statement that the
  agent can read what you pass.
- **`pass`** names each variable the agent sees. `from` reads it from another variable of the
  source, so a dedicated key (`WIDGETS_DEV_OPENAI_KEY`) reaches the name the application expects
  (`OPENAI_API_KEY`). `"required": false` lets the launch go ahead without it; by default a
  missing value blocks the launch. `phases` says where it is used: `["agent"]` (the default),
  `["verify"]` or `["agent", "verify"]` ([verification's credentials](#give-verification-its-own-credentials)).
- **`source`** is where values are read, fresh at every launch:
  - `environment` (the default): the dispatcher's own environment.
  - `file`: an env file you keep outside every checkout, named by `file` (an absolute path).
    It is read as data (`NAME=value` lines, an optional `export`, `#` comments; quotes are
    stripped, nothing is expanded or run). It must be a regular file you own, readable by nobody
    else (`chmod 600`), never a link. It is never copied or linked into the checkout.
  - `provider`: the host that embeds the dispatcher answers each name (`secretProvider` in
    `createDispatcher`'s options), for a vault or a cloud secret manager.

What is refused, in the configuration and again at launch:

- wildcards and prefixes: each variable is named;
- GitHub and publication tokens (`GH_*`, `GITHUB_*`, anything with `GITHUB_TOKEN`, `NPM_*`,
  `NODE_AUTH_TOKEN`, `PYPI_*`, `TWINE_*`, `CARGO_REGISTRY_*`, `DOCKER_*`, `GITLAB_*`), signing
  keys (`COSIGN_*`, `GPG_*`, anything with `SIGNING_KEY`), webhook secrets (anything with
  `WEBHOOK_SECRET`, and every webhook's `secretEnv`), Comforge's own variables (`COMFORGE_*`) and
  Git and SSH variables, as a name and as a `from`;
- variables that configure the process rather than the work (`PATH`, `HOME`, `NODE_OPTIONS`,
  `LD_*`, `DYLD_*`, `XDG_*`, proxies, CA bundles, JVM, Python, Go and compiler options);
- a value equal to one of the dispatcher's own control-plane credentials, whatever it is called
  (`secrets-refused`): use a key made for development;
- a secrets file inside a checkout, linked, or readable by others.

Nothing else adds a secret. Absent or empty, `secrets` passes nothing, exactly as before. Issue
text, the agent's questions, your answers, artifacts, the checkout's own files and an MCP
server's descriptions are never read for it.

### Which clients can be given secrets

| Client | Secrets | Refused names |
|---|---|---|
| Claude Code | yes | `ANTHROPIC_*`, `CLAUDE_*`: they would replace its subscription sign-in |
| Codex | yes | `OPENAI_*`, `CODEX_*`: they could replace its ChatGPT sign-in |
| OpenCode, declared adapters | no | they read provider keys from their environment for their own model calls |

A client that cannot be given a repository's secrets, one a name would sign in differently, or one
whose own login credential a `from` would read (`{ "name": "LLM_KEY", "from": "ANTHROPIC_API_KEY" }`
for Claude Code) is refused for that repository (`secrets-refused`), before a checkout is made. Pass `OPENAI_API_KEY` to a
repository whose agent is Claude Code, not Codex.

### Approve the scope

A repository's secret scope is its names and where each is read, with a digest (`dispatch
policy` and `status` show both; never a value). An authorization approves one scope:

- `dispatch authorize` binds the scope configured when you run it, and prints its names.
- A signed authorization names it: `"secrets": { "scope": "<digest>", "names": ["OPENROUTER_API_KEY"], "verify": ["OPENROUTER_API_KEY"] }`.
  `verify` lists the names verification is given too, and is left out when there are none.
  A host reads all three from the job (`status --json`, the job's `secrets`: `names`, `agent`,
  `verify`, `scope`) and shows them to the owner before asking for a signature; the host never
  needs a value to do that. With `@comforge/mcp`'s dispatch control, pass the same `secrets` in
  the `authorize` request.

A repository that passes secrets refuses a grant that does not name its current scope
(`secrets-unapproved`). If you change the scope after a job was authorized (a name added, another
source), its next launch is blocked with `secrets-unapproved` and spends nothing (`nextAction:
authorize-again`); authorize it again for the new scope, then `dispatch retry JOB`. The old grant
can never launch, so the new one is not a conflict with it.

### Give verification its own credentials

The dispatcher verifies the agent's work itself, with the repository's validation commands, before
anything is delivered. A live integration test there needs its key too. Name it for that phase:

```json [~/.config/comforge/dispatch.json (excerpt)]
"pass": [
  { "name": "OPENROUTER_API_KEY", "phases": ["agent", "verify"] },
  { "name": "OPENAI_API_KEY", "from": "WIDGETS_DEV_OPENAI_KEY" }
]
```

What a verification command gets, when the dispatcher runs it: the dispatcher's environment
without any secret-looking variable (a name with `TOKEN`, `SECRET`, `KEY`, `PASSWORD`,
`CREDENTIAL` or `AUTH` in it), any control-plane one (GitHub, publication, signing, Comforge,
`GIT_*`, `SSH_*`) or any variable a repository's `secrets` names as a name or a source, plus
exactly the `verify` values the job's grant approves, read fresh. Never the agent's values, never
a webhook secret, never the dispatcher's own credentials. A credential kept under a name that
looks like none of these (`DATABASE_URL`) would still pass through: do not keep one in the
dispatcher's environment, or name it in a `secrets` policy, which removes it. Verification
started by hand (`comforge verify`) keeps your own environment, as before.

From dispatch 0.5.0 this applies to every verification the dispatcher runs, in every
repository, with or without `secrets`: a validation command that read `NPM_TOKEN` or another
secret-looking variable from the dispatcher's environment no longer gets it. Name such a value
in the repository's `secrets` with `"phases": ["verify"]`, so it is approved like any other.

A `verify` value is not hidden from the agent's work. Verification runs the repository's
validation commands on the agent's commit, so code the agent wrote (a test, a script) runs with
the value and can read or send it, or leave it in a file. `verification.snapshot` (a fresh clone
for each verification) keeps such files out of the agent's checkout. A verification entry may
not read a client's login credential under another name (`secrets-refused`), and the job's
`secrets.sources` shows what each name is read from.

- Verification is still the gate: the agent's own report of passing tests never replaces it, and
  nothing is retried with a wider environment.
- A `verify` value that is missing, refused or unapproved when the job starts blocks it before
  the launch, spending nothing (`secrets-missing`, `secrets-refused`, `secrets-unapproved`).
- One that is gone after the agent's work blocks the job at verification, with the same reasons.
  The work is kept: fix the value and `dispatch retry JOB`, which verifies the same head again
  without launching the agent. If the checkout's head moved meanwhile, the job is blocked
  (`head-moved`) instead. A grant that expired or was revoked while the agent ran releases no
  verification secret.
- Exact values are masked in what verification keeps (its reason, note and summary file). Its
  commands' output is not kept.

### Check it before a launch

```sh
npx comforge dispatch policy --repository widgets
npx comforge dispatch doctor --repository widgets
```

`policy` lists the names, their source, the scope and whether the client can carry them.
`doctor` checks every one is present (and the file is safe), names what is missing and where it
is read, and warns that the agent can read the values. At launch, a missing or empty required
value blocks the job before any launch is spent (`secrets-missing`, naming the variable and its
source); set it and `dispatch retry JOB`, under the same authorization. Rotating a key needs
nothing more: the next launch reads the new value.

What else can read the values: everything that runs as the agent's user. An MCP server the policy
declares (`"mode": "declared"`) is started by the client with the client's environment, secrets
included; a `proxied` one gets only its own `env`. A secrets file shared by several repositories
is readable by each of their agents (they run as the same user): keep one file per repository, and
run unattended dispatch as a dedicated user or in a container. `doctor` reads the file or asks the
provider for every name each time it runs, to check presence.

What the dispatcher keeps: names, the scope digest and the outcome, never a value. Exact values
the agent prints are masked (`[redacted]`) in the output and outcome it keeps, and in what it
reports. Masking finds exact text only: a value the agent encodes, escapes (inside JSON, say),
splits, commits or sends somewhere is not caught, and neither is part of one cut off where long
output is shortened. A value shorter than 8 characters cannot be masked reliably, so it is refused
(`secrets-refused`).

### Where to keep the keys

A job's environment is scoped: only its repository's approved names reach its agent and its
verification. Access on the machine is not: everything that runs as the dispatcher's user can
read what that user can read, including another repository's secrets file and the dispatcher's
own environment (on Linux, `/proc/<pid>/environ`). A command allowlist does not limit network
egress, and same-user execution does not stop an agent that sets out to read a credential. So:

- **Your own machine, attended.** One owner-only file per repository (`chmod 600`), outside every
  checkout, with `"source": "file"`; or the variables in the environment `watch` runs in. Use
  dedicated development keys with a provider spend limit, never production ones.
- **Unattended.** A dedicated user per trust level, or a container per repository, holding only
  that repository's keys (`isolation.deployment`: `dedicated-user` or `container`). A shared
  secrets file is not an isolation boundary.
- **A container.** Pass the keys as that container's environment, or mount a secret file outside
  the repository mount, owned by the container's user with mode `600`.
- **A hosted dispatcher.** Embed it with a `secretProvider` that reads your secret manager,
  scoped per repository.

A repository whose developers already run `bun run test:llm` and `bun commit` with keys in their
shell needs no change to its scripts: add the repository's `secrets`, run `doctor`, authorize the
job and run it. Its scripts read `process.env` as they always did, and a hook that needs a key
gets it too: no `--no-verify`.

## What is checked before a launch

Before a launch is spent, in the checkout and with the PATH and policy the agent will have:

- the policy can be enforced (or is acknowledged);
- each program in `requires` is on the agent's PATH;
- each project hook's program is on the agent's PATH (a hook that cannot run denies every call);
- each of the repository's validation commands is present and, under an enforced policy, allowed,
  and each program it declares in `requires.programs` is on the agent's PATH (CLI 0.28.0);
- each allowed command's program exists;
- each MCP server's program is a regular executable, outside any checkout, not writable by others;
- no `.env` file was provisioned into the checkout (a committed one is the repository's own; one
  Git does not track is refused as `checkout-unsafe`), and no link leads out of it;
- the checkout's settings do not allow more than an enforced policy;
- the repository's named secrets: the client can be given them, the authorization approves their
  scope, none is a control-plane credential, and each required one has a value
  ([development credentials](#give-the-agent-development-credentials));
- what the repository's verification needs besides its commands is installed where the lifecycle
  runs: `verification.security` needs `@comforge/validation` next to the CLI.

A failure blocks the job with its check, a sentence saying what to fix and where (`status` shows
it as `nextAction: fix-then-retry`), and spends no launch. Fix it and `dispatch retry JOB`: the same
authorization runs. A spawn that fails (the executable vanished) is not a launch either. These are
passive checks: nothing from the repository is run to perform them.

## Check readiness before you approve

`dispatch readiness` (CLI 0.28.0) says, before anyone authorizes a job, whether each check the
repository declares can be attempted by an agent of this dispatcher:

```sh
npx comforge dispatch readiness --repository widgets
```

```text [output]
widgets · claude-code: 3 ready, 2 blocked, 1 unknown
  READY     lint
  MISSING   desktop
    agent: program-missing cargo — Add cargo's folder to the agent's PATH (agentPolicy.path, or agents.clients.<agent>.path).
  FORBIDDEN e2e
    agent: command-denied bun run test:e2e — Allow exactly "bun run test:e2e" in this repository's commands (a shorter prefix allows more).
  UNKNOWN   consumer (optional)
    verification: network-not-probed network — It declares a network need, which is not probed: run it where the network is known to be reachable.
Ready means nothing known stands in the way now: not that a check passes.
```

The checks are the repository's trusted `validation.commands` and `verification.optional`. Declare
what a check needs beside it, in `comforge.config.json`; nothing else is a source:

```json [comforge.config.json (excerpt)]
{
  "validation": {
    "commands": [
      { "name": "desktop", "run": ["bun", "run", "desktop:check"], "requires": { "programs": ["cargo"] } },
      { "name": "e2e", "run": ["bun", "run", "test:e2e"], "requires": { "browser": true, "values": ["E2E_TOKEN"] } }
    ]
  }
}
```

- `programs` are resolved on the agent's PATH and on the PATH verification runs with, never run.
- `values` must be bound to the verification phase by their exact name.
- `network` and `browser` are reported as `unknown` until you probe:
  `dispatch readiness --probe` makes one connection to `api.github.com` (no request) and
  looks for a browser runtime where verification runs, launching nothing. They then read
  `ready`, or `missing` (`network-unreachable`, `browser-missing`). A reachable network
  here does not prove that every host a check uses is.
- Under the client's own settings (no enforced policy) whether the agent may run a check is
  `unknown`, never ready.
- `--repository` takes the configuration key (`widgets`), not `owner/name`.

### Defer a check to yourself

A check a job cannot run here (a toolchain the agent's machine lacks, a network it cannot reach)
can be one you run yourself, but only if the repository's trusted configuration says so, and only
for the approval that names it:

```json [comforge.config.json (excerpt)]
{ "validation": { "commands": [{ "name": "desktop", "run": ["bun", "run", "desktop:check"], "defer": "owner" }] } }
```

```sh
npx comforge dispatch authorize JOB --expect-digest HEX --defer desktop --delivery draft
```

`readiness` shows such a check as `owner-pending` rather than blocking. With the approval: the
launch preflight skips its prerequisites, verification runs every other check and records this one
as deferred (`UNAVAILABLE`, never `PASS`), the agent is told to report a partial result naming it,
and the job delivers a draft. A check without `"defer": "owner"`, or a `ready` delivery, is
refused; required security and governance checks are never deferred this way. Run the check
yourself before you take the pull request out of draft.

## See what a job may do

`dispatch capabilities --repository widgets` (CLI 0.28.0) lists a repository's capabilities as
outcomes, with each allowed agent's support: `edit-code`, `run-checks` (each declared check
against the allowlist, word by word, and the rules that are not a check), `environment-values`
(names per phase), `mcp-tools`, `research` (a tool permission, `networkBoundary: false`),
`test-first`, `governance` (locked: the repository's committed policies), `correct-ci`,
`review-revisions` and `merge` (locked: a person). A support of `unsupported` means a launch under
that choice is refused; `client-settings` means the client's own settings decide. Comforge Studio
and remote control planes show this answer; they do not compute their own.

## Connect MCP servers

`dispatch mcp` (CLI 0.28.0) lists the MCP servers the agent clients on this account are
configured with, as seen from one repository, and whether its policy can hold each:

```sh
npx comforge dispatch mcp --repository widgets
```

It reads each client's own files and never merges them: Claude Code's user settings (the user
scope and this checkout's local scope) and the checkout's project file, Codex's user
configuration, and OpenCode's user configuration and the checkout's own. It reports the alias,
the transport, the command, each argument only when it is plainly not a secret, variable names
(never values) and a remote server's host. Nothing is imported, trusted or started.

A server a policy can hold is a local (stdio) server of Claude Code whose command resolves. The
others say why not:

| Client | Discovered from | Can a repository policy hold it? |
|---|---|---|
| Claude Code | user settings (user and local scope), the checkout's project file | yes: a stdio server whose command resolves and whose arguments are not hidden, or a Streamable HTTP server whose URL path is not secret-looking (legacy SSE: no) |
| Codex | its user configuration | no: Codex cannot be given exactly a repository's servers (`client-not-enforceable`); a job there gets none |
| OpenCode | its user configuration, the checkout's own | no, for the same reason |

To see what a server offers before you allow it, list its tools:

```sh
npx comforge dispatch mcp-probe --repository widgets --server notes --client claude-code --scope project
```

The handshake starts that one server through the dispatcher's MCP proxy, in an empty private
directory with a small base environment, asks for `initialize` and `tools/list` only, and stops
it within ten seconds. Values the client's file holds for it are not passed. It keeps each tool's
name, its read-only and destructive hints (the server's own word) and its schema digest, the
value a policy `pins` entry takes. Without `--client` and `--scope` it starts the policy's server
of that name: compare its digests with your `pins` to see a schema that changed.

`mcp` also reports each policy server whose command is gone (`command-missing`: a job cannot
start it) and each one a client defines differently under the same name (`differsFrom`). The
policy's own entry is what a job gets. `readiness` lists the policy's servers per agent: `ready`,
`missing` (a command gone, a variable not set or secret-looking), `unsupported` (a client that
cannot be held to them) or `unverified` (`declared`).

## Connect a remote MCP server

From dispatch 0.8.0 a policy server may be remote, over Streamable HTTP. The dispatcher's broker is
its client: the agent's relay never gets its URL's credential, a token or a session id.

```json [dispatch.json (excerpt)]
{
  "agentPolicy": {
    "mode": "enforce",
    "mcp": {
      "tracker": {
        "url": "https://mcp.tracker.example/mcp",
        "auth": { "kind": "oauth", "tokenUrl": "https://auth.tracker.example/token", "clientId": "comforge", "refreshSecret": "TRACKER_REFRESH_TOKEN" },
        "tools": ["search_issues", "get_issue"],
        "readOnly": true
      }
    }
  }
}
```

| `auth.kind` | What the dispatcher sends | Where the secret is |
|---|---|---|
| `none` | nothing | — |
| `bearer` (`secret`) | `Authorization: Bearer` with the value of that variable | the dispatcher's environment (Studio: Environment) |
| `oauth` (`tokenUrl`, `clientId`, `refreshSecret`, optional `clientSecret`, `scope`) | a fresh access token from a refresh-token grant; refreshed once when the server answers 401 | the refresh token (and client secret) in the dispatcher's environment |

What the broker enforces, whatever the server says:

- HTTPS only. Plain HTTP only to a private address, and only with `"allowPrivate": true` (a test
  server on this machine). A host that resolves to a private, loopback or link-local address is
  refused unless `allowPrivate` is set. A URL with credentials in it is refused.
- No redirect is followed. Each request has a 30-second deadline and a 4 MiB cap, and at most
  four are in flight at once.
- A 401 is retried once after refreshing an OAuth token, because the server refused it before
  running anything. Nothing else is retried: a tool call is never sent twice. A call the
  transport cannot deliver fails.
- The same allowlist and pins as a local server: an unlisted, unknown or destructive tool is
  refused before it reaches the server, and a changed schema is refused until you pin it again.
- Legacy SSE servers are not supported.

This mediates MCP tool calls. It is not network isolation: an allowed command can still reach
the network, so confine the agent with a `dedicated-user` or `container` deployment if that
matters. Connectors you use in a hosted assistant are not reachable this way: each server must
be one this machine can reach with a credential you give it.

`dispatch mcp-probe --repository widgets --server tracker` lists its tools through the same
rules. `dispatch readiness --repository widgets --probe` reports, per hosted server, the stage
it reached (`policy`, `dns`, `connect`, `auth`, `handshake`, `ok`) and when; a missing
credential is reported without a request. A handshake proves the server answers, not that a
tool does what a check needs.

## See which tools a job used

From dispatch 0.8.0 every proxied server, local or remote, is reached through a broker in the
dispatcher's own process. The agent's client gets a relay that holds a token for that server
and nothing else. The broker starts or connects to the server, filters each message and records
each call it carried or refused, bound to the attempt, the policy digest and a per-call
correlation. A record exists only because a call went through the broker: a file the agent
writes, a wrong token, another server's hello or another attempt's record counts for nothing.
A call cut off by the session ending is `interrupted`; a duplicated answer counts once.

What the record is worth depends on the deployment:

| Assurance | When | What it means |
|---|---|---|
| `protected` | `isolation.deployment` is `dedicated-user` or `container` | the agent runs under another OS identity and cannot reach the dispatcher that keeps the record |
| `same-user` | `attended` | no file to forge, but an agent with an unrestricted shell could interfere with the dispatcher's process: not tamper-resistant |
| `agent-writable` | a record from before 0.8.0's broker | telemetry the agent's user could write |

To refuse anything less than a protected record for a repository, set
`"evidence": "protected"` in its `agentPolicy`. A launch as the dispatcher's own user is then
refused before it starts (`evidence-unprotected`).

Coverage is of mediated calls only. A server marked `declared`, any server of a client that
cannot be held to the policy, and tools that are not MCP tools are `unobserved`, never "not
used". A call the agent makes around the broker (starting a server itself) is not seen.

Where the evidence goes:

- The job record keeps it per attempt (`attempts[].tools` in `dispatch inspect`). Studio shows
  it under **Tools used**.
- `dispatch status` gives each job's `toolUse`: a typed summary
  (`comforge-tool-use-summary/v1`, also `toolUseSummary()` in `@comforge/dispatch`) with the
  method, assurance, coverage, counts per tool, and the attempt, policy digest and verified head
  it belongs to.
- The attempt event carries `toolCalls`, `toolRefused`, `toolInterrupted`, `toolCoverage` and
  `toolAssurance`, so a webhook or CloudEvents receiver gets them.
- In the pull request only if the repository opts in: `"toolEvidence": { "report": "summary" }`
  beside its `agentPolicy` adds one line of counts to the completion summary. The default is
  `private`.

Arguments, results, URLs, headers and credentials are never kept. A call that succeeded says
nothing about whether the server's answer was right.

### Codex and OpenCode

Neither can be held to exactly a repository's MCP servers today. Codex reads its own user
configuration's servers, and the dispatcher has no launch mode that excludes them; OpenCode
merges its global configuration in the same way. So a repository policy with MCP servers is
refused for them (`policy-unenforceable`) unless you acknowledge it
(`"unenforced": { "codex": { "mcp": "acknowledged" } }`). Acknowledged, their own servers apply:
unmediated, and `unobserved` in the evidence. Holding them would need a launch that loads no
user configuration (for Codex an isolated home that still keeps its sign-in; for OpenCode a
configuration given whole on launch) and tests against each client's real behaviour. That work
is not done.

<a id="reconcile-work-you-delivered-yourself-reconcile-work-you-delivered-yourself"></a>

## Reconcile work you delivered yourself

A job can stay `blocked` while its work reached a pull request another way: you ran
`comforge deliver` from its governed checkout yourself, say. Nothing infers that from a pull
request existing. Name it, with the head the job verified (`verifiedHead` in `dispatch inspect`):

```sh
npx comforge dispatch reconcile JOB --pr 123 --expect-head SHA            # the evidence, or why not
npx comforge dispatch reconcile JOB --pr 123 --expect-head SHA --execute  # completed
```

It completes the job only when the lifecycle's own record shows the initiative published as that
pull request at that head, and, while the pull request is open, GitHub shows it on the governed
branch at that head. With dispatch 0.10.0 the checkout, if it is still there, must hold nothing newer
than that head either: no other commit and no uncommitted change. If you verified and delivered newer work from there with
`comforge deliver`, name that head. If its Git configuration changed
since the agent ran (another `comforge start` in the repository is enough), it is not read: look there
yourself, then add `--confirm`. For newer work that you delivered, `--confirm` is not enough: `dispatch
cancel` closes that job. Anything else refuses, with the evidence it read; then `dispatch cancel JOB`
is the safe way to close the job. Nothing is retried, launched or merged.

## Choose the model for one launch

```sh
comforge dispatch options --client claude-code
comforge dispatch estimate job-… --model sonnet
comforge dispatch authorize job-… --expect-digest <hex> --model sonnet --effort high
```

With dispatch 0.9.0, an approval can name a model, an effort and token limits for its one agent. They
are part of the authorization: if the configuration or the client's options change before the launch, it
stops with `profile-changed` and nothing is spent. A profile changes no permission.

If `agents.clients.<id>.model` is set, that model is pinned. To allow a choice, list the models:

```json
{ "agents": { "clients": { "claude-code": { "model": "opus", "models": ["opus", "sonnet"] } } } }
```

| Client | Model | Effort | Token limits |
|---|---|---|---|
| Claude Code | `--model` | `low` to `max` | per response, by its documented variables |
| Codex | `--model` | `low`, `medium`, `high` | none |
| OpenCode | `--model provider/model` | none | none |

`estimate` gives a starting context approximated from the text, and an expected total only from five or
more comparable launches of this dispatcher that finished. After a launch, the job shows what its client
reported. An interrupted run is a lower bound and never counts as a total: where it could change the
forecast, there is none, and the reason is given.

## Continue a held job in your own terminal

When a job stops (a usage limit, a crash, a blocker you would rather fix yourself), continue in the
same checkout:

```sh
comforge dispatch handoff job-… --client claude-code      # look: why it stopped, what is there
comforge dispatch takeover job-… --expect-head <sha> --execute
comforge dispatch handoff job-… --client claude-code      # now the prompt is ready to paste
# work in the checkout, commit with the ticket trailer, leave it clean
comforge dispatch return job-… --expect-head <new sha> --execute
comforge dispatch retry job-… --execute                   # verifies and delivers; no launch
```

- `takeover` is refused while the agent's process may still run, a lease is held or a delivery is
  unresolved. Uncommitted work is kept as it is.
- Until you return the job, neither `retry`, recovery nor a new authorization starts anything in it.
- The prompt is not a restriction. Your client uses its own permissions, and the repository's Comforge
  gates apply as usual. No credential, grant or earlier answer is in it.
- `takeover` puts the verified specification and the completion's shape in the checkout's Git directory,
  and the prompt names both files. `return` removes them.
- The prompt's last step is an outcome file, `comforge-manual-outcome.json` in the same Git directory.
  Clients protect that directory, so yours may ask you to allow it. It is used as the delivery's text
  only. The commit itself is verified like any other.
- Without that file, the work is verified and then waits (`agent-no-outcome`). Take the job over again,
  have the file written, and return it: that needs no new commit and no launch.
- An approval that expired meanwhile delivers nothing. The commits are kept; authorize the job again.
- If you delivered with `comforge deliver` yourself, use
  [`dispatch reconcile`](#reconcile-work-you-delivered-yourself) instead.

## When the agent asks

None of the supported clients can pause a headless run and wait for you. So an agent that needs a
decision ends its run `blocked` with a request (a `question`, or a `permission` it lacks), and the
job waits (`awaiting-answer`). `status` shows the request as untrusted text:

```sh
npx comforge dispatch answer job-4c29d9… --request-id req-1f0c… --text "Use the blue variant."
npx comforge dispatch answer job-4c29d9… --request-id req-1f0c… --text "Use the blue variant." --execute
```

- **Bound and used once.** The answer is for exactly that job, specification, request and checkout
  head. A second answer, an expired request (72 hours), a cancelled job or changed work is refused.
- **Continued within the grant.** The job continues as a new launch in the same checkout, with the
  answer as a data file, only if its authorization still has a launch left. Otherwise the answer is
  recorded and the job waits for a new authorization.
- **It grants nothing.** Not a tool, command, MCP server, launch or delivery. A permission request
  is answered with words. To let the agent do more, change the repository's policy.
- **From a host.** Without local authorization (`authorization.local: false`), answers are
  owner-signed (`comforge-dispatch-answer/v1`): `@comforge/dispatch/control` prepares and signs one
  (`prepareAnswer`, `signAnswerThrough`) and formats the issue comment (`answerComment`). The
  control poll reads it, like a signed command. `dispatch answer JOB --grant FILE` takes one from a
  file.
- **What events carry.** The request's id, kind and state, never its text. On the dispatcher's
  machine `status` shows the question; a remote host gets it sealed (below).

### Answer from a hosted control plane

A host that answers requests remotely gets each pending request's detail sealed to its own key.
Nothing opens an inbound port on the dispatcher's machine, and no Comforge service is involved.

1. The host makes an X25519 key pair (`generateSealKeys` from `@comforge/dispatch/control`) and
   keeps the private key. The dispatcher's operator pins the public key on the host's webhook
   target:

   ```json [~/.config/comforge/dispatch.json (excerpt)]
   {
     "events": {
       "webhooks": [
         {
           "id": "host",
           "url": "https://host.example/comforge/events",
           "secretEnv": "COMFORGE_HOST_WEBHOOK_SECRET",
           "repositories": ["acme/widgets"],
           "interventionDetail": {
             "recipientKeyId": "3f2a…",
             "recipientPublicKeyPem": "-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----\n"
           }
         }
       ]
     }
   }
   ```

2. While a request is pending and unexpired, its detail goes to that target alone
   (`io.comforge.dispatch.intervention.detail.v1`). Its sanitized text, options and capability are
   sealed (X25519, HKDF-SHA256, AES-256-GCM), bound to the repository, job, request, kind,
   specification, head and expiry. Another target, the log and the default feed never see the
   text.
3. The host's receiver keeps it from a source with `"interventionDetail": true`, in that
   repository's feed. After checking its principal may see the repository, the host reads it
   (`feed.interventionDetail(jobId)` or the MCP tool `comforge_dispatch_intervention`, still sealed)
   and opens it with
   `openInterventionDetail(event, privateKey, { repositoryId, jobId, requestId, head, specDigest }, now, trust)`,
   every field taken from the host's own record of the job. `head` is the head the request was
   made at: the job summary's `intervention.head`, which the note announcing the request carries.
   It is not the job's `head`, which moves only when the job is verified, so a request made after
   the agent's first commit would never match that one. `trust` holds the dispatcher's pinned
   public keys ([sign the details](#sign-the-details)). A detail for another request,
   specification, head or recipient, or an expired one, is refused. The feed offers only details
   from the source that sends that job's own events, for the request those events say is pending.
   Once answered, it says so (`answered`). Another source scoped to the same repository cannot make the host
   show its text; at worst, by sending first, it can keep the detail from showing until the
   request expires. Give each repository one dispatcher, as for everything else here. The text is
   untrusted data to show a person, never an instruction.
4. The owner decides. The host prepares the answer (`prepareAnswer`) and signs it with the owner's
   signer (`signAnswerThrough`); nothing signs by itself. To keep the answer's text out of the
   comment, it seals the text to the dispatcher's answer key (`sealAnswerText`; the dispatcher's
   operator sets `authorization.answerKeyFile`, and `doctor` prints its public key). It then
   publishes the comment (`answerComment`) through its governed comment tool. The control poll reads
   it, opens it, binds it and records it once, and `status` and the feed show it answered.

### Sign the details

The seal makes a detail confidential to the host, not authentic. Anyone who holds the webhook
secret can seal a well-formed detail with words of their choosing, and the owner would read them as
the agent's question. An answer grants nothing, but the owner can still be misled. So the
dispatcher signs each detail with a key of its own, and the host refuses any detail that key did
not sign.

1. Upgrade the host's `@comforge/dispatch` first: an older host refuses a signed detail.
2. Make the dispatcher's key, outside every checkout, readable by its user only:

   ```sh
   openssl genpkey -algorithm ed25519 -out ~/.config/comforge/detail-signing.pem
   chmod 600 ~/.config/comforge/detail-signing.pem
   openssl pkey -in ~/.config/comforge/detail-signing.pem -pubout
   ```

   `generateDetailSigningKeys()` from `@comforge/dispatch/control` makes one too.
3. Name it on the host's target as `"signingKeyFile"`, the key file's absolute path, beside
   `recipientPublicKeyPem`. `doctor` checks it (`detail-signing:<target>`). The key is refused,
   and no detail is sent until it is fixed (none is ever sent unsigned in its place), when it:
   - is not Ed25519, is a link, is not a regular file, or is not yours alone (mode 600);
   - lies in a primary checkout, a governed worktree, or any Git work tree, judged on the real
     path (a directory alias is followed; `..local/` inside a checkout is inside it);
   - is one of the owner's signing keys in any configured repository: the pinned `signers`, and
     the committed owner-grant keys where authorization reads them (no pins, or
     `lifecycleKeys`). If those keys cannot be read, the key is refused too, because the
     separation cannot be shown. `doctor --offline` does not read them, and says so.
4. The host pins the public key and passes it to every open:
   `openInterventionDetail(event, privateKey, expect, now, { dispatcherKeys: [publicKeyPem] })`.
   A detail without a signature (`detail-unsigned`), or signed by another key
   (`detail-signature-invalid`), is refused. An opened detail says `authenticated: true`.
   Without `trust` nothing is checked, as before, and `authenticated` is false: show such text as
   unauthenticated.

The signature covers the detail's id, everything the seal binds (repository, job, request, kind,
specification, head, expiry), the attempt and the sealed bytes. It never covers the plain text,
which only the host can read. To rotate, pin the new public key beside the old, change the file,
then unpin the old.

#### Upgrade a host to signed details

Order matters: a host older than dispatch 0.6.0 refuses a detail that carries a signature.

1. Upgrade the host's `@comforge/dispatch` to 0.6.0 or later, and deploy it.
2. Open details at the request's head: `expect.head` is `intervention.head` from the job
   summary, never the job's `head`.
3. Pin the dispatcher's public key in the host, and pass it as `trust.dispatcherKeys` to every
   `openInterventionDetail` call. Once pinned, require it: refuse a detail that opens without
   `authenticated: true`.
4. Show text from a host that does not pin a key, or from before the switch, as unauthenticated.
5. Only then set `signingKeyFile` on the dispatcher, and check `doctor`.

A downstream host makes these changes in its own repository; nothing in this package changes
them for it.

Migrating an existing host:

- pin its key on its target;
- let its receiver source keep details;
- replace any local `status` reading with the feed query and `openInterventionDetail`;
- take the request's head from `intervention.head`, not the job's `head`;
- sign the details, and pin the dispatcher's key in the host;
- seal answers once the dispatcher has an answer key.

Nothing else changes: grants, commands and the answer's binding are the same.

## Read what a job needs

`dispatch status` says, per job:

- `nextAction`: what is needed now: `authorize`, `authorize-again`, `fix-then-retry` (with the
  preflight's remediation), `answer`, `retry`, `recover`, `wait-for-recovery`, `cleanup`, or nothing;
- `grants`: a receipt for each grant the dispatcher read for it: `applied`, `refused` (with the
  reason, such as `authorization-conflict` or `authorization-expired`) or `deferred`. A grant
  signed by a key this repository does not trust gets no receipt;
- `launches`: used, started, and how many remain (never more than `limits.maxAttempts` allows);
- `activity`: the last event and, while an agent runs, for how long. Never its output.

And for the dispatcher: `heartbeat` (its loop is alive), `polls` (each repository's last good and
failed poll) and `webhooks` (delivery). They are separate on purpose: a fresh heartbeat with a
failing poll means grants published now are not being read.

A host that published a grant reads the job's `grants` in the feed: a grant absent from them has
not been observed yet; one there says what happened to it.

## Next steps

- [Run the dispatcher from the desktop application](dispatcher-desktop.md): the same dispatcher
  in a window, for approving, following and answering without a terminal (a developer preview).
- Every command, configuration key and job reason: [CLI reference, local dispatch](../reference/cli.md#local-dispatch).
- Why it works this way, and what it does not protect against: [decision 0014](../decisions/0014-local-dispatch.md).
- The library, adapters and event schema: [`@comforge/dispatch`](../../packages/dispatch/README.md).
