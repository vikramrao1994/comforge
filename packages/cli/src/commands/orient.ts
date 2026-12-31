import path from "node:path";
import { AGENT_CLIENTS, skillDirOf } from "../agentAssets.ts";
import { fail } from "../errors.ts";
import type { Availability } from "../intent.ts";
import {
  classifyIntent,
  DEFAULT_INTENTS,
  intentClasses,
  ticketsIn,
  unansweredPatterns,
} from "../intent.ts";
import { type LocalState, linkIn, present, readLocalState, readText } from "../localState.ts";
import { sessionOf } from "../onboardingNext.ts";
import { readOrdinary } from "../ordinary.ts";
import {
  decisionFacts,
  type OrientationFact,
  type OrientationInitiative,
  type OrientationMissing,
  projectOrientation,
} from "../orientation.ts";
import { checkManifest, routeTask } from "../routing.ts";
import { guardedRuntime, type Runtime } from "../runtime.ts";
import { createLifecycleServices } from "../services.ts";
import { parseSkillsManifest, SKILLS, SKILLS_MANIFEST, skillState } from "../skills.ts";
import { resolvesNextToCli, sessionAvailability } from "./agent.ts";
import { knowledge } from "./knowledge.ts";
import type { CommandResult } from "./lifecycle.ts";
import { detectAgents } from "./onboarding.ts";

/**
 * `comforge orient --task TEXT`: what an agent needs before it starts, in one bounded read. It joins
 * what is already there (the routing manifest, task intent, committed decisions, a ticket's local
 * state, the trusted configuration) and starts nothing. Local only: no network, no model.
 */
export interface OrientOptions {
  task: string;
  surface?: "cli" | "mcp";
  /** What an embedding server knows of its own listing (see `sessionAvailability`). */
  known?: Availability;
  /** The search to use; default: this repository's own index. Null: none here. */
  search?: ((query: string, ticket: string | undefined) => Promise<unknown>) | null;
  resolvable?: (specifier: string) => boolean;
  limit?: number;
}
export const MAX_TASK = 2000;

function area(s: LocalState, task: string) {
  const missing: OrientationMissing[] = [];
  const rel = (s.working?.context as { manifest?: string } | undefined)?.manifest;
  // Without a manifest no area is known, and the repository's own commands are still its checks.
  const checks = (s.working?.validation.commands ?? []).slice(0, 6).map((c) => ({
    kind: "check" as const,
    // Its name only: the arguments can hold a credential.
    source: `${c.name} (validation.commands in comforge.config.json)`,
    freshness: "live" as const,
  }));
  if (!rel) {
    if (s.working)
      missing.push({
        id: "routing-manifest",
        status: "absent",
        detail: "no context.manifest: which files belong to the task is not known here",
        fallback: "your own search",
      });
    return { route: null, classes: DEFAULT_INTENTS, facts: checks as OrientationFact[], missing };
  }
  const bad = (detail: string) => {
    missing.push({
      id: "routing-manifest",
      status: "unknown",
      detail,
      fallback: "your own search",
    });
    return { route: null, classes: DEFAULT_INTENTS, facts: [] as OrientationFact[], missing };
  };
  let raw: unknown;
  try {
    if (linkIn(s.root, rel)) return bad(`${rel} is behind a symbolic link`);
    raw = JSON.parse(readOrdinary(path.join(s.root, rel)));
  } catch {
    return bad(`${rel} is not readable JSON`);
  }
  const { manifest } = checkManifest(raw, s.root);
  if (!manifest) return bad(`${rel} is not a valid manifest: comforge context check`);
  let classes = DEFAULT_INTENTS;
  try {
    const { intents } = manifest as { intents?: unknown };
    classes = intentClasses(intents);
    const slow = unansweredPatterns(task, classes);
    if (slow.length > 0)
      missing.push({
        id: "routing-patterns",
        status: "unavailable",
        detail: `${slow.length} pattern(s) of ${rel} took too long for this task and were stopped`,
        fallback: "cues, or a pattern without a repeated group in a repeated group",
      });
  } catch {}
  const match = routeTask(manifest, task).match;
  const list = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  const c = match?.category as Record<string, unknown> | undefined;
  return {
    route: match ? { id: match.id, skills: list(c?.skills) } : null,
    classes,
    facts: [
      ...list(c?.files)
        .slice(0, 8)
        .map((source) => ({ kind: "file" as const, source, freshness: "live" as const })),
      ...list(c?.validation)
        .slice(0, 4)
        .map((source) => ({ kind: "check" as const, source, freshness: "live" as const })),
    ],
    missing,
  };
}

