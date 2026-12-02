# Verify evidence

"The agent said the tests passed" is not evidence. A commit hash, the commands that ran on it
and a report whose facts nobody edited afterwards are.

![Terminal recording: a delivered ticket's state is resumed, its report verifies against its manifest, an edit after delivery fails verification, and the report is found by search](../assets/demos/evidence-history.svg)

## Validation of the exact commit

```sh
npx comforge verify ACME-301
```

Your validation commands from `comforge.config.json` run on the committed head of the ticket's
checkout, not on uncommitted files. The result is recorded against that commit and tree. If the
head moves, delivery refuses until you verify again.

## Reports whose facts can't drift

```sh
npx comforge report observe ACME-301                    # facts of the candidate commit
npx comforge report generate ACME-301 --type implementation --title "Widget command"
# …write the narrative sections…
npx comforge report manifest ACME-301 --type implementation
npx comforge report verify ACME-301 --type implementation
```

The facts are generated from the commit; you write only the narrative. The evidence manifest
pins every file by SHA-256. After delivery, an edited fact or a changed byte fails
`report verify` with the problem named ([recipe 13](../recipes/13-evidence-report.md)).

## Resume from the record, not from memory

```sh
npx comforge context --initiative ACME-301
```

A new session, or another agent, gets the ticket's stage, validation, pull request, completion
record and next step, each with the commit it applies to. State lives in the repository's
lifecycle records, not in a chat transcript
([recipe 4](../recipes/04-interrupted-handover-and-recovery.md)).

## Old evidence, kept findable

Delivered reports are ordinary committed Markdown, so `comforge knowledge search` finds them
later. A repository that archives old evidence files out of its working tree can still keep
references resolvable: `@comforge/validation` checks that each removed file is listed in a
committed evidence manifest and is still recoverable, byte for byte, from a retained commit. The
archiving and any restore are your repository's own tooling ([case study](../case-studies/reference-consumer.md)).

[Recorded demo](../demos/evidence-history.md) ·
[protocols](../concepts/protocols-and-authority.md)
