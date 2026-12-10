# Govern changes to your policies

Stop a change from quietly weakening the policies that judge it. Every change to an
architecture, hygiene or security policy, or to `comforge.config.json`, is compared with the
policy on the trusted base and classified; a change that relaxes enforcement blocks until the
repository owner accepts it for that exact commit.

```sh
npx comforge security check --base origin/main --head HEAD --require-trusted-policy
npx comforge verify ACME-101 --reason "why the change is safe" --grant grant.json
```

## Before you begin

- **Versions:** `@comforge/cli` 0.20.0 and `@comforge/validation` 0.7.0, unreleased candidates
  (implemented on `main`, not yet published). The output on this page comes from those sources.
- **A security policy on the base branch.** The rule below lives in `comforge.security.json`;
  `comforge init --policies security` proposes one that already includes it
  ([setup](../getting-started/onboarding.md)). A candidate's own copy is never used to judge it.
- **Writes:** none. `security check` and `verify` read Git and record local state.

## 1. Add the policy-change rule

In `comforge.security.json`, in an owner-reviewed change of its own:

```json
{ "id": "policy-change", "type": "policy-change", "action": "deny" }
```

By default it watches `comforge.architecture.json`, `comforge.hygiene.json`,
`comforge.security.json` and `comforge.config.json`. For other file names, set `paths` and name
each file's kind in `kinds` (`{"policies/arch.json": "architecture"}`). `"action": "warn"` makes it
advisory: findings are reported and nothing blocks.

## 2. See how a change is classified

A change that lets `delivery` import `service` in a Go service, checked against the base:

```sh
npx comforge security check --base origin/main --head HEAD --require-trusted-policy
```

```text [output]
comforge security check: fail — 1 blocking, 1 new, 0 existing, 0 baselined, 0 resolved
  evaluated 5dcb81b38256626fbe98d50205418dec9ba37b2e against 450c1eab1b7db89910daa48cc73263af5879b432; policy comforge.security.json from base (388276cc179b)
BLOCK [new] policy-change/relaxed comforge.architecture.json
  comforge.architecture.json (architecture) is relaxed compared with the trusted base: relaxed: adds import service
  was: sha256:9d060d19d53ba51c092de08eae517c608fa8b713fe197a07d5e7606fafe7a993 → now: sha256:274f1225a9b88fe824ea0472e8d200779e309754159e9b28bbe82d529492757b
  fix: Keep the policy, or state the rationale in the pull request and get the owner's explicit approval for this exact head.
Explain a finding: comforge security explain <type/code>
```

Both sides are parsed with the real schemas, so an omitted default and its explicit value are
the same. Rules and domains match by `id`, and lists such as `mayImport` compare as sets, so a
reorder is `equivalent`. The classification:

| Classification | When | Finding |
|---|---|---|
| `tightened` | only more is enforced: a rule, domain, scope, required check or validation command added; an allowance removed; an action raised | none |
| `equivalent` | the same policy written differently: order, defaults, descriptions | none |
| `relaxed` | only less is enforced: a rule, domain or validation command removed; an import, exception, exclusion, trusted endpoint, trusted key or capability added; `deny` lowered to `warn`, `error` to `warning`; a limit raised; writes authorized | `relaxed` |
| `mixed` | relaxed and tightened together | `mixed` |
| `unknown` | an effect the schema does not prove: a domain root moved, a validation command replaced, coverage, analyzer or limit settings changed, the base branch changed | `unknown` |
| deleted | the policy file is removed | `deleted` |

A candidate that does not parse is `unparseable` and blocks. `comforge security explain
policy-change/relaxed` prints the meaning and the fix of each code.

## 3. Accept a relaxation for one commit

The rationale is evidence for the reviewer, never the approval. In `verify`, when the only
blocking findings are `policy-change` findings:

- **Owner grant:** the owner signs a `validation` grant for this ticket's exact head with the
  `accept-validation-changes` capability ([authorization](../security/authorization-and-trust.md)):

  ```sh
  npx comforge grant template ACME-101 --json > grant.json   # set mode "validation", validation.candidateSha, capabilities
  npx comforge grant sign ACME-101 --grant grant.json --key owner.pem --json > signed.json   # on the owner's machine
  npx comforge verify ACME-101 --reason "delivery reuses the request builder" --grant signed.json
  ```

- **Operator mode:** `verify --reason TEXT` records the operator's decision and the rationale.
  Operator mode is a policy, not an enforcement: whoever runs the CLI decides.
- **No `security.authorization`:** nothing can be accepted; the result stays `FAIL`.

`verify` records `security.approval` (the mode, the reason, the grant's key and envelope digest,
and the finding ids) beside the result, bound to the head. A new commit is a new head: the grant
no longer covers it and the check runs again. Any other blocking finding keeps the result
`FAIL`, whatever the rationale.

## Verify the gate holds

- A candidate that removes the `policy-change` rule from its own `comforge.security.json` is
  still judged by the base's policy, and the edit is reported as `self-protection/policy-modified`.
- `npx comforge doctor` reports the `policy-governance` capability `active` (`GATE_ON_BASE`) only
  when the rule is in the security policy on the base branch.

## Troubleshooting

- **`unknown` for a change you know is safe:** the classification does not guess. State why in
  the pull request; the owner accepts it like a relaxation, or you split the change.
- **CI shows the finding but the job passes:** this repository's CI runs `security check` as an
  advisory step (`continue-on-error`). Advisory output never enforces; `verify` and a required
  CI job do.
- **`grant refused: … accept-validation-changes`:** the grant lacks the capability; the owner
  signs a new one.
- **`grant refused: The validation grant is for another commit`:** the head moved after the
  grant was signed.

## Next steps

- [Secure agent changes](secure-agent-changes.md): the other rules of the security policy.
- [Enforce architecture boundaries](enforce-architecture.md).
- [Policy as data](../concepts/repository-policy.md).
