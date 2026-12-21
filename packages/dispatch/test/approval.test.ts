import { describe, expect, test } from "bun:test";
import { approvalOf } from "../src/approval.ts";

// Issue #206 R2: where an approval stands, from the job's own records only.
const now = Date.parse("2026-12-21T10:00:00Z");
const grant = (outcome: "applied" | "refused" | "deferred", reason?: string) => ({
  authorizationId: "a",
  keyId: null,
  via: "issue-comment" as const,
  outcome,
  ...(reason ? { reason } : {}),
  at: "2026-12-21T09:00:00Z",
});
const base = { terminal: false, reason: null, authorization: null, policy: null, grants: [], now };
const held = { expiresAt: "2026-12-21T12:00:00Z", launchesUsed: 0 };

describe("approval states", () => {
  test("pending, rejected with its reason, deferred", () => {
    expect(approvalOf(base)).toEqual({ state: "pending", reason: null });
    expect(approvalOf({ ...base, grants: [grant("refused", "policy-changed")] as never })).toEqual({
      state: "rejected",
      reason: "policy-changed",
    });
    expect(
      approvalOf({ ...base, grants: [grant("deferred", "authorization-conflict")] as never }).state,
    ).toBe("deferred");
  });
  test("accepted until work starts, then picked up; publication alone is none of these", () => {
    expect(
      approvalOf({ ...base, authorization: held, policy: { "claude-code": "approved" } }).state,
    ).toBe("accepted");
    expect(
      approvalOf({
        ...base,
        authorization: { ...held, launchesUsed: 1 },
        policy: { "claude-code": "approved" },
      }).state,
    ).toBe("picked-up");
  });
  test("expired, policy drift and a revoked grant ask for a new approval; a finished job is closed", () => {
    expect(
      approvalOf({ ...base, authorization: { ...held, expiresAt: "2026-12-21T09:59:00Z" } }),
    ).toEqual({ state: "expired", reason: "authorization-expired" });
    expect(
      approvalOf({ ...base, authorization: held, policy: { "claude-code": "changed" } }),
    ).toEqual({ state: "reapproval-required", reason: "policy-changed" });
    expect(
      approvalOf({ ...base, authorization: held, policy: { "claude-code": "unbound" } }).reason,
    ).toBe("policy-unbound");
    expect(
      approvalOf({ ...base, authorization: held, policy: {}, reason: "authorization-revoked" })
        .state,
    ).toBe("reapproval-required");
    expect(approvalOf({ ...base, terminal: true, authorization: held }).state).toBe("closed");
  });
});
