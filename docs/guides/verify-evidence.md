<a id="verify-evidence"></a>

# Read and verify an initiative's evidence

Read which commit an initiative validated, which pull request and completion record belong to
it, and what to do next, from the repository's records instead of an agent's memory. Then write
a report whose facts are generated from the commit and fail verification if anyone edits them.

```sh
npx comforge context --initiative ACME-301   # stage, validation, pull request, completion, next step; writes nothing
```

![Terminal recording: a delivered ticket's state is resumed, its report verifies against its manifest, an edit after delivery fails verification, and the report is found by search](../assets/demos/evidence-history.svg)

## Before you begin

- **Runtime and package:** Node.js 22.18 or later, or Bun 1.4 or later, with `@comforge/cli`
  0.18.2. The output on this page comes from that version against a local synthetic GitHub
  (`acme/widgets`), not github.com.
- **An initiative.** A ticket started with `comforge start`, as in
  [run a governed change](govern-writes.md). Run every command from the primary clone that holds
  its state, not from the initiative's checkout.
- **For reports:** an `evidence.reportDir` in the committed configuration, for example
  `"evidence": { "reportDir": "docs/comforge" }`.
- **Side effects:** `context`, `status` and `report verify` write nothing. `complete --status`
  reads the issue's comments from GitHub with the configured credential. `report observe`,
  `generate` and `manifest` write files into the initiative's checkout, and you commit them.
  Nothing is published.
- **Interfaces:** the CLI. Over MCP, every profile can read the same state with
  `comforge_context`, `comforge_status` and `comforge_evidence`
  ([MCP reference](../reference/mcp.md)).

<a id="resume-from-the-record-not-from-memory"></a>

## 1. Read the initiative's brief

A new session, or another agent, gets the ticket's stage, validation, pull request, completion
record and next step, each with the commit it applies to:

```sh
npx comforge context --initiative ACME-301
```

```text [output]
comforge context
  schema: comforge-brief/v1
  initiative: ACME-301
  stage: completed
  branch: agent/acme-301
  …
  progress: {"reported":["5a29307 docs: ACME-301 report","fab446f feat: widget command"],"trust":"untrusted","requirements":"unknown: compare the specification with the code and tests"}
  validation: {"status":"PASS","commit":"5a29307d8e2c497fbc8f9333dd3a70d4e023629d","at":"2026-12-08T11:19:22.999Z","ofHead":true}
  publication: {"prNumber":101,"url":"https://github.com/acme/widgets/pull/101","commit":"5a29307d8e2c497fbc8f9333dd3a70d4e023629d","ofHead":true}
  completion: {"issueNumber":100,"commentId":102,"outcome":"completed","commit":"5a29307d8e2c497fbc8f9333dd3a70d4e023629d","ofHead":true}
  delivery: {"attempt":1,"outcome":"complete","failedStage":null,"head":"5a29307d8e2c497fbc8f9333dd3a70d4e023629d"}
  …
  blockers: []
  next: {"action":"cleanup","why":"delivered; cleanup runs after the pull request merges"}
  …
```

`ofHead: true` says each record applies to the checkout's current head. Commit messages are
listed as `untrusted` progress: whether the requirements are met is for you to compare.
`--expand validation` adds the per-command results. State lives in the repository's lifecycle
records, not in a chat transcript.

<a id="validation-of-the-exact-commit"></a>

## 2. Check that validation ran on the exact commit

`verify` runs your validation commands from `comforge.config.json` on the committed head of the
ticket's checkout, not on uncommitted files, and records the result against that commit and
tree:

```sh
npx comforge verify ACME-301
```

```text [output]
comforge verify
  initiative: ACME-301
  commit: fab446f2b4185b39c638f3d380b702b09002e12a
  tree: 99f92b49f487c3eb0811503e5e86d13ffdb2f3a4
  status: PASS
  at: 2026-12-08T11:19:22.018Z
  commands: [{"name":"test","exitStatus":0,"timedOut":false,"durationMs":10}]
  snapshot: false
```

If the head moves, the brief says `ofHead: false` and `next: verify`, and delivery refuses until
you verify again. Writes: local state only.

## 3. Read the completion records on the issue

A delivered initiative leaves a completion record as a comment on its specification issue.
Read every record there, with its integrity:

```sh
npx comforge complete --status 100
```

```text [output]
comforge complete
  issue: 100
  note: Completion result. It reports work; it is not an approval, not a merge or deployment authorization, not an issue closure and not an authorization to execute anything. The current result per ticket is the newest verified one by the repository owner, a member or a collaborator that names the pull request's current head; integrity says the payload is intact, not who wrote it. …
  selection: complete
  …
  items: [{"commentId":102,"author":"acme-writer[bot]","authorAssociation":"NONE", … "ticketId":"ACME-301", … "integrity":"verified","trustedAuthor":false,"head":"not-checked", … "current":false, … "outcome":"completed", … "sourceRevision":"5a29307d8e2c497fbc8f9333dd3a70d4e023629d","pullRequest":{"number":101, …}, …}]
  current: []
```

`integrity: verified` says the record is intact. `current` lists a record only when its author
is the repository owner, a member or a collaborator and it names the pull request's current
head. In this synthetic run the writer is a bot with no association (`trustedAuthor: false`), so
`current` is empty.

<a id="reports-whose-facts-cant-drift"></a>

## 4. Write a report whose facts can't drift

Write the report before you deliver, so the pull request carries it. `observe` records what Git
and the lifecycle know about the candidate commit; `generate` builds the report's factual tables
from those observations and leaves placeholders for the narrative:

```sh
npx comforge report observe ACME-301
npx comforge report generate ACME-301 --type implementation --title "Widget command"
```

```text [output]
comforge report
  action: observe
  wrote: docs/comforge/evidence/ACME-301/observations.json
  …
  validation: PASS
  gates: [{"gate":"test","status":"PASS","detail":null}]
  …
comforge report
  action: generate
  mode: created
  wrote: docs/comforge/ACME-301-report.md
  type: implementation
  …
  problems: [{"problem":"section-not-written","section":"changed_behavior"},{"problem":"section-not-written","section":"limitations"}]
  next: write the narrative sections, then: comforge report manifest
```

`observe` refuses a dirty checkout. A gate that was never recorded is `NOT_RUN`, never a pass.
The generated tables sit between `comforge:observed` markers; you write only the sections
`problems` names. Then hash the report and its evidence into a manifest, commit both in the
checkout, and verify the new head:

```sh
npx comforge report manifest ACME-301 --type implementation
( cd ../widgets-agents/acme-301 && git add docs && git commit -m $'docs: ACME-301 report\n\nTicket: ACME-301' )
npx comforge verify ACME-301
```

```text [output]
comforge report
  action: manifest
  wrote: docs/comforge/evidence/ACME-301/manifest.json
  candidate: fab446f2b4185b39c638f3d380b702b09002e12a
  report: {"path":"docs/comforge/ACME-301-report.md","bytes":1788,"sha256":"a8a4990d5fdbe286664ab9fffd9a2cbde16f6e8665ed218bd1ddd3dafe89d5fd"}
  artifacts: 1
  next: commit the report and evidence, verify, then: comforge report verify
```

The manifest pins every file by SHA-256. Deliver as usual
([step 5 of the governed change](govern-writes.md#5-deliver)).

## Verify the report

```sh
npx comforge report verify ACME-301 --type implementation
```

```text [output]
comforge report
  action: verify
  verified: true
  head: 5a29307d8e2c497fbc8f9333dd3a70d4e023629d
  candidate: fab446f2b4185b39c638f3d380b702b09002e12a
  manifest: docs/comforge/evidence/ACME-301/manifest.json
  report: docs/comforge/ACME-301-report.md
  artifacts: 1
  problems: []
  notice: A verified report says its bytes and machine-filled facts are intact. It is not an approval.
```

At `HEAD`, the committed bytes equal the manifest, the generated tables equal the observations,
every required section is written, the candidate was validated, and only the report and its
evidence changed after the candidate. After delivery, edit the validation table by hand and
commit it, and the same command exits 1 and names each problem:

```text [output]
comforge report
  action: verify
  verified: false
  …
  problems: [{"path":"docs/comforge/ACME-301-report.md","problem":"sha256-mismatch"},{"problem":"region-edited","region":"gates"}]
```

The narrative is the author's text and nothing verifies it. To change a fact, change the code,
verify again and regenerate: `generate` replaces only the observed tables and keeps the
narrative.

## Troubleshooting

| Symptom or code | Cause | Fix |
|---|---|---|
| `not-found` | the command ran outside the primary clone that holds the initiative's state | run it from the primary clone |
| `evidence-missing`, "no manifest is committed at HEAD" | the manifest was not written or not committed | run `report manifest`, commit, then `report verify` |
| `sha256-mismatch`, `region-edited` | the report changed after its manifest, or a generated table was edited | regenerate from the observations, or revert the edit |
| `section-not-written` | a required narrative section still has its placeholder | write the section; `report verify` fails until every required section is written |
| brief shows `ofHead: false` and `next: verify` | a commit was added after validation | `npx comforge verify ACME-301` |
| brief shows `dirty-checkout` | uncommitted changes in the checkout | commit or remove them; verify and deliver act on a commit |
| `complete --status` shows `current: []` | no verified record by the owner, a member or a collaborator names the pull request's current head | check the author and the head in `items` |

Delivery records one validation gate, taken from the lifecycle ledger. Per-command gates in the
observations are not read by `deliver` yet: list them in the completion result's `validation`.
Every other code: [errors](../reference/errors.md).

<a id="old-evidence-kept-findable"></a>

## Find old evidence later

Delivered reports are ordinary committed Markdown, so `comforge knowledge search` finds them
later ([search your repository's decisions](find-decisions.md)). A repository that archives old
evidence files out of its working tree can still keep references resolvable:
`@comforge/validation` checks that each removed file is listed in a committed evidence manifest
and is still recoverable, byte for byte, from a retained commit. The archiving and any restore
are your repository's own tooling ([case study](../case-studies/reference-consumer.md)).

## Next steps

- [Run a governed change](govern-writes.md) from specification to pull request.
- Who may read and write, and what a record does not authorize:
  [protocols and authority](../concepts/protocols-and-authority.md).
- The end-to-end script CI runs for this task: [recipe 13](../recipes/13-evidence-report.md);
  the [recorded demo](../demos/evidence-history.md); resuming after an interruption:
  [recipe 4](../recipes/04-interrupted-handover-and-recovery.md).