/** The ticket's state; `unreadable` where there is a record that cannot be used. */
async function initiativeOf(
  rt: Runtime,
  s: LocalState,
  task: string,
): Promise<OrientationInitiative | "unreadable" | null> {
  for (const id of ticketsIn(task)) {
    const r = await createLifecycleServices({
      runtime: rt,
      repository: { root: s.root, commonDir: s.commonDir },
    })
      .brief({ id })
      .catch(() => null);
    if (!r?.ok) {
      if (r && r.error.code === "not-found") continue;
      return "unreadable";
    }
    const b = r.value as Record<string, unknown>;
    const at = <T>(key: string) => (b[key] ?? null) as T | null;
    const checkout = at<{ head?: string | null; uncommittedChanges?: number }>("checkout");
    const validation = at<{ status?: string; ofHead?: boolean; commit?: string }>("validation");
    const spec = at<{ issueNumber?: number; issue?: number; digest?: string }>("specification");
    const head = checkout?.head ?? null;
    const ofHead = validation?.ofHead === true || (!!head && validation?.commit === head);
    return {
      id,
      stage: String(b.stage),
      head,
      issue: spec?.issueNumber ?? spec?.issue ?? null,
      specificationDigest: spec?.digest ?? null,
      verified: !ofHead ? "unverified" : validation?.status === "PASS" ? "verified" : "failed",
      pullRequest: at<{ prNumber?: number | null }>("publication")?.prNumber ?? null,
      uncommitted: checkout?.uncommittedChanges ?? 0,
      blockers: (at<{ code: string; message: string }[]>("blockers") ?? []).map((x) => ({
        code: x.code,
        message: x.message.slice(0, 200),
      })),
      next: at<{ action: string; why: string }>("next"),
    };
  }
  return null;
}

