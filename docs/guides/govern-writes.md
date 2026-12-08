<a id="govern-agent-writes"></a>

# Run a governed change from specification to pull request

Take one ticket from a specification issue to a pull request with a completion record. Every
command that writes to GitHub prints its plan first, acts only with `--execute`, and follows
rules that your base branch states and a person controls.

```sh
npm install --save-dev --save-exact @comforge/cli
npx comforge init --governed     # a configuration plan and the decisions it leaves to you; writes nothing
```

![Terminal recording: a specification is published, an isolated checkout is started and verified, and delivery opens one pull request with a completion record](../assets/demos/first-workflow.svg)

## Before you begin

- **Runtime:** Node.js 22.18 or later, or Bun 1.4 or later; Git 2.30 or later.
- **Package:** `@comforge/cli` 0.18.2. The output on this page comes from that version against a
  local synthetic GitHub (`acme/widgets`), not github.com.
- **Repository:** a GitHub repository you can push to, cloned as the current directory, with its
  base branch pushed. Run every lifecycle command from this primary clone: it holds the local
  state.
- **Credential:** a fine-grained token for that one repository (Contents, Pull requests and
  Issues: read and write), in the environment variable the configuration names, or a `gh`
  login. It is read per process and never written to state or printed.
- **Owner decisions, on the base branch.** Two settings belong to the repository owner, and
  nothing is written to GitHub without them:
  - `security.authorization`: who decides each write (step 1). Until it is set, every write is
    refused with `authorization-required`.
  - `security.capabilities`: the default is `pulls:create`, `pulls:update`, `issues:comment`.
    Publishing a new specification issue also needs `issues:create`; adopting an existing issue
    or replacing a specification needs `issues:update`. Neither is on by default.
- **Writes:** one issue, one branch push, one pull request and one comment on GitHub; local state
  in `.git/comforge/`; a checkout in `../<repository>-agents/acme-101`.
- **Interfaces:** this page uses the CLI. Over MCP the same commands are `comforge_start` and
  `comforge_verify` (the `executor` profile) and `comforge_publish_specification` and
  `comforge_deliver` (the `publisher` profile), which plan with `execute: false` and act with
  `execute: true` ([MCP reference](../reference/mcp.md)).
- **Scope of the rules.** They cover Comforge's own commands. An agent with its own GitHub token
  can still use that token directly, which is why credentials and branch protection stay your
  job ([known limitations](../troubleshooting/known-limitations.md)).

<a id="who-may-execute"></a>

## 1. Set the rules on your base branch

`init --governed` detects the repository and prints a configuration, with the decisions it
leaves to you. It writes nothing:

```sh
npx comforge init --governed
```

```text [output]
comforge init
  schema: comforge-init/v1
  file: comforge.config.json
  state: absent
  notes: []
  content: {"schema":"comforge-config/v1","repository":{"owner":"acme","name":"widgets","baseBranch":"main","remote":"origin"}, …}
  ownerDecisions: ["security.authorization: operator (whoever runs the CLI with the credential decides each write) or owner-grant (an owner-signed grant per write); unset refuses every GitHub write","security.capabilities: the default is pulls:create, pulls:update, issues:comment; add issues:create to publish new specification issues, issues:update to adopt existing issues (spec adopt) or replace a specification", …]
  written: false
  next: ["review the content, then rerun with --write"]
```

Write it with `npx comforge init --governed --write`, review the validation commands, and add a
`security` section:

```json [comforge.config.json]
"security": {
  "capabilities": ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
  "credentials": { "source": "env", "variable": "ACME_TOKEN" },
  "authorization": { "mode": "operator" }
}
```

Choose the authorization mode:

- **`operator`:** whoever runs the command with the credential may execute.
- **`owner-grant`:** each write needs a grant the repository owner signed with an Ed25519 key,
  scoped to one commit, one command, an expiry (at most seven days) and a number of attempts.
  Choose it when an agent, not a person, runs the commands, and keep the signing key out of the
  agent's reach ([owner grants, recipe 5](../recipes/05-owner-grants.md)).

The configuration is trusted only from the base branch, so a branch can't loosen its own rules.
Commit and push it, then check the environment:

```sh
git add comforge.config.json package.json package-lock.json
git commit -m "chore: configure comforge" && git push origin main
export ACME_TOKEN=…
npx comforge doctor
```

```text [output]
comforge doctor
  schema: comforge-doctor/v1
  ok: true
  checks: [ … {"id":"trusted-config","status":"pass","detail":"matches origin/main"},{"id":"credential","status":"pass","detail":"ACME_TOKEN is set (value not shown)"}, …]
  lifecycle: {"ready":true,"blockers":[], …}
```

`lifecycle.ready: true` means `start`, `publish` and `deliver` can run here. When it is
`false`, each blocker names its fix.

<a id="every-write-starts-as-a-plan"></a>

