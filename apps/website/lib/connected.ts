/**
 * The homepage's connected-agents chapter (#165), as typed facts for `AgentRelay` and
 * `ClientPaths`.
 *
 * Source: the connected-agents demo (docs/demos/connected-agents.md and its structured evidence in
 * docs/demos/data/connected-agents.json), recorded by tooling/demos/demos.ts with the published
 * CLI and MCP server against a local synthetic GitHub and re-recorded by CI on every pull request.
 * Each stage is the transcript's own narration ("1. Plan · planning client · MCP · principal
 * planner: …") and the whole recorded steps under it; nothing is written here by hand.
 *
 * Joins are checked, not assumed: the digest the planner published is the one the coding agent
 * started with and the one the issue still verifies; the commit that passed is the pull request's
 * head, the commit the reviewer read in the evidence and the head its review is bound to; the
 * read-only principal's write was refused; the review verifies. Anything missing or inconsistent is
 * a build problem naming the file.
 *
 * The repository case (evidence/homepage-006/repository-case.json) is the same path on this
 * repository, read from GitHub with the published CLI; what it did not record is stated, never
 * filled in.
 */
import { z } from "zod";
import { displayCommand, parseTranscript, type Step } from "./session";

export const CONNECTED_DEMO = "docs/demos/connected-agents.md";
export const CONNECTED_DATA = "docs/demos/data/connected-agents.json";
export const REPOSITORY_CASE = "evidence/homepage-006/repository-case.json";
export const SWITCH_TRIAL = "evidence/agent-interop-001/trial.json";

export class ConnectedProblem extends Error {}

export interface Principal {
  id: string;
  profiles: string[];
  tools: number;
  writes: string[];
}

export interface RelayCommand {
  command: string[];
  output: string[];
  exit: number;
}

export interface Stage {
  id: "plan" | "build" | "verify" | "deliver" | "review";
  n: number;
  label: string;
  /** Who acts: "planning client", "coding agent", "review client". */
  actor: string;
  /** How it reaches the repository: "MCP", "CLI, local checkout", … */
  transport: string;
  /** The MCP host's principal, or null where the step runs locally through the CLI. */
  principal: string | null;
  action: string;
  commands: RelayCommand[];
  /** The value the stage is bound to, shown as an evidence packet. */
  packet: { label: string; value: string };
}

export interface Connected {
  principals: Principal[];
  stages: Stage[];
  refused: { principal: string; tool: string; line: string; exit: number };
  verified: string;
  transcript: string;
  packages: Record<string, string | null>;
}

const STAGE_IDS = ["plan", "build", "verify", "deliver", "review"] as const;
const NARRATION = /^(\d)\. (\w+) · ([^·]+?) · ([^·:]+?)(?: · principal (\w+))?: (.+)$/;

function only<T>(items: T[], what: string): T {
  if (items.length !== 1)
    throw new ConnectedProblem(`${CONNECTED_DEMO}: expected one ${what}, found ${items.length}`);
  return items[0] as T;
}
function match(lines: string[], pattern: RegExp, what: string): string {
  return only(
    lines.map((l) => l.match(pattern)?.[1]).filter((v): v is string => v !== undefined),
    what,
  );
}

const Evidence = z.object({
  schema: z.literal("comforge-demo-evidence/v1"),
  packages: z.record(z.string(), z.string().nullable()),
  records: z.object({
    plan: z.object({
      json: z.object({
        ok: z.literal(true),
        data: z.object({ digest: z.string(), issueNumber: z.number() }),
      }),
    }),
    review: z.object({
      json: z.object({
        ok: z.literal(true),
        data: z.object({ reviewedHead: z.string(), digest: z.string(), pullRequest: z.number() }),
      }),
    }),
    status: z.object({
      json: z.object({
        specification: z.object({ digest: z.string(), issueNumber: z.number() }),
        lastValidation: z.object({ commit: z.string(), status: z.string() }),
        lastPublication: z.object({ commit: z.string(), prNumber: z.number() }),
      }),
    }),
  }),
});

