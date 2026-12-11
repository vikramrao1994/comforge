import { fail } from "../errors.js";
import { parseInitiative, trustedBase } from "../repository.js";
import { policyProblems } from "../tdd/policy.js";
import { classificationProblems, recommend } from "../tdd/recommend.js";
import { verifiedSpecification } from "./lifecycle.js";
export async function tddRecommend(ctx, options) {
    const problems = classificationProblems(options.classification);
    if (problems.length > 0)
        fail("usage", `tdd recommend: ${problems[0]}; nothing was read`, { problems });
    if (options.expectDigest !== undefined && options.issue === undefined)
        fail("usage", "tdd recommend takes --expect-digest only with --issue");
    const { base, config: trusted, digest } = trustedBase(ctx.rt, ctx.repo.root, ctx.working());
    const initiative = parseInitiative(options.id, trusted);
    const specification = options.issue === undefined
        ? null
        : await verifiedSpecification(ctx, trusted, initiative.ticket, options, null, false);
    const record = await ctx.state.get(initiative.id);
    const active = record && !record.cleanedAt ? record : null;
    const policy = trusted.workflow.tdd;
    return {
        result: {
            ...recommend(initiative.id, trusted.workflow.tddRecommendation, options.classification, {
                base,
                configDigest: digest,
                trustedMode: policy.mode,
                policy: { ...policy, runner: policy.runner ?? null },
                problems: {
                    observe: policyProblems(policy, "observe"),
                    enforce: policyProblems(policy, "enforce"),
                },
                initiative: active
                    ? {
                        id: active.operationId,
                        pinnedMode: active.tdd?.mode ?? "off",
                        source: active.tdd?.source ?? null,
                    }
                    : null,
                specification,
            }),
        },
    };
}
