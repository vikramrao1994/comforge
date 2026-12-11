/**
 * `comforge tdd recommend <ticket>`: advisory. Reads the trusted base (as every policy read
 * does), local state, and with `--issue` the published specification; writes nothing: no state,
 * no checkout, no kept specification copy, no grant, no GitHub write, and no model call. The
 * owner still chooses the mode with `start --tdd`.
 */
import type { CommandContext } from "../context.ts";
import { fail } from "../errors.ts";
import { parseInitiative, trustedBase } from "../repository.ts";
import { policyProblems } from "../tdd/policy.ts";
import { type Classification, classificationProblems, recommend } from "../tdd/recommend.ts";
import { type CommandResult, verifiedSpecification } from "./lifecycle.ts";

export async function tddRecommend(
  ctx: CommandContext,
  options: {
    id: string;
    issue?: number;
    expectDigest?: string;
    classification: Classification;
  },
): Promise<CommandResult> {
  const problems = classificationProblems(options.classification);
  if (problems.length > 0)
    fail("usage", `tdd recommend: ${problems[0]}; nothing was read`, { problems });
  if (options.expectDigest !== undefined && options.issue === undefined)
    fail("usage", "tdd recommend takes --expect-digest only with --issue");
  const { base, config: trusted, digest } = trustedBase(ctx.rt, ctx.repo.root, ctx.working());
  const initiative = parseInitiative(options.id, trusted);
  const specification =
    options.issue === undefined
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
