# Authorization and trust boundaries

Status: published.

An agent can edit any file in its checkout, including the file that says what it may do. So
Comforge never takes its rules from the checkout: it reads them from your base branch as merged,
and it decides every GitHub write it makes in code, before the request is sent. This page says
who decides a write, what is trusted, and what is outside Comforge's control.

## Who decides a write: operator or owner-grant

`security.authorization` in `comforge.config.json` names who may approve each write Comforge
makes to GitHub (a specification issue, a pull request, a comment):

| `security.authorization` | Who decides a write |
|---|---|
| unset / `null` | nobody: every write is refused (`authorization-required`) |
| `{ "mode": "operator" }` | whoever runs the CLI with the credential (policy, not enforcement) |
| `{ "mode": "owner-grant", … }` | the owner's Ed25519 signature per initiative and exact commit, with expiry ≤ 7 days and bounded attempts |

- **Operator** fits a person running the commands: holding the credential is the decision.
- **Owner-grant** fits an agent running the commands: each write needs a grant the owner signed
  with a private key, for that initiative and that exact commit. Keep the signing key out of
  the agent's reach; a key the agent can read protects nothing.

Writes are also limited to the capabilities listed in `security.capabilities` (for example
`pulls:create`, `issues:comment`); anything else is refused before a request is made.

## What is trusted: the base branch, not the checkout

Comforge reads its configuration from the base branch on the remote. A local edit, or a local
commit that was never merged, changes nothing about what Comforge allows. That is why setting
up a repository ends with the owner merging the configuration through normal review:

```mermaid
stateDiagram-v2
  accTitle: Onboarding states, from no configuration to governed writes
  accDescr: comforge doctor reports one state. Without a configuration it is uninitialized; with a configuration only in the working tree, a local plan; with a local commit that is not on the remote base branch, awaiting the trusted baseline. Once the configuration is merged and fetched, read-only use works. Without security.authorization on the base branch the state is awaiting owner authorization; with it, ready-read-only until the lifecycle blockers are fixed, then ready-governed.
  state "local-plan" as plan
  state "awaiting-trusted-<br/>baseline" as baseline
  state "awaiting-owner-<br/>authorization" as owner
  state "ready-read-only" as readonly
  state "ready-governed" as governed
  [*] --> uninitialized
  uninitialized --> plan: comforge init --write
  plan --> baseline: committed locally
  baseline --> owner: merged and fetched
  baseline --> readonly: merged with an authorization mode
  owner --> readonly: owner sets the mode on the base branch
  readonly --> governed: lifecycle blockers fixed
```

`npx comforge doctor --json` reports the state as `onboarding.state`, together with the next
step and, before `ready-governed`, the lifecycle blockers left (for example a missing credential
or capability). Read-only use (knowledge search, validation) works from
`awaiting-owner-authorization` on. The full setup is in
[onboarding](../getting-started/onboarding.md).

## Integrity, provenance and authority are three facts

A published specification carries all three, and they are never the same thing:

| Fact | What it says | What proves it |
|---|---|---|
| **Integrity** | the title and delimited body still hash to the digest the marker records | the specification digest, recomputed from what was read back |
| **Provenance** | the account or app the forge authenticated as the issue's author is one the repository's owner pinned | the forge's own account and app ids, weighed against a pinned policy (`verifySpecificationProvenance` in `@comforge/core`) |
| **Authority** | this exact unit of work may run, be delivered or be published | the owner's separate signed grant, bound to the exact issue, head, review digest and artifacts |

The digest is unkeyed, so integrity alone says a specification has not changed since its marker
was written, never that somebody you trust wrote it: anyone who can open an issue in the
repository can publish a marker whose digest matches their own text. Provenance closes that, and
closes it on immutable ids rather than logins, because a login is renameable and, once released,
reusable. Neither fact is an execution grant, and an accepted provenance never becomes one.

Where it is enforced today: the local dispatcher weighs a repository's pinned publishers at every
read of a specification — discovery, binding, and every recheck before a launch, a retry or a
delivery ([pin who may publish](../guides/local-dispatch.md#pin-who-may-publish-a-specification)).
Without a pinned policy nothing is weighed, which is the pre-0.4.0 behaviour and is why that
policy has an `observe` mode to adopt from.

## Boundaries the code enforces

- The configuration is read from the base branch, never the working tree.
- One branch is the base. It is the one that the configuration on the remote's default branch names, and the remote is
  asked for that branch each time before a credential is used. Where a checkout
  names another, every command that would trust it refuses (`BASE_AMBIGUOUS`): nothing starts, and no
  credential is sent to an address that configuration names. The owner can confirm a second base, such as a release
  branch, in the clone's own Git settings, where no commit reaches
  ([how](../getting-started/onboarding.md#when-two-branches-claim-to-be-the-base); cli 0.32.0+).
- The remote a configuration names has to be a remote of the clone (`REMOTE_UNKNOWN` otherwise), and its address may not
  come from a file of the working tree (`REMOTE_IN_TREE`).
- Artifacts are kept through github.com only. With another `apiOrigin` the artifact commands refuse, and the credential
  goes nowhere else.
- Validation runs without the GitHub credential and without the `gh` login in its environment.
- Writes are limited to `security.capabilities`; anything else is refused before a request.
- Issue, comment and PR text is returned as bounded **untrusted** text: it never authorizes,
  approves or changes a specification. A publisher a specification names in its own text, a label
  or a marker's author string is part of that text and is never weighed as identity.
- Advisory reviews are comments; Comforge never approves, merges or deploys.
- Release authorization for this repository's own packages is a separate, owner-signed authority
  ([release governance](../contributing/release-governance.md)).

## Bootstrap and policy changes

Nothing governed runs until the owner merges `comforge.config.json` to the base branch
([setup](../getting-started/onboarding.md)). Relaxing a policy needs the owner's acceptance for
that commit ([policy changes](../guides/secure-agent-changes.md#8-govern-changes-to-the-policies-themselves)).

## What it does not protect against

Anyone with write access using other tools: a push from a terminal, the GitHub web UI, or an
agent without Comforge's hook. Comforge governs the writes it makes, and in supported clients its
hook denies the direct ones it sees before they run; branch rulesets enforce the rest
([known limitations](../troubleshooting/known-limitations.md)).