## 2. Publish the specification

Work starts from a specification issue whose body carries a digest, so a later edit is
detected. Every command that writes to GitHub (publishing a specification, delivering a pull
request, posting a completion record or a review) does nothing without `--execute`. Run it
without first:

```sh
npx comforge spec publish ACME-101 --title "ACME-101 — widget command" --body-file spec.md
```

```text [output]
comforge spec
  ticket: ACME-101
  digest: 80d98a2be5686b00f7378237ec64417df0b4964c6e146d996ef2db3050032ffa
  executed: false
  action: create
  issueNumber: null
```

The plan is to create one issue. Execute it:

```sh
npx comforge spec publish ACME-101 --title "ACME-101 — widget command" --body-file spec.md --execute
```

```text [output]
comforge spec
  ticket: ACME-101
  digest: 80d98a2be5686b00f7378237ec64417df0b4964c6e146d996ef2db3050032ffa
  executed: true
  action: created
  issueNumber: 100
  url: https://github.com/acme/widgets/issues/100
  operationId: specification-2b39170438ac43b37b5ebb110e110a11868e1255
  authorization: {"mode":"operator"}
```

Running the same command again reports `action: replayed` with the same issue instead of
creating a second one. To use an issue someone already wrote by hand, see
[adopting existing work](../getting-started/existing-repository.md).

## 3. Start the initiative

`start` checks the issue's specification digest and creates an isolated checkout on its own
branch, next to your repository:

```sh
npx comforge start ACME-101 --issue 100
```

```text [output]
comforge start
  initiative: ACME-101
  branch: agent/acme-101
  checkout: /…/widgets-agents/acme-101
  base: {"remote":"origin","branch":"main","sha":"f172f46f0bd612a56f81868330fe7dd663d7442b"}
  specification: {"issueNumber":100,"digest":"80d98a2be5686b00f7378237ec64417df0b4964c6e146d996ef2db3050032ffa"}
  …
  primaryCheckout: {"untouched":true,"trackedChanges":0,"untrackedFiles":2}
```

Your primary clone is left untouched. Writes: the checkout and local state; nothing on GitHub.

## 4. Commit and verify

Do the work in the checkout. Every commit carries the `Ticket:` trailer. Then verify from the
primary clone:

```sh
( cd ../widgets-agents/acme-101
  git add Makefile && git commit -m $'feat: widget command\n\nTicket: ACME-101' )
npx comforge verify ACME-101
```

```text [output]
comforge verify
  initiative: ACME-101
  commit: 363af6832ecb5026d48b61ab129b3b33cd81ab04
  tree: d69badbc196c628b9cdd61720ee6435fd3d816e0
  status: PASS
  at: 2026-12-08T11:17:28.847Z
  commands: [{"name":"test","exitStatus":0,"timedOut":false,"durationMs":14}]
  snapshot: false
```

`verify` ran the validation commands from the base branch's configuration on the committed head,
not on uncommitted files, and recorded the result against that commit and tree. If the head
moves, delivery refuses until you verify again. What the record proves, and how to read it
later: [verify evidence](verify-evidence.md).

## 5. Deliver

Delivery needs a completion result: a JSON record of what was done, checked against the
specification. `npx comforge complete --template implementation --outcome completed` prints a
skeleton. The one used here:

```json [result.json]
{ "contract": "acme-completion/v1", "issueType": "implementation", "outcome": "completed",
  "sourceRevision": "363af6832ecb5026d48b61ab129b3b33cd81ab04", "execution": { "runner": "my-agent", "model": "none" },
  "summary": "Adds the widget command.", "sections": { "changed_behavior": "make widget prints widget." },
  "findings": [], "changedArtifacts": ["Makefile"], "evidence": [],
  "validation": [{ "gate": "test", "command": "make test", "status": "PASS" }],
  "limitations": [], "nextSteps": [] }
```

Print the plan:

```sh
npx comforge deliver ACME-101 --title "Widget command" --result result.json
```

```text [output]
comforge deliver
  initiative: ACME-101
  executed: false
  delivery: planned
  stages: {"preflight":{"specification":{ … "status":"verified"},"capabilities":["issues:comment","pulls:update"]},"publish":{ … "push":"create-branch", … "pullRequest":{"action":"create","draft":false,"base":"main"}, … "authorization":"operator", …},"completion":{"action":"validated locally; published after the pull request is verified"}}
```

The plan is a branch push, a new pull request and a completion comment. Execute it:

```sh
npx comforge deliver ACME-101 --title "Widget command" --result result.json --execute
```

```text [output]
comforge deliver
  initiative: ACME-101
  executed: true
  delivery: complete
  attempt: 1
  pullRequest: 101
  stages: { … "completion":{"executed":true,"status":"published", … "comment":{"id":102,"url":"https://github.com/acme/widgets/issues/100#issuecomment-102","action":"created"}, …},"read_back":{"commentId":102,"integrity":"verified","current":true, …}}
```

