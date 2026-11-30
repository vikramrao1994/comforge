/**
 * Cost: none — parses and checks a plan file
 *
 * A repository-001 plan is private to the repository it benchmarks: it holds the frozen
 * commit, the task questions, the run order and the exclusions. It lives at that repository's
 * boundary and is passed by path; this public harness never contains one. Its SHA-256 is what
 * the owner's authorization binds.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { ARMS } from "./arms.ts";

const Sha = z.string().regex(/^[0-9a-f]{40}$/);
const RelPath = z
  .string()
  .min(1)
  .max(400)
  .refine(
    (p) => !p.startsWith("/") && !p.split("/").includes("..") && !p.includes("\0"),
    "a repository-relative path",
  );
const TaskId = z.string().regex(/^[A-Z][A-Z0-9-]{0,15}$/);
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const AbsPath = z
  .string()
  .min(2)
  .max(400)
  .refine(
    (p) => p.startsWith("/") && !p.split("/").includes("..") && !p.includes("\0"),
    "an absolute path",
  );

/**
 * What a frozen plan expects, checked before any session starts and again in every session's
 * init event. The owner's signature binds the plan, so it binds these values too. A comparative
 * stage refuses to start without them.
 */
export const ExpectSchema = z
  .object({
    /** `git rev-parse HEAD:benchmarks` of the harness checkout, which must be clean there. */
    harnessTree: Sha,
    clientVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
    mcp: z
      .object({
        version: z.string().regex(/^\d+\.\d+\.\d+$/),
        /** Exactly the tools the server lists (unprefixed). */
        tools: z
          .array(z.string().regex(/^comforge_[a-z_]+$/))
          .min(1)
          .max(40),
        instructionsSha256: Sha256,
        listingSha256: Sha256,
      })
      .strict()
      .optional(),
    /** Arm E: the installed skills' file digests, and the guidance file's. */
    skills: z
      .array(z.object({ name: z.string(), sha256: Sha256 }).strict())
      .max(10)
      .default([]),
    guidanceSha256: Sha256.optional(),
    /** The skills the client itself lists in every arm that has the Skill tool (its bundled set). */
    clientSkills: z.array(z.string().min(1).max(80)).max(100).optional(),
    /** Per task: the prepared tree and inventory, and the knowledge index size. */
    prepared: z.record(
      TaskId,
      z
        .object({
          preparedTree: Sha,
          inventoryDigest: Sha256,
          index: z.object({ documents: z.number().int(), sections: z.number().int() }).strict(),
        })
        .strict(),
    ),
  })
  .strict();
export type Expect = z.infer<typeof ExpectSchema>;

export const TaskSchema = z
  .object({
    id: TaskId,
    question: z.string().min(20).max(4000),
    /** The task's own frozen commit, when not the plan's (a review task's head). */
    commit: Sha.optional(),
    /** A review task: verdict-bearing paths removed from base..commit, revisions tagged. */
    review: z
      .object({ base: Sha, hide: z.array(RelPath).min(1).max(50) })
      .strict()
      .optional(),
    /** Files placed in the run directory beside the repository, for example a specification. */
    attachments: z
      .record(z.string().regex(/^[A-Z][A-Za-z0-9-]{0,40}\.md$/), z.string().max(60_000))
      .optional(),
    /** Text that must not occur anywhere in the prepared repository's history. */
    forbiddenText: z.array(z.string().min(8).max(200)).max(20).optional(),
    /** At most this many sessions; usage of all of them counts toward the one run. */
    sessions: z.literal(1).default(1),
  })
  .strict();

