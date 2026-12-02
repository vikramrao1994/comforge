# Govern agent writes

Letting an agent open pull requests is useful. Letting it write anything, any time, on whatever
its prompt remembers, is not. Comforge puts every GitHub write it makes behind rules your
repository states and a person controls.

## Every write starts as a plan

```sh
npx comforge deliver ACME-101 --title "Widget command" --result result.json            # prints the plan
npx comforge deliver ACME-101 --title "Widget command" --result result.json --execute  # does it
```

Each Comforge command that writes to GitHub (publishing a specification, delivering a pull
request, posting a completion record or a review) does nothing without `--execute`. These rules
cover Comforge's own commands. An agent with its own GitHub token can still use that token
directly, which is why credentials and branch protection stay your job.

## Who may execute

Your committed configuration names an authorization mode:

- **operator:** whoever runs the command on this machine may execute;
- **owner-grant:** each write needs a grant the repository owner signed with an Ed25519 key,
  scoped to one commit, one command, an expiry (at most seven days) and a number of attempts.

The configuration is trusted only from the base branch, so a branch can't loosen its own rules.
Capabilities such as `issues:create` are off until the owner adds them.

## What Comforge never does

It never merges, approves, deploys, requests a review or closes an issue. Reviews it publishes
are comments bound to a commit, never native approvals.

## Interrupted writes

Every write is recorded before it is sent. If the answer is lost, the command exits 4.
`comforge recover` looks for each recorded write on GitHub and settles it, and rerunning the same
command then reuses what was found, such as the existing pull request. This prevents duplicates
for the operations Comforge records; it is not exactly-once. A write that becomes visible on
GitHub only after you have abandoned it can still be duplicated
([persistence and its limits](../concepts/persistence-and-reconciliation.md)).

![Terminal recording: a delivery loses its connection twice, a second agent recovers from the recorded state, and rerunning the delivery reuses the one pull request](../assets/demos/interrupted-recovery.svg)

[Authorization and trust](../security/authorization-and-trust.md) ·
[owner grants, recipe 5](../recipes/05-owner-grants.md) ·
[recovery, recipe 4](../recipes/04-interrupted-handover-and-recovery.md) ·
[persistence](../concepts/persistence-and-reconciliation.md)