Every write is recorded before it is sent, and the completion comment is read back after it is
posted (`read_back`).

<a id="what-comforge-never-does"></a>

## Verify the delivery

`status` reads the initiative's local record:

```sh
npx comforge status ACME-101
```

```text [output]
comforge status
  initiative: ACME-101
  stage: completed
  branch: agent/acme-101
  …
  lastValidation: {"commit":"363af6832ecb5026d48b61ab129b3b33cd81ab04", … "status":"PASS", …}
  lastPublication: {"commit":"363af6832ecb5026d48b61ab129b3b33cd81ab04","prNumber":101,"url":"https://github.com/acme/widgets/pull/101", …}
  lastCompletion: {"commit":"363af6832ecb5026d48b61ab129b3b33cd81ab04","issueNumber":100,"commentId":102, … "outcome":"completed","prNumber":101, …}
  …
```

`stage: completed`, with the same commit in the validation, the pull request and the completion
record, means the pull request carries exactly the head that passed. On GitHub you see one pull
request from `agent/acme-101` and one completion comment on issue #100.

Comforge stops here. It never merges, approves, deploys, requests a review or closes an issue.
Reviews it publishes are comments bound to a commit, never native approvals. People review and
merge on GitHub.

## Troubleshooting

| Symptom or code | Cause | Fix |
|---|---|---|
| `authorization-required`, "the trusted configuration sets no security.authorization" | no authorization mode on the base branch | the owner commits `security.authorization` to the base branch |
| `config-invalid`, "publishing a specification needs the issues:create capability in security.capabilities" | `issues:create` is not enabled | the owner adds it on the base branch |
| `doctor` reports `lifecycle.ready: false`, "ACME_TOKEN is not set; GitHub commands will refuse" | the credential is missing where the command runs | export it, or use `{"source": "gh"}` in `security.credentials` |
| `config-missing` | the configuration is not on the base branch | commit and push it first |
| `specification-invalid` | the issue body was edited after publication | publish a new specification |
| `validation-missing`, "The exact head has no snapshot validation" | `verify` has not passed on this exact head | run `npx comforge verify ACME-101` again |
| `policy-denied`, "commits without \"Ticket: ACME-101\"" | a commit in the checkout lacks the trailer | rewrite that commit with the trailer, then verify |
| `policy-denied`, "#101 is not merged; cleanup follows a merge" | `cleanup` ran before the merge | merge on GitHub first |

Every other code: [errors](../reference/errors.md).

### Interrupted writes

Every write is recorded before it is sent. If the answer is lost, the command exits 4
(`incomplete`): rerun the same command. When a write's outcome is unknown, settle it first with
`recover`. Without `--execute` it lists what it would reconcile. This output comes from the
interruption scenario, whose ticket is ACME-301:

```sh
npx comforge recover ACME-301 --json
```

```text [output]
{
  "executed": false,
  "initiative": "ACME-301",
  "operations": [
    { "kind": "pull.create", … "state": "succeeded" },
    { "kind": "issue.comment", "operationId": "completion-9db0342f985ac70df46670efe1f4912570ef86bf", "state": "indeterminate" }
  ],
  "unresolved": ["completion-9db0342f985ac70df46670efe1f4912570ef86bf"]
}
```

`recover --execute` looks for each recorded write on GitHub and settles it, and rerunning the
delivery then reuses what was found, such as the existing pull request. A write that a complete
search did not find stays `indeterminate`: check GitHub, then give it up explicitly with
`recover --abandon --execute`. Never edit or delete `.git/comforge/`.

This prevents duplicates for the operations Comforge records; it is not exactly-once. A write
that becomes visible on GitHub only after you have abandoned it can still be duplicated
([persistence and its limits](../concepts/persistence-and-reconciliation.md)).

![Terminal recording: a delivery loses its connection twice, a second agent recovers from the recorded state, and rerunning the delivery reuses the one pull request](../assets/demos/interrupted-recovery.svg)

More cases: [migration and recovery](../troubleshooting/migration-and-recovery.md).

## Clean up after the merge

```sh
npx comforge cleanup 101              # the plan
npx comforge cleanup 101 --execute    # removes the checkout and closes the local record
```

Whether branches are deleted too follows the `cleanup` section of your configuration
([configuration reference](../reference/configuration.md)).

## Next steps

- [Verify evidence](verify-evidence.md): read what an initiative recorded and write a report
  whose facts can't drift.
- Owner-signed grants instead of operator authorization:
  [authorization and trust](../security/authorization-and-trust.md) and
  [recipe 5](../recipes/05-owner-grants.md).
- The end-to-end script CI runs for this task: [recipe 1](../recipes/01-first-governed-initiative.md);
  for an interrupted delivery, [recipe 4](../recipes/04-interrupted-handover-and-recovery.md).
