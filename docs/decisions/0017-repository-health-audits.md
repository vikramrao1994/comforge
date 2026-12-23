# 0017 — Repository health audits are evidence from a pinned snapshot

Status: accepted.

Extends [0014](0014-local-dispatch.md) (what an authorization binds, and who may continue a held job) and
[0015](0015-dispatcher-desktop.md) (one more engine process). Keeps
[0001](0001-deterministic-governance.md): evidence authorizes nothing. Implemented for issue #216,
revisions 1 and 2 ([report](../reports/repo-health-001.md), [guide](../guides/audit-repository.md)).

## Context

Comforge starts from a specification. Nothing helped a developer find what is worth specifying, though
the facts existed: policy engines, `doctor`, committed knowledge, and agents that read well. Two risks
shaped the design. A health view invites a number that hides what was not checked. And the
dispatcher's agents are not sandboxed ([0014](0014-local-dispatch.md)), so "read-only" could not simply
be asserted for an agent.

## Decision

1. **The engine is part of `@comforge/cli`.** It orchestrates packages the CLI already loads
   (`validation`, `dispatch`), and Studio reaches everything through one CLI invocation per method
   ([0015](0015-dispatcher-desktop.md)). A new package would add a release identity and no boundary.
2. **An audit judges one commit, from Git objects.** Files are copied to a private temporary folder; no
   worktree, index, filter, hook or fsmonitor of the repository takes part. State lives in the user's
   state directory, so the checkout and its Git directory stay byte-identical.
3. **Existing engines decide; adapters normalize.** Each check says which adapter version and
   configuration judged. Missing facts are states (`incomplete`, `not-checked`, `not-applicable`), never
   a pass, and there is no score.
4. **A finding's identity excludes the commit, lines and wording.** `resolved` needs the same check to
   finish again under the same rules and configuration. Everything else is `unknown`.
5. **A deep audit's isolation is what the client is not given.** Claude Code starts with no built-in
   tool and a snapshot reader as its only MCP server, and must show exactly those tools in its first
   message. A client that cannot be started so is unavailable. There is no weaker fallback.
6. **Agent output is a claim.** Quotes are checked against the snapshot; high-risk claims need a second
   session that agrees; an unverified finding cannot become a draft.
7. **Remediation reuses the lifecycle.** A draft is text. Publication, authorization, dispatch,
   verification and delivery are the existing steps with their existing authority.
8. **A held job can be continued by hand (R2).** Takeover is an owner control: refused while a process,
   lease or delivery is unresolved, and it blocks every launch until the job is returned. The returned
   head goes through ordinary verification; a claimed success is never accepted.
9. **A launch profile is bound into the authorization (R2).** Model, effort and token limits come from
   documented client options within the trusted configuration, and are checked again at the launch. A
   forecast needs five comparable launches; otherwise it is unavailable.

## Alternatives rejected

- **A detached Git worktree as the snapshot**: writes the repository's Git metadata and runs its
  checkout filters.
- **Codex's read-only sandbox for deep audits**: it prevents writes, but its shell can read the whole
  disk, credentials included.
- **Running the repository's tests in an audit**: executing repository code needs isolation this
  product does not have.
- **An MCP tool that starts audits**: an agent could spend the owner's model account. Reports are
  readable through the CLI.
- **A webhook producer for audit events**: `audit events --format cloudevents` with stable ids can be
  forwarded by any scheduler, without another delivery path to secure.
- **Default maintainability limits**: a threshold the repository did not choose would read as its rule.

## Consequences

- Studio shows audits only with an engine of cli 0.29.0 and dispatch 0.9.0.
- A dispatcher before 0.9.0 refuses a grant that carries a launch profile.
- A deep audit depends on Claude Code's `--tools` and `--strict-mcp-config` options. If a later version
  changes them, the check on its first message refuses the result.
