// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// 1. Lifecycle decisions over observed evidence: allow, deny, insufficient evidence.
// 2. An owner-signed grant: honoured for its action, refused for publication, refused when
//    tampered with, refused when signed by a key the verifier does not trust.
import { evaluateLifecycleAction } from "@comforge/core";
import { authorize, grants, REPOSITORY, specifications } from "./governance.ts";
import { createSigner, signGrant } from "./owner.ts";

// Synthetic observations. In a real integration each comes from your own trusted adapter (your
// Git, your forge API, your clock), never from an agent's claim.
const HEAD = "2".repeat(40);
const BASE = "1".repeat(40);
const NOW = new Date("2030-06-01T12:00:00.000Z");

// #region lifecycle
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
// #endregion lifecycle

console.log(`publish, head validated: ${publishDecision([{ commit: HEAD, status: "PASS" }])}`);
console.log(`publish, validation failed: ${publishDecision([{ commit: HEAD, status: "FAIL" }])}`);
console.log(`publish, never validated: ${publishDecision([])}`);
const merge = evaluateLifecycleAction({ action: "merge", evidence: {} });
console.log(
  `merge: ${merge.decision} (${merge.decision === "allow" ? "" : merge.reasons[0]?.code})`,
);

// Two roles, two keys. The verifier trusts only the owner's public key.
const owner = createSigner("owner");
const agent = createSigner("agent");
const trusted = [owner.trusted];

const spec = { ticketId: "ACME-101", title: "Rate-limit the export endpoint", body: "Ship it.\n" };
const live = {
  ticket: "ACME-101",
  issue: 12,
  specDigest: specifications.specificationDigest(spec),
  baseSha: BASE,
};

// #region grant
const grant = grants.grantSchema.parse({
  schema: "acme-engineering-grant/v1",
  grantId: "00000000-0000-4000-8000-000000000001",
  nonce: "a".repeat(32),
  repository: REPOSITORY,
  ticket: live.ticket,
  issue: live.issue,
  specDigest: live.specDigest,
  mode: "implementation", // work on the ticket; publication needs its own grant
  capabilities: [],
  base: { kind: "exact", sha: BASE },
  maxAttempts: 1,
  issuedAt: "2030-06-01T11:00:00.000Z",
  expiresAt: "2030-06-02T11:00:00.000Z",
});
const envelope = signGrant(grant, owner);
// #endregion grant

const show = (label: string, v: ReturnType<typeof authorize>) =>
  console.log(`${label}: ${v.allowed ? `authorized (${v.mode})` : `refused (${v.reason})`}`);

show("owner's grant, launch-session", authorize(envelope, trusted, live, "launch-session", NOW));
show("owner's grant, publish", authorize(envelope, trusted, live, "publish", NOW));
const tampered = { ...envelope, grant: { ...grant, capabilities: ["modify-workflows"] } };
show("tampered grant", authorize(tampered, trusted, live, "launch-session", NOW));
show(
  "grant signed by the agent",
  authorize(signGrant(grant, agent), trusted, live, "launch-session", NOW),
);
show(
  "owner's grant, after expiry",
  authorize(envelope, trusted, live, "launch-session", new Date("2030-06-03T00:00:00.000Z")),
);
