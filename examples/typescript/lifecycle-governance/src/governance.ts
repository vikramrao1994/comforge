// The integration code: what your own supervisor or tool runs before it lets an agent act.
// Everything here is pure: the caller passes the observations, the trusted keys and the clock.
// #region protocol
import {
  createGrantProtocol,
  createSpecificationProtocol,
  FactoryCoreError,
  type TrustedKey,
} from "@comforge/core";

// Trusted configuration: committed code, never read from an issue, a grant or an agent.
export const REPOSITORY = "acme/widgets";
export const specifications = createSpecificationProtocol({
  digestScheme: "acme-engineering-spec/v1",
  markerNamespace: "acme-factory",
  publisherName: "Acme Factory",
  publishToolName: "publish_specification",
});
export const grants = createGrantProtocol({
  grantScheme: "acme-engineering-grant/v1",
  repository: REPOSITORY,
  ticketPattern: /^ACME-[0-9]+$/,
  branchForTicket: (ticket) => `agent/${ticket.toLowerCase()}`,
});
// #endregion protocol

// #region authorize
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
// #endregion authorize
