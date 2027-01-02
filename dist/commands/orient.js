import path from "node:path";
import { AGENT_CLIENTS, skillDirOf } from "../agentAssets.js";
import { fail } from "../errors.js";
import { classifyIntent, DEFAULT_INTENTS, intentClasses, ticketsIn, unansweredPatterns, } from "../intent.js";
import { linkIn, present, readLocalState, readText } from "../localState.js";
import { sessionOf } from "../onboardingNext.js";
import { readOrdinary } from "../ordinary.js";
import { decisionFacts, projectOrientation, } from "../orientation.js";
import { checkManifest, routeTask } from "../routing.js";
import { guardedRuntime } from "../runtime.js";
import { createLifecycleServices } from "../services.js";
import { parseSkillsManifest, SKILLS, SKILLS_MANIFEST, skillState } from "../skills.js";
import { resolvesNextToCli, sessionAvailability } from "./agent.js";
import { knowledge } from "./knowledge.js";
import { detectAgents } from "./onboarding.js";
export const MAX_TASK = 2000;
function area(s, task) {
    const missing = [];
    const rel = s.working?.context?.manifest;
    // Without a manifest no area is known, and the repository's own commands are still its checks.
    const checks = (s.working?.validation.commands ?? []).slice(0, 6).map((c) => ({
        kind: "check",
        // Its name only: the arguments can hold a credential.
        source: `${c.name} (validation.commands in comforge.config.json)`,
        freshness: "live",
    }));
    if (!rel) {
        if (s.working)
            missing.push({
                id: "routing-manifest",
                status: "absent",
                detail: "no context.manifest: which files belong to the task is not known here",
                fallback: "your own search",
            });
        return { route: null, classes: DEFAULT_INTENTS, facts: checks, missing };
    }
    const bad = (detail) => {
        missing.push({
            id: "routing-manifest",
            status: "unknown",
            detail,
            fallback: "your own search",
        });
        return { route: null, classes: DEFAULT_INTENTS, facts: [], missing };
    };
    let raw;
    try {
        if (linkIn(s.root, rel))
            return bad(`${rel} is behind a symbolic link`);
        raw = JSON.parse(readOrdinary(path.join(s.root, rel)));
    }
    catch {
        return bad(`${rel} is not readable JSON`);
    }
    const { manifest } = checkManifest(raw, s.root);
    if (!manifest)
        return bad(`${rel} is not a valid manifest: comforge context check`);
    let classes = DEFAULT_INTENTS;
    try {
        const { intents } = manifest;
        classes = intentClasses(intents);
        const slow = unansweredPatterns(task, classes);
        if (slow.length > 0)
            missing.push({
                id: "routing-patterns",
                status: "unavailable",
                detail: `${slow.length} pattern(s) of ${rel} took too long for this task and were stopped`,
                fallback: "cues, or a pattern without a repeated group in a repeated group",
            });
    }
    catch { }
    const match = routeTask(manifest, task).match;
    const list = (v) => Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
    const c = match?.category;
    return {
        route: match ? { id: match.id, skills: list(c?.skills) } : null,
        classes,
        facts: [
            ...list(c?.files)
                .slice(0, 8)
                .map((source) => ({ kind: "file", source, freshness: "live" })),
            ...list(c?.validation)
                .slice(0, 4)
                .map((source) => ({ kind: "check", source, freshness: "live" })),
        ],
        missing,
    };
}
/** The ticket's state; `unreadable` where there is a record that cannot be used. */
async function initiativeOf(rt, s, task) {
    for (const id of ticketsIn(task)) {
        const r = await createLifecycleServices({
            runtime: rt,
            repository: { root: s.root, commonDir: s.commonDir },
        })
            .brief({ id })
            .catch(() => null);
        if (!r?.ok) {
            if (r && r.error.code === "not-found")
                continue;
            return "unreadable";
        }
        const b = r.value;
        const at = (key) => (b[key] ?? null);
        const checkout = at("checkout");
        const validation = at("validation");
        const spec = at("specification");
        const head = checkout?.head ?? null;
        const ofHead = validation?.ofHead === true || (!!head && validation?.commit === head);
        return {
            id,
            stage: String(b.stage),
            head,
            issue: spec?.issueNumber ?? spec?.issue ?? null,
            specificationDigest: spec?.digest ?? null,
            verified: !ofHead ? "unverified" : validation?.status === "PASS" ? "verified" : "failed",
            pullRequest: at("publication")?.prNumber ?? null,
            uncommitted: checkout?.uncommittedChanges ?? 0,
            blockers: (at("blockers") ?? []).map((x) => ({
                code: x.code,
                message: x.message.slice(0, 200),
            })),
            next: at("next"),
        };
    }
    return null;
}
export async function orient(rt, options) {
    const task = options.task.trim();
    if (!task || task.length > MAX_TASK)
        fail("usage", `--task takes 1 to ${MAX_TASK} characters`);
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
            detail: found === "unreadable"
                ? `the local record of ${tickets.join(", ")} could not be read: comforge status says why`
                : `no local record of ${tickets.join(", ")} in this checkout`,
            fallback: "its committed reports, its pull request and git log; that is history, not live state",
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
            detail: s.programs.length > 0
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
    let facts = [];
    // Where code is, and a task that is no engineering question, gain nothing from old decisions.
    if (intent.class !== "navigation") {
        const search = options.search === undefined
            ? availability.knowledge === false || s.programs.length > 0
                ? null
                : async (query, ticket) => (await knowledge(rt, {
                    action: "search",
                    query,
                    limit: "3",
                    ...(ticket ? { ticket } : {}),
                })).result
            : options.search;
        if (!search)
            missing.push({
                id: "knowledge",
                status: "unavailable",
                detail: s.programs.length > 0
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
            }
            catch (error) {
                missing.push({
                    id: "knowledge",
                    status: "unknown",
                    detail: `the search failed: ${String(error.message).slice(0, 160)}`,
                    fallback: "rg in the committed docs, git log -S",
                });
            }
    }
    // The agent that asks, where it says so; otherwise the first whose files or skills are here.
    const host = sessionOf(rt.env).host;
    const agents = detectAgents(s.root);
    const candidates = host ? [host] : agents.length ? agents : AGENT_CLIENTS;
    const dirs = candidates.map((a) => skillDirOf(s.root, a));
    const dir = (dirs.find((d) => present(s.root, `${d}/${SKILLS_MANIFEST}`)) ?? dirs[0]);
    const manifest = parseSkillsManifest(readText(s.root, `${dir}/${SKILLS_MANIFEST}`));
    const trusted = s.trusted?.security;
    const result = projectOrientation({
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
    }, options.limit);
    return { result: result };
}
