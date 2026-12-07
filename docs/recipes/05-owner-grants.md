# Recipe 5 — owner authorization and scoped grants

<!-- recipe: {"world": "github"} -->

In `owner-grant` mode, holding the CLI and a GitHub token is not enough to write: each write
needs a grant signed by a key the owner put in the trusted configuration. A grant is bound to
the repository, ticket, issue, unedited specification digest, base commit, exact head and
branch, with an expiry (at most 7 days) and a number of attempts. `@comforge/cli` 0.14.1
(published).

**operator vs owner-grant.** `{"mode": "operator"}` is policy: whoever runs the CLI with the
token decides. `owner-grant` is enforcement **only if the agent cannot read the private key**:
sign on the owner's machine, never where the agent runs.

**How this page is tested.** CI runs every `sh` block in a throwaway clone of `acme/widgets`
whose GitHub is a local synthetic server. The test plays both roles, owner and agent, in one
shell; in real use the signing steps happen on the owner's machine.

## In TypeScript

`@comforge/core` decides lifecycle actions and verifies owner-signed grants without any I/O.
The complete project is [`examples/typescript/lifecycle-governance`](../../examples/typescript/lifecycle-governance/) (`@comforge/core` 0.3.0; Node.js ≥ 22.18 or Bun ≥ 1.4; CI installs it from npm and runs it on both). The owner and the
agent hold separate keys; the example generates them in memory and never writes or prints them.

<!-- snippet: examples/typescript/lifecycle-governance/src/main.ts#lifecycle -->
```ts [src/main.ts]
function publishDecision(validations: { commit: string; status: string }[]): string {
  const decision = evaluateLifecycleAction({
    action: "publish",
    evidence: { head: HEAD, validations },
  });
  if (decision.decision === "allow") return "allow";
  // "deny": the evidence breaks a rule. "insufficient_evidence": something required is missing.
  // Neither is ever an allow.
  return `${decision.decision} (${decision.reasons.map((r) => r.code).join(", ")})`;
}
```

<!-- snippet: examples/typescript/lifecycle-governance/src/owner.ts#sign -->
```ts [src/owner.ts]
/** Sign the protocol's exact signing bytes; the envelope is what the owner hands over. */
export function signGrant(grant: Grant, signer: Signer) {
  return {
    grant,
    keyId: signer.trusted.keyId,
    signature: sign(null, grants.signingBytes(grant), signer.privateKey).toString("base64url"),
  };
}
```

<!-- snippet: examples/typescript/lifecycle-governance/src/governance.ts#authorize -->
```ts [src/governance.ts]
export type Verdict = { allowed: true; mode: string } | { allowed: false; reason: string };

/**
 * May the agent take `action` under this grant? `envelope` is untrusted input (whatever the
 * agent or a file handed you); `trusted` comes from your own configuration.
 */
export function authorize(
  envelope: unknown,
  trusted: TrustedKey[],
  live: { ticket: string; issue: number; specDigest: string; baseSha: string },
  action: "launch-session" | "publish",
  now: Date,
): Verdict {
  try {
    const grant = grants.authorizeAction(
      envelope,
      trusted,
      {
        action,
        ticket: live.ticket,
        issue: live.issue,
        // From verifying the specification issue you just fetched (verifyPublishedSpecification).
        specification: { ticketId: live.ticket, digest: live.specDigest, digestMatches: true },
        revoked: false, // from your own revocation list
        attemptsUsed: 0, // from your own ledger
        baseSha: live.baseSha,
        ...(action === "publish" ? { candidateSha: "2".repeat(40), branch: "agent/acme-101" } : {}),
      },
      now,
    );
    return { allowed: true, mode: grant.mode };
  } catch (err) {
    if (err instanceof FactoryCoreError)
      return { allowed: false, reason: `${err.code}: ${err.message}` };
    throw err; // anything else is a bug, not a refusal
  }
}
```

Signing a grant for a real repository and using it to publish is a CLI workflow
(`comforge grant template` and `comforge grant sign`), shown below: the owner's key stays on the owner's machine.

**The numbered steps below** reproduce the flow from the shell. CI runs them exactly as written against the published packages. They are a reproducibility test, not the integration code to copy.

## 1. Owner: create a signing key

```sh recipe
cat > "$WORK/keygen.mjs" <<'EOF'
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { keyIdFor } from "@comforge/cli/authority";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
writeFileSync(process.argv[2], privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
console.log(JSON.stringify({ keyId: keyIdFor(publicKeyPem), publicKeyPem, label: "owner" }));
EOF
node "$WORK/keygen.mjs" "$ROOT/owner.key.pem" > "$WORK/trusted-key.json"
cat "$WORK/trusted-key.json"
```

The private key stays in `$ROOT/owner.key.pem`, outside the repository. Only the public key goes
into the configuration.

## 2. Owner: trust the key in the configuration