export const PlanSchema = z
  .object({
    schema: z.literal("repository-001-plan/v1"),
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{2,63}$/),
    repository: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
    commit: Sha,
    exclude: z.array(RelPath).max(200),
    instructionFiles: z.array(RelPath).min(1).max(10),
    instructions: z.string().min(40).max(40_000),
    answerFormat: z.string().min(20).max(4000),
    tasks: z.array(TaskSchema).min(1).max(12),
    /** The arms this plan compares; every task runs once in each. Default: A–D. */
    arms: z
      .array(z.enum(ARMS))
      .min(1)
      .max(ARMS.length)
      .refine((a) => new Set(a).size === a.length, "distinct arms")
      .default(["A", "B", "C", "D"]),
    /** Client tools every arm gets beyond shell, read and search (the same list for all arms). */
    clientTools: z
      .array(z.enum(["ToolSearch", "Skill"]))
      .max(2)
      .default([]),
    /** Arm E: the pinned CLI's skill names to install. */
    skills: z
      .array(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/))
      .max(10)
      .default([]),
    /** Arm E: project instructions written as the checkout's `.claude/CLAUDE.md`. */
    guidance: z.string().min(20).max(6000).optional(),
    /** Further locations no session may read (key stores, transcripts, private notes). */
    denyRead: z.array(AbsPath).max(30).default([]),
    expect: ExpectSchema.optional(),
    smoke: z
      .object({ task: TaskSchema, arms: z.array(z.enum(ARMS)).min(1).max(ARMS.length) })
      .strict(),
    order: z
      .array(
        z
          .object({ runId: z.string().regex(/^[a-z0-9-]{3,40}$/), task: TaskId, arm: z.enum(ARMS) })
          .strict(),
      )
      .min(1)
      .max(48),
    limits: z
      .object({
        wallMsPerSession: z.number().int().min(60_000).max(3_600_000),
        inactivityMs: z.number().int().min(30_000).max(1_800_000),
        softMaxTurns: z.number().int().min(5).max(500),
        softMaxContextTokens: z.number().int().min(10_000).nullable(),
      })
      .strict(),
  })
  .strict()
  .superRefine((p, ctx) => {
    const ids = new Set(p.tasks.map((t) => t.id));
    const runIds = new Set<string>();
    for (const r of p.order) {
      if (!ids.has(r.task))
        ctx.addIssue({ code: "custom", message: `run ${r.runId} names unknown task ${r.task}` });
      if (runIds.has(r.runId))
        ctx.addIssue({ code: "custom", message: `duplicate run id ${r.runId}` });
      runIds.add(r.runId);
    }
    if (ids.has(p.smoke.task.id))
      ctx.addIssue({ code: "custom", message: "the smoke task must not be a comparative task" });
    for (const a of [...p.smoke.arms, ...p.order.map((r) => r.arm)])
      if (!p.arms.includes(a))
        ctx.addIssue({ code: "custom", message: `arm ${a} is not among the plan's arms` });
    if (p.arms.includes("E") !== p.skills.length > 0)
      ctx.addIssue({ code: "custom", message: "skills are named exactly when arm E is planned" });
    if (p.arms.includes("E") && !p.clientTools.includes("Skill"))
      ctx.addIssue({ code: "custom", message: "arm E needs the Skill client tool" });
    if (p.guidance !== undefined && !p.arms.includes("E"))
      ctx.addIssue({ code: "custom", message: "guidance is only for arm E" });
    if (p.expect) {
      const mcp = p.arms.some((a) => a === "C" || a === "D" || a === "E");
      if (mcp !== Boolean(p.expect.mcp))
        ctx.addIssue({
          code: "custom",
          message: "expect.mcp is set exactly when an MCP arm is planned",
        });
      const names = p.expect.skills.map((s) => s.name);
      if (JSON.stringify(names) !== JSON.stringify(p.skills))
        ctx.addIssue({
          code: "custom",
          message: "expect.skills must name the plan's skills in order",
        });
      if ((p.guidance !== undefined) !== (p.expect.guidanceSha256 !== undefined))
        ctx.addIssue({
          code: "custom",
          message: "expect.guidanceSha256 is set exactly when guidance is",
        });
      if (p.clientTools.includes("Skill") !== (p.expect.clientSkills !== undefined))
        ctx.addIssue({
          code: "custom",
          message: "expect.clientSkills is set exactly when Skill is a client tool",
        });
      for (const t of [...p.tasks.map((t) => t.id), p.smoke.task.id])
        if (!p.expect.prepared[t])
          ctx.addIssue({ code: "custom", message: `expect.prepared has no entry for ${t}` });
    }
    // Every task runs in every planned arm exactly once: no silent replacement, no extra run.
    for (const t of p.tasks)
      for (const a of p.arms) {
        const n = p.order.filter((r) => r.task === t.id && r.arm === a).length;
        if (n !== 1)
          ctx.addIssue({ code: "custom", message: `${t.id} × ${a} is planned ${n} times` });
      }
  });
export type Plan = z.infer<typeof PlanSchema>;
export type Task = z.infer<typeof TaskSchema>;

export function readPlan(file: string): { plan: Plan; digest: string } {
  const text = readFileSync(file, "utf8");
  return {
    plan: PlanSchema.parse(JSON.parse(text)),
    digest: createHash("sha256").update(text).digest("hex"),
  };
}

/** The runs of a stage: the smoke task in its arms, or the comparative order exactly. */
export function stageRuns(plan: Plan, stage: "smoke" | "comparative") {
  if (stage === "smoke")
    return plan.smoke.arms.map((arm) => ({
      runId: `smoke-${arm.toLowerCase()}`,
      task: plan.smoke.task,
      arm,
    }));
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  return plan.order.map((r) => ({ runId: r.runId, task: byId.get(r.task) as Task, arm: r.arm }));
}
