/**
 * Issue #208 §5: the presentation contract. The committed JSON fixture is exactly the module's
 * output (a consumer in another framework reads the fixture); every canonical job state maps to
 * one visual state; an out-of-date read never shows work; a pull request waiting for the person
 * is "review"; nothing in the contract is a secret, a path or a grant.
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { presentationContract, STATES, visualState } from "../contract.ts";
import { job } from "./fake.ts";

// Read from the package root (Vitest runs there), as the design test reads its sources.
const FIXTURE = "contract/presentation-v1.json";

describe("presentation contract v1", () => {
  test("the committed fixture is the module's output (regenerate it with `bun scripts/contract.ts`)", () => {
    expect(JSON.parse(readFileSync(FIXTURE, "utf8"))).toEqual(JSON.parse(JSON.stringify(presentationContract())));
  });
  test.each([
    ["awaiting_authorization", {}, "waiting"],
    ["ready", {}, "queued"],
    ["claimed", {}, "preparing"],
    ["running", {}, "working"],
    ["running", { intervention: { requestId: "r", kind: "question", state: "pending" } }, "needs-input"],
    ["blocked", { reason: "preflight-failed" }, "blocked"],
    ["verifying", {}, "verifying"],
    ["delivering", {}, "delivering"],
    ["completed", { pullRequest: 7, cleanup: { state: "awaiting-merge" } }, "review"],
    ["completed", { pullRequest: 7, cleanup: { state: "cleaned" } }, "completed"],
    ["failed", {}, "failed"],
    ["cancelled", {}, "cancelled"],
    ["uncertain", {}, "unknown"],
    ["something-new", {}, "unknown"],
  ])("%s %o → %s", (state, over, visual) => {
    expect(visualState(job({ state, ...over } as never), { stale: false })).toBe(visual);
  });
  test("an out-of-date read shows no work", () => {
    expect(visualState(job({ state: "running" }), { stale: true })).toBe("stale");
    expect(STATES.stale.active).toBe(false);
  });
  test("every tone has words and an icon; only verified kinds and completion are green", () => {
    for (const [k, s] of Object.entries(STATES)) {
      expect([k, s.label.length > 0, s.icon.startsWith("i-lucide-")]).toEqual([k, true, true]);
      if (s.tone === "ok") expect(k).toBe("completed");
    }
  });
  test("nothing in it is a credential, a path or a grant", () => {
    const text = JSON.stringify(presentationContract());
    expect(text).not.toMatch(/\/Users\/|\/home\/|ghp_|gho_|github_pat_|-----BEGIN|"envelope"|"grant"/);
  });
});