export async function orient(rt: Runtime, options: OrientOptions): Promise<CommandResult> {
  const task = options.task.trim();
  if (!task || task.length > MAX_TASK) fail("usage", `--task takes 1 to ${MAX_TASK} characters`);
  const s = readLocalState(rt, options.resolvable ?? resolvesNextToCli, { changes: true });
  const guarded = guardedRuntime(rt);
  const here = area(s, task);
  const missing = [...here.missing];
  const tickets = ticketsIn(task);
  const availability = s.working
    ? await sessionAvailability(rt, s.root, s.commonDir, task, options.known ?? {})
    : {
        state: false,
        knowledge: (options.resolvable ?? resolvesNextToCli)("@comforge/knowledge"),
        ...options.known,
      };
  const intent = classifyIntent(task, here.classes, availability);
  const found = s.working ? await initiativeOf(guarded, s, task) : null;
  const initiative = found === "unreadable" ? null : found;
  if (tickets.length > 0 && !initiative)
    missing.push({
      id: "ticket-state",
      status: found === "unreadable" ? "unknown" : "absent",
      detail:
        found === "unreadable"
          ? `the local record of ${tickets.join(", ")} could not be read: comforge status says why`
          : `no local record of ${tickets.join(", ")} in this checkout`,
      fallback:
        "its committed reports, its pull request and git log; that is history, not live state",
    });
  if (!s.working)
    missing.push({
      id: "configuration",
      status: s.configProblem ? "unknown" : "absent",
      detail: s.configProblem
        ? "comforge.config.json is not valid"
        : "no comforge.config.json here",
      fallback: "comforge onboarding inspect",
    });
  else if (!s.trusted)
    missing.push({
      id: "trusted-base",
      status: s.baseUnknown ? "unknown" : "absent",
      detail: s.baseUnknown
        ? `the configuration on ${s.baseRef} is not in this partial clone, and nothing is fetched here`
        : s.baseMoved
          ? `this checkout's uncommitted configuration names ${s.baseRef} as the base, and the committed one names another: neither is trusted here`
          : `the configuration is not on ${s.baseRef}, as last fetched: a local draft`,
      fallback: "the owner reviews and merges it",
    });
  if (s.changes === null)
    missing.push({
      id: "working-tree",
      status: "unknown",
      detail:
        s.programs.length > 0
          ? `not compared: this clone's own Git settings would start a program (${s.programs.slice(0, 3).join(", ")})`
          : "Git could not compare the working tree",
      fallback: "git status",
    });
  if (s.otherBase)
    missing.push({
      id: "base-differs",
      status: "unknown",
      detail: `the remote's default branch names ${s.otherBase} as the trusted base, and this checkout names ${s.baseRef}`,
      fallback: "ask the owner which one holds before a governed write",
    });
  let facts: OrientationFact[] = [];
  // Where code is, and a task that is no engineering question, gain nothing from old decisions.
  if (intent.class !== "navigation") {
    const search =
      options.search === undefined
        ? availability.knowledge === false || s.programs.length > 0
          ? null
          : async (query: string, ticket: string | undefined) =>
              (
                await knowledge(rt, {
                  action: "search",
                  query,
                  limit: "3",
                  ...(ticket ? { ticket } : {}),
                })
              ).result
        : options.search;
    if (!search)
      missing.push({
        id: "knowledge",
        status: "unavailable",
        detail:
          s.programs.length > 0
            ? "not searched: this clone's own Git settings would start a program"
            : "decision search is not available here",
        fallback: "rg in the committed docs, git log -S",
      });
    else
      try {
        facts = decisionFacts(await search(task.slice(0, 400), undefined));
        if (facts.length === 0)
          missing.push({
            id: "decisions",
            status: "absent",
            detail: "no committed document was found for these words",
            fallback: "other words: comforge knowledge search",
          });
      } catch (error) {
        missing.push({
          id: "knowledge",
          status: "unknown",
          detail: `the search failed: ${String((error as Error).message).slice(0, 160)}`,
          fallback: "rg in the committed docs, git log -S",
        });
      }
  }
  // The agent that asks, where it says so; otherwise the first whose files or skills are here.
  const host = sessionOf(rt.env).host;
  const agents = detectAgents(s.root);
  const candidates = host ? [host] : agents.length ? agents : AGENT_CLIENTS;
  const dirs = candidates.map((a) => skillDirOf(s.root, a));
  const dir = (dirs.find((d) => present(s.root, `${d}/${SKILLS_MANIFEST}`)) ?? dirs[0]) as string;
  const manifest = parseSkillsManifest(readText(s.root, `${dir}/${SKILLS_MANIFEST}`));
  const trusted = s.trusted?.security;
  const result = projectOrientation(
    {
      surface: options.surface ?? "cli",
      task,
      repository: {
        id: s.working
          ? `${s.working.repository.owner}/${s.working.repository.name}`
          : path.basename(s.root),
        head: s.head,
        branch: s.branch,
        changes: s.changes,
        base: { ref: s.baseRef, commit: s.baseCommit },
        setup: s.report.state,
      },
      intent,
      route: here.route,
      permissions: {
        writes: trusted?.authorization?.mode ?? "refused",
        capabilities: trusted?.authorization ? [...trusted.capabilities] : [],
        source: s.trusted ? `${s.baseRef} (as last fetched)` : "no trusted configuration",
      },
      facts: [...facts, ...here.facts],
      skills: SKILLS.map((skill) => {
        const rel = `${dir}/${skill.name}/SKILL.md`;
        return {
          name: skill.name,
          state: linkIn(s.root, rel)
            ? "linked"
            : skillState(skill, readText(s.root, rel), manifest).state,
        };
      }),
      initiative,
      missing,
    },
    options.limit,
  );
  return { result: result as unknown as Record<string, unknown> };
}