```sh recipe
cat > Makefile <<'EOF'
test:
	@echo "tests pass"
EOF
cat > comforge.config.json <<EOF
{
  "schema": "comforge-config/v1",
  "repository": { "owner": "acme", "name": "widgets", "baseBranch": "main", "remote": "origin",
                  "apiOrigin": "$COMFORGE_API_ORIGIN" },
  "validation": { "commands": [{ "name": "test", "run": ["make", "test"] }] },
  "specification": { "required": true, "digestScheme": "acme-spec/v1", "markerNamespace": "acme-spec",
                     "publisherName": "Acme Specs", "publishToolName": "acme_create_issue" },
  "completion": { "scheme": "acme-completion/v1", "markerNamespace": "acme-lifecycle",
                  "runner": { "id": "my-agent", "label": "my agent" } },
  "security": { "capabilities": ["pulls:create", "pulls:update", "issues:comment", "issues:create"],
                "credentials": { "source": "env", "variable": "ACME_TOKEN" },
                "authorization": { "mode": "owner-grant", "grantScheme": "acme-grant/v1",
                                   "trustedKeys": [$(cat "$WORK/trusted-key.json")] } }
}
EOF
git add Makefile comforge.config.json && git commit -qm "chore: owner-grant authorization" && git push -q origin main
comforge doctor --json --summary
```
<!-- recipe-expect: {"json": {"ok": true}} -->

A candidate branch cannot add a key or switch the mode: the trusted configuration is read from
the base branch, and `publish` refuses a candidate that edits it (`untrusted-config-change`).

## 3. Owner: sign a governance grant to publish the specification

Specification and review publication have no initiative yet, so their grant is a governance
grant. The dry run prints the unsigned template:

```sh recipe
printf 'Add a widget command.\n' > spec.md
comforge spec publish ACME-501 --title "ACME-501 — widget" --body-file spec.md --json > spec-plan.json
node -e 'const p=require("./spec-plan.json"); require("fs").writeFileSync(process.env.WORK+"/spec-grant.json", JSON.stringify(p.grantTemplate))'
comforge grant sign - --grant "$WORK/spec-grant.json" --key "$ROOT/owner.key.pem" --json > "$WORK/spec-grant.signed.json"
comforge spec publish ACME-501 --title "ACME-501 — widget" --body-file spec.md --grant "$WORK/spec-grant.signed.json" --execute --json > spec.json
ISSUE=$(node -p 'require("./spec.json").issueNumber')
```

## 4. Agent: work and verify (no grant needed: nothing is written to GitHub)

```sh recipe
comforge start ACME-501 --issue "$ISSUE" --json > start.json
CHECKOUT=$(node -p 'require("./start.json").checkout')
( cd "$CHECKOUT" && echo widget > widget.txt && git add . && git commit -qm $'feat: widget\n\nTicket: ACME-501' )
comforge verify ACME-501 --json --summary
```
<!-- recipe-expect: {"json": {"status": "PASS"}} -->

## 5. Agent: a write without a grant is refused

```sh recipe
comforge publish ACME-501 --title "Widget" --execute --json
```
<!-- recipe-expect: {"exit": 1, "json": {"error": "authorization-required"}} -->

## 6. Owner: sign a grant for exactly this head

```sh recipe
comforge grant template ACME-501 --hours 2 --json > "$WORK/grant.json"
comforge grant sign ACME-501 --grant "$WORK/grant.json" --key "$ROOT/owner.key.pem" --json > "$WORK/grant.signed.json"
```

## 7. Agent: publish with the grant

```sh recipe
comforge publish ACME-501 --title "Widget" --grant "$WORK/grant.signed.json" --execute --json --summary
```
<!-- recipe-expect: {"json": {"executed": true, "authorization.mode": "owner-grant"}} -->

A grant is spent one attempt at a time and never refunded. A new commit needs a new grant:
it is bound to the exact head. `security.authorization.revokedGrants` lists grant ids the owner
revoked.

## Errors

| Code | Cause |
|---|---|
| `authorization-required` | no `security.authorization` in the trusted configuration, or (owner-grant) no `--grant` |
| `unauthorized` | a grant that does not match the repository, ticket, issue, specification, head, branch, key or time, or has no attempts left |
| `command-scope-unsupported` (MCP) | cleanup with a grant format that cannot name a command; use a cleanup command grant (`grant template <ID> --command cleanup`) |

## Side effects, security, cleanup

- **Writes:** one issue, one branch push, one pull request. Grants and the private key are files
  you hold; Comforge never stores the private key.
- **The guarantee holds only if the agent cannot read the key.** Keep the key, the token and the
  agent in separate places.
- **Cleanup:** delete `owner.key.pem` from wherever you test; after a merge,
  `comforge grant template <ID> --command cleanup` scopes a grant to cleanup of that pull request.
