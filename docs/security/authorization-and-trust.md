# Authorization and trust boundaries

Status: published.

| `security.authorization` | Who decides a write |
|---|---|
| unset / `null` | nobody: every write is refused (`authorization-required`) |
| `{ "mode": "operator" }` | whoever runs the CLI with the credential (policy, not enforcement) |
| `{ "mode": "owner-grant", … }` | the owner's Ed25519 signature per initiative and exact commit, with expiry ≤ 7 days and bounded attempts |

Choose `owner-grant` when an agent, not a person, runs the commands — and keep the signing key
out of the agent's reach; a key the agent can read protects nothing.

Boundaries the code enforces:

- The configuration is read from the base branch, never the working tree.
- Validation runs without the GitHub credential and without the `gh` login in its environment.
- Writes are limited to `security.capabilities`; anything else is refused before a request.
- Issue, comment and PR text is returned as bounded **untrusted** text: it never authorizes,
  approves or changes a specification.
- Advisory reviews are comments; Comforge never approves, merges or deploys.
- Release authorization for this repository's own packages is a separate, owner-signed authority
  ([release governance](../contributing/release-governance.md)).

## The first trusted baseline

A repository has no trusted configuration until `comforge.config.json` is on its base branch.
Until then nothing governed runs: `start` and `publish` refuse with `config-missing`, the MCP
server refuses, and `doctor` reports `onboarding.state` as `local-plan` or
`awaiting-trusted-baseline`. Comforge never creates that first commit for you and never trusts a
working tree, a local commit or a pull request's head in its place. The owner merges it through
the repository's normal review, the same as any other change; from then on the base branch's copy
decides. A local plan, `init`'s detection and `doctor` work before it, and write nothing remote
([setting up a repository](../getting-started/onboarding.md); cli 0.20.0+, implemented,
unreleased).

## Accepting a relaxed policy

A change that weakens an architecture, hygiene or security policy (a `policy-change` finding)
needs the owner's acceptance for that exact commit, and a rationale, which is evidence, not the
acceptance ([govern policy changes](../guides/govern-policy-changes.md)):

| `security.authorization` | Who can accept it at `verify` |
|---|---|
| unset / `null` | nobody |
| `operator` | the operator, with `--reason` (policy, not enforcement) |
| `owner-grant` | the owner: a `validation` grant for the exact head with the `accept-validation-changes` capability, with `--reason` |

The policy that judges the change is the base branch's, so a candidate cannot remove the rule
that judges it.

What it does not protect against: anyone with write access using other tools. Use branch
rulesets for enforcement ([known limitations](../troubleshooting/known-limitations.md)).
