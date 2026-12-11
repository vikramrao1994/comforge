/**
 * `policy-change`: classifies what a change does to a policy file against the trusted base
 * (tightened, relaxed, equivalent, mixed or unknown; see `policyDiff.ts`). A relaxed, mixed or
 * unknown change is a finding at the rule's action. A rationale is evidence for the reviewer, not
 * an approval: accepting the finding is the owner's decision (an owner grant with
 * `accept-validation-changes` at `comforge verify`, or the repository's review path).
 */

import { PolicyError } from "../../policy.ts";
import { diffPolicy, type PolicyKind, policyKindOf } from "../../policyDiff.ts";
import type { SecurityRule } from "../policy.ts";
import { type RawFinding, type RuleType, Unparseable } from "./types.ts";

type PolicyRule = Extract<SecurityRule, { type: "policy-change" }>;

/** Changes listed in one finding's message; the rest are counted. */
const LISTED = 8;

export const policyChange: RuleType<PolicyRule> = {
  compare(path, before, after, rule) {
    const kind = (rule.kinds[path] as PolicyKind | undefined) ?? policyKindOf(path);
    if (!kind)
      return [
        {
          code: "unsupported",
          path,
          message: `${path} is watched as a policy file, but its kind is unknown; set kinds["${path}"]`,
          confidence: "semantic",
        },
      ];
    let diff: ReturnType<typeof diffPolicy>;
    try {
      diff = diffPolicy(kind, path, before, after);
    } catch (error) {
      if (error instanceof PolicyError)
        throw new Unparseable(
          `${error.message}${error.issues.length ? ` (${error.issues.slice(0, 3).join("; ")})` : ""}`,
        );
      throw error;
    }
    const c = diff.classification;
    if (c !== "relaxed" && c !== "mixed" && c !== "unknown") return [];
    const code = after === undefined ? "deleted" : c;
    const shown = diff.changes
      .filter((x) => x.effect !== "tightened" || c === "mixed")
      .slice(0, LISTED)
      .map((x) => `${x.effect}: ${x.detail}`);
    const more = diff.changes.length - shown.length;
    const finding: RawFinding = {
      code,
      path,
      // Identity is the exact transition: a new head digest is a new finding, so an approval of
      // one candidate never carries over to another.
      subject: `${diff.base.digest ?? "absent"}..${diff.head.digest ?? "absent"}`,
      message: `${path} (${kind}) is ${code === "deleted" ? "deleted" : c} compared with the trusted base: ${shown.join("; ")}${more > 0 ? `; and ${more} more` : ""}`,
      confidence: "semantic",
      evidence: {
        before: `sha256:${diff.base.digest ?? "absent"}`,
        after: `sha256:${diff.head.digest ?? "absent"}`,
      },
      remediation:
        c === "unknown"
          ? "State why the change is safe in the pull request and get the owner's explicit approval; an effect that cannot be proved is never accepted as safe."
          : "Keep the policy, or state the rationale in the pull request and get the owner's explicit approval for this exact head.",
    };
    return [finding];
  },
};