/** The steps under each narration line; a step with no narration belongs to the stage before it. */
function group(steps: Step[]) {
  const head: Step[] = [];
  const stages: { note: string; steps: Step[] }[] = [];
  let tail: { note: string; steps: Step[] } | null = null;
  for (const s of steps) {
    const numbered = s.notes.find((n) => NARRATION.test(n));
    if (numbered) {
      tail = { note: numbered, steps: [s] };
      stages.push(tail);
    } else if (s.notes.some((n) => /^[A-Z]/.test(n)) && stages.length === STAGE_IDS.length) {
      // After the last numbered stage, an unnumbered note starts the host's permission checks.
      tail = null;
      head.push(s);
    } else if (tail) tail.steps.push(s);
    else head.push(s);
  }
  return { head, stages };
}

export function buildConnected(read: (rel: string) => string): Connected {
  const steps = parseTranscript(read(CONNECTED_DEMO), CONNECTED_DEMO);
  const evidence = Evidence.safeParse(JSON.parse(read(CONNECTED_DATA)));
  if (!evidence.success)
    throw new ConnectedProblem(
      `${CONNECTED_DATA}: ${evidence.error.issues[0]?.message ?? "invalid"}`,
    );
  const rec = evidence.data.records;
  const { head, stages: grouped } = group(steps);

  // The host's principals: their profiles from the host program, their tools from what each listed.
  const hostProgram = only(
    head.filter((s) => s.command[0]?.startsWith("sed -n '/^const PRINCIPALS/")),
    "principal map",
  );
  const listing = only(
    head.filter((s) => s.command[0]?.includes("--tools")),
    "tool listing",
  );
  const principals: Principal[] = hostProgram.output
    .map((l) => l.match(/\{ id: "(\w+)", profiles: \[([^\]]*)\]/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => {
      const id = m[1] as string;
      const line = match(listing.output, new RegExp(`^(${id}: .+)$`), `tool listing of ${id}`);
      const [, tools, writes] = line.match(/^\w+: (\d+) tools; writes: (.+)$/) ?? [];
      if (!tools || !writes)
        throw new ConnectedProblem(`${CONNECTED_DEMO}: unreadable listing "${line}"`);
      return {
        id,
        profiles: [...(m[2] as string).matchAll(/"([\w-]+)"/g)].map((p) => p[1] as string),
        tools: Number(tools),
        writes: writes === "none" ? [] : writes.split(", "),
      };
    });
  if (principals.length < 2)
    throw new ConnectedProblem(`${CONNECTED_DEMO}: fewer than two principals recorded`);

  if (grouped.length !== STAGE_IDS.length)
    throw new ConnectedProblem(
      `${CONNECTED_DEMO}: expected ${STAGE_IDS.length} numbered stages, found ${grouped.length}`,
    );
  const out = (s: Step): RelayCommand => ({
    command: displayCommand(s.command),
    output: s.output,
    exit: s.exit,
  });
  const all = (i: number) => grouped[i]?.steps ?? [];
  const lines = (i: number) => all(i).flatMap((s) => s.output);

  // Values, each from the recorded output of its own stage.
  const digest = match(lines(0), /^ {2}digest: ([0-9a-f]{64})$/, "published digest");
  const issue = Number(match(lines(0), /^ {2}issue: (\d+)$/, "published issue"));
  const started = match(lines(1), /"digest":"([0-9a-f]{64})"/, "started digest");
  const branch = match(lines(1), /"branch":"([^"]+)"/, "branch");
  const commit = match(lines(2), /^ {2}"commit": "([0-9a-f]{40})",$/, "verified commit");
  const status = match(lines(2), /^ {2}"status": "([A-Z]+)",$/, "verify status");
  const pullRequest = Number(match(lines(3), /^ {2}pullRequest: (\d+)$/, "pull request"));
  const issueVerified = match(lines(4), /^ {2}digestMatches: (\w+)$/, "issue digest check");
  const prHead = match(lines(4), /^ {2}head: ([0-9a-f]{40})$/, "pull request head");
  const evidenceCommit = match(lines(4), /^ {2}commit: ([0-9a-f]{40})$/, "evidence commit");
  const reviewedHead = match(lines(4), /^ {2}reviewedHead: ([0-9a-f]{40})$/, "reviewed head");

  const problems: string[] = [];
  if (started !== digest)
    problems.push(`the coding agent started with ${started}, not the published ${digest}`);
  if (issueVerified !== "true") problems.push("the issue's specification no longer verifies");
  if (status !== "PASS") problems.push(`verify recorded ${status}`);
  for (const [what, v] of [
    ["pull request head", prHead],
    ["evidence commit", evidenceCommit],
    ["reviewed head", reviewedHead],
  ] as const)
    if (v !== commit) problems.push(`the ${what} ${v} is not the verified commit ${commit}`);
  if (rec.plan.json.data.digest !== digest || rec.status.json.specification.digest !== digest)
    problems.push("the recorded evidence names another specification digest");
  if (
    rec.status.json.lastPublication.commit !== commit ||
    rec.status.json.lastPublication.prNumber !== pullRequest
  )
    problems.push("the recorded publication is not the verified commit's pull request");
  if (rec.review.json.data.reviewedHead !== commit)
    problems.push("the recorded review is bound to another head");

  // The permission checks after the stages: a read-only principal's write, then the review verified.
  const refusedStep = only(
    head.filter((s) => s.exit !== 0),
    "refused step",
  );
  const refusedLine = only(refusedStep.output, "refusal line");
  const [, rp, rt] = refusedLine.match(/^(\w+) → (\w+): refused/) ?? [];
  if (!rp || !rt) problems.push(`the refusal reads "${refusedLine}"`);
  const writer = principals.find((p) => p.id === rp);
  if (writer?.writes.includes(rt as string))
    problems.push(`${rp} lists ${rt}, yet the call was refused`);
  const verified = match(
    head.flatMap((s) => s.output),
    /^(\w+ {2}integrity verified {2}head [0-9a-f]{12} {2}stale false)$/,
    "verified review",
  );
  if (problems.length) throw new ConnectedProblem(`${CONNECTED_DEMO}: ${problems.join("; ")}`);

  const short = (s: string) => `${s.slice(0, 12)}…`;
  const packets: Stage["packet"][] = [
    { label: `issue #${issue} · digest`, value: short(digest) },
    { label: `${branch} · digest checked`, value: short(started) },
    { label: `verify ${status} · commit`, value: short(commit) },
    { label: `pull request #${pullRequest} · head`, value: short(commit) },
    { label: "review bound to head", value: short(reviewedHead) },
  ];
  const stages = grouped.map((g, i): Stage => {
    const [, n, label, actor, transport, principal, action] = g.note.match(
      NARRATION,
    ) as RegExpMatchArray;
    return {
      id: STAGE_IDS[i] as Stage["id"],
      n: Number(n),
      label: label as string,
      actor: (actor as string).trim(),
      transport: (transport as string).trim(),
      principal: principal ?? null,
      action: action as string,
      commands: g.steps.map(out),
      packet: packets[i] as Stage["packet"],
    };
  });
  return {
    principals,
    stages,
    refused: {
      principal: rp as string,
      tool: rt as string,
      line: refusedLine,
      exit: refusedStep.exit,
    },
    verified,
    transcript: CONNECTED_DEMO,
    packages: evidence.data.packages,
  };
}

