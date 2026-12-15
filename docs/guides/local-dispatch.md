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
  that holds only this repository and credentials it may use.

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
  pass  repository:widgets       acme/widgets (4242)
```

A `fail` names its cause:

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
  `limits.maxAttempts` agent launches (2 by default). Change them with `--hours`, `--delivery
  none|draft|ready` and `--launches`.
- **Void.** An edited specification or a moved head makes the approval void.
- **Queued jobs.** For a job already in the queue, `dispatch inspect JOB` prints the full digest
  or head and the exact `authorize` command.

To authorize from somewhere else, sign an authorization with your owner key instead:

1. Make sure the key's public half is in the repository's committed
   `security.authorization.trustedKeys`.
2. Sign on your own machine with `signAuthorization` from `@comforge/dispatch/sign`.
3. Either pass the file (`dispatch authorize JOB --grant authorization.json`), or set
   `authorization.issueComments: true` and post it on the specification issue in a `json` block
   under the marker `<!-- comforge-dispatch-authorization:v1 -->`.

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
5. The agent runs there, headless.
6. The dispatcher requires a new, clean, committed head, unchanged Git configuration and hooks,
   and unchanged agent settings.
7. `verify` runs your validation at that head.
8. The authorization is checked once more.
9. `deliver` opens a draft pull request with its completion record.

A step that fails stops the job with a reason, and nothing is retried by itself.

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
| job `blocked`, `agent-settings-changed` or `checkout-tampered` | the checkout's agent settings differ from the base, or the agent changed Git configuration or hooks | inspect the checkout; nothing was verified or delivered |
| job `superseded`, `specification-changed` or `head-moved` | the work changed after you authorized it | authorize the new job |
| job `uncertain` | a dispatcher stopped mid-run, or a delivery's outcome is unknown | `dispatch recover JOB` (plan), then `--execute`; for a delivery, `comforge recover ACME-101` first; if its process was never recorded, confirm none runs (look for `COMFORGE_DISPATCH_JOB` in its environment) and pass `--confirm` |
| the hook refuses `comforge dispatch authorize` in an agent session | `dispatch-control`: steering the dispatcher is yours | run it in your own terminal |

Command errors and their exit codes are in [errors](../reference/errors.md). Job reasons are in the
[CLI reference](../reference/cli.md#job-reasons).

## Keep it running

`dispatch watch --execute` repeats scan and run in the foreground; it has no daemon and no network
listener. Press Ctrl-C once to let running jobs finish, twice to cancel them; a cancelled job stays
retriable. To keep it running, let your system's scheduler start it:

```ini [~/.config/systemd/user/comforge-dispatch.service]
[Unit]
Description=Comforge dispatcher

[Service]
WorkingDirectory=/work/widgets
Environment=USER=%u LOGNAME=%u
ExecStart=/work/widgets/node_modules/.bin/comforge dispatch watch --execute
Restart=on-failure
KillSignal=SIGTERM
# Longer than limits.attemptTimeoutSeconds, so a stop lets a running agent finish.
TimeoutStopSec=7500

[Install]
WantedBy=default.target
```

On macOS, a `launchd` agent with the same program, `EnvironmentVariables` and `KeepAlive` does the
same. `dispatch pause` stops new work, and `resume` restarts it.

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

## Next steps

- Every command, configuration key and job reason: [CLI reference, local dispatch](../reference/cli.md#local-dispatch).
- Why it works this way, and what it does not protect against: [decision 0014](../decisions/0014-local-dispatch.md).
- The library, adapters and event schema: [`@comforge/dispatch`](../../packages/dispatch/README.md).