const RepositoryCase = z.object({
  schema: z.literal("comforge-evidence-repository-case/v1"),
  readAt: z.string(),
  steps: z
    .array(
      z.object({
        stage: z.enum(["plan", "build", "evidence", "review"]),
        principal: z.string().optional(),
        transport: z.string().optional(),
        recorded: z.boolean().optional(),
        note: z.string().optional(),
        record: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .length(4),
});

export interface RepositoryCaseFacts {
  issue: number;
  pullRequest: number;
  files: number;
  pulledVerified: number;
  screenshots: number;
  screenshotCommit: string;
  mergedHead: string;
  reviewRecorded: boolean;
  source: string;
}

/** The same path on this repository (#162 → #163), from the committed case record. */
export function buildRepositoryCase(read: (rel: string) => string): RepositoryCaseFacts {
  const parsed = RepositoryCase.safeParse(JSON.parse(read(REPOSITORY_CASE)));
  if (!parsed.success)
    throw new ConnectedProblem(
      `${REPOSITORY_CASE}: ${parsed.error.issues[0]?.message ?? "invalid"}`,
    );
  const [plan, build, ev, review] = parsed.data.steps;
  const p = plan?.record as { issue: number; artifacts: { trusted: boolean }[] };
  const b = build?.record as { pulledVerified: number };
  const e = ev?.record as {
    pullRequest: number;
    screenshotsAfter: { count: number; commit: string };
    mergedHead: string;
  };
  if (!p?.artifacts?.every((a) => a.trusted))
    throw new ConnectedProblem(`${REPOSITORY_CASE}: an attached file is not trusted`);
  if (b?.pulledVerified !== p.artifacts.length)
    throw new ConnectedProblem(
      `${REPOSITORY_CASE}: ${b?.pulledVerified} files pulled verified of ${p.artifacts.length}`,
    );
  if (review?.recorded !== false && review?.recorded !== true)
    throw new ConnectedProblem(
      `${REPOSITORY_CASE}: the review step does not say whether it was recorded`,
    );
  return {
    issue: p.issue,
    pullRequest: e.pullRequest,
    files: p.artifacts.length,
    pulledVerified: b.pulledVerified,
    screenshots: e.screenshotsAfter.count,
    screenshotCommit: e.screenshotsAfter.commit,
    mergedHead: e.mergedHead,
    reviewRecorded: review.recorded,
    source: REPOSITORY_CASE,
  };
}

const Trial = z.object({
  schema: z.literal("comforge-evidence-agent-interop-trial/v1"),
  world: z.string(),
  steps: z.array(
    z.object({
      role: z.string(),
      by: z.string(),
      context: z.string().optional(),
      result: z.string(),
      contamination: z.string().optional(),
    }),
  ),
  duplicateWrites: z.number().int(),
});

export interface SwitchFacts {
  /** The agents that worked on the one task, in order, as recorded. */
  agents: string[];
  /** All the second agent was told. */
  prompt: string;
  pullRequest: number;
  duplicateWrites: number;
  synthetic: boolean;
  /** The second agent also read something it should not have had: stated wherever this is shown. */
  contaminated: boolean;
  source: string;
}

/**
 * Switching agents mid-task without re-entering context (revision 2 of #165): the cross-agent
 * trial of agent-interop-001, three real coding agents on one task. What the record says is
 * stated as it is, including that the second agent's run was contaminated by a stray local file.
 */
export function buildSwitch(read: (rel: string) => string): SwitchFacts {
  const parsed = Trial.safeParse(JSON.parse(read(SWITCH_TRIAL)));
  if (!parsed.success)
    throw new ConnectedProblem(`${SWITCH_TRIAL}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  const t = parsed.data;
  const agentSteps = t.steps.filter((x) => /^(Claude Code|Codex|OpenCode)\b/.test(x.by));
  const agents = agentSteps.map((x) => x.by.replace(/ \(.*$/, ""));
  if (agents.length < 3 || new Set(agents).size !== agents.length)
    throw new ConnectedProblem(
      `${SWITCH_TRIAL}: expected three different coding agents, found ${agents.join(", ")}`,
    );
  const second = agentSteps[1];
  const prompt = second?.context?.match(/^only '([^']+)'/)?.[1];
  if (!prompt)
    throw new ConnectedProblem(
      `${SWITCH_TRIAL}: the second agent's context is no longer a single prompt`,
    );
  const pr = agentSteps.at(-1)?.result.match(/opened PR #(\d+)/)?.[1];
  if (!pr)
    throw new ConnectedProblem(`${SWITCH_TRIAL}: the last agent no longer opens the pull request`);
  for (const x of agentSteps.slice(0, 2))
    if (!/verify PASS/.test(x.result))
      throw new ConnectedProblem(`${SWITCH_TRIAL}: ${x.by} did not end on verify PASS`);
  return {
    agents,
    prompt,
    pullRequest: Number(pr),
    duplicateWrites: t.duplicateWrites,
    synthetic: /synthetic GitHub/.test(t.world),
    contaminated: agentSteps.some((x) => !!x.contamination),
    source: SWITCH_TRIAL,
  };
}
