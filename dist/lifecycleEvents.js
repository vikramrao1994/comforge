/**
 * The lifecycle's committed record as facts (issue #175, H), for `@comforge/dispatch`'s lifecycle
 * event contract. Pure: the same record always gives the same facts, each keyed by the entry it
 * comes from (append-only lists, or fields the lifecycle sets once), so its event id is stable.
 *
 * Only identifiers and closed codes: a validation's free-text reason, a cleanup step's detail,
 * URLs and host paths are never read into a fact. A fact the record holds no time for is left
 * out rather than given one. Lifecycle refusals (an authorization refused, a check that said no)
 * write no state, so they are not here: the record is what this projects, and nothing else.
 */
const SHA = /^[0-9a-f]{40}$/;
const IDENT = /^[\w.:/@#+=,-]{1,200}$/;
const head = (s) => (s && SHA.test(s) ? { head: s } : {});
const ident = (s) => typeof s === "string" && IDENT.test(s) && !/^(?:\/|[A-Za-z]:)/.test(s) && !s.includes("..")
    ? s
    : null;
/** What a key part may hold, as the contract's key does. */
const KEY_PART = /^[\w.:@-]{1,80}$/;
/** The order steps happen in, for facts recorded within the same instant. */
const ORDER = [
    "started",
    "adopted",
    "revision-started",
    "verified",
    "delivery-started",
    "pull-request-published",
    "completion-recorded",
    "write-recorded",
    "delivery-finished",
    "merge-observed",
    "cleanup-step",
    "cleaned",
];
function factsOf(r) {
    const facts = [];
    const issue = r.specification ? { issue: r.specification.issueNumber } : {};
    if (r.startedAt)
        facts.push({
            step: "started",
            key: "started",
            at: r.startedAt,
            outcome: "succeeded",
            origin: "local-action",
            ...issue,
            ...head(r.base.sha),
        });
    if (r.adoption)
        facts.push({
            step: "adopted",
            key: "adopted",
            at: r.adoption.at,
            outcome: "succeeded",
            origin: "local-action",
            pullRequest: r.adoption.pullRequest,
            ...head(r.adoption.adoptedHead),
            detail: { ungovernedCommits: r.adoption.ungovernedCommits },
        });
    for (const [i, v] of r.revisions.entries())
        facts.push({
            step: "revision-started",
            key: `revisions/${i}`,
            at: v.at,
            outcome: "succeeded",
            origin: "local-action",
            pullRequest: v.prNumber,
            ...head(v.reviewedHead),
        });
    for (const [i, v] of r.validations.entries())
        facts.push({
            step: "verified",
            key: `validations/${i}`,
            at: v.at,
            outcome: v.status === "PASS" ? "succeeded" : v.status === "FAIL" ? "failed" : "unavailable",
            origin: "local-action",
            ...issue,
            ...head(v.commit),
            detail: {
                commands: v.commands.length,
                ...(v.security ? { security: v.security.outcome } : {}),
            },
        });
    for (const [i, d] of (r.deliveries ?? []).entries()) {
        facts.push({
            step: "delivery-started",
            key: `deliveries/${i}/started`,
            at: d.startedAt,
            outcome: "running",
            origin: "local-action",
            ...head(d.head),
            detail: { attempt: d.attempt },
        });
        if (d.finishedAt && d.outcome !== "running")
            facts.push({
                step: "delivery-finished",
                key: `deliveries/${i}/finished`,
                at: d.finishedAt,
                outcome: d.outcome === "complete" ? "succeeded" : d.outcome,
                origin: "local-action",
                ...head(d.head),
                detail: {
                    attempt: d.attempt,
                    stages: d.stages.length,
                    ...(ident(d.failedStage) ? { failedStage: ident(d.failedStage) } : {}),
                },
            });
    }
    for (const [i, p] of r.publications.entries())
        facts.push({
            step: "pull-request-published",
            key: `publications/${i}`,
            at: p.at,
            outcome: "succeeded",
            origin: "local-action",
            pullRequest: p.prNumber,
            ...head(p.commit),
        });
    for (const [i, c] of r.completions.entries())
        facts.push({
            step: "completion-recorded",
            key: `completions/${i}`,
            at: c.at,
            outcome: "succeeded",
            origin: "local-action",
            issue: c.issueNumber,
            ...(c.prNumber !== null ? { pullRequest: c.prNumber } : {}),
            ...head(c.commit),
            detail: {
                commentId: c.commentId,
                ...(ident(c.outcome) ? { completion: ident(c.outcome) } : {}),
            },
        });
    for (const [i, o] of (r.hostOperations ?? []).entries())
        facts.push({
            step: "write-recorded",
            // The state is part of the key: a write that settles later is a new fact, never a
            // resend of the uncertain one.
            key: `host-operations/${i}/${o.state}`,
            at: o.at,
            // `sending`: written before the write ran, never settled: its effect is unknown.
            outcome: o.state === "succeeded" ? "succeeded" : o.state === "sending" ? "uncertain" : "failed",
            origin: "local-action",
            pullRequest: o.prNumber,
            ...head(o.head),
            detail: { kind: o.kind },
        });
    const c = r.cleanup;
    // One merge fact, however it was recorded: observed without a cleanup (issue #175 revision),
    // or by the cleanup that verified it. The earlier time; the same key, so the same event id.
    const m = r.observations?.merge;
    const mergeAt = [m?.at, c?.mergeObservedAt].filter((x) => !!x).sort()[0];
    const mergePr = m?.prNumber ?? c?.prNumber ?? null;
    if (mergeAt)
        facts.push({
            step: "merge-observed",
            key: "cleanup/merge",
            at: mergeAt,
            outcome: "observed",
            origin: "observed-external",
            ...(mergePr !== null ? { pullRequest: mergePr } : {}),
            ...(m && SHA.test(m.headSha) ? { head: m.headSha } : {}),
            ...(c?.mergeCommit && SHA.test(c.mergeCommit)
                ? { detail: { mergeCommit: c.mergeCommit } }
                : {}),
        });
    for (const [id, step] of Object.entries(c?.steps ?? {}))
        if (KEY_PART.test(id))
            facts.push({
                step: "cleanup-step",
                key: `cleanup/${id}`,
                at: step.at,
                outcome: "succeeded",
                origin: "local-action",
                ...(c?.prNumber ? { pullRequest: c.prNumber } : {}),
                detail: { step: id },
            });
    if (r.cleanedAt)
        facts.push({
            step: "cleaned",
            key: "cleaned",
            at: r.cleanedAt,
            outcome: "succeeded",
            origin: "local-action",
        });
    // Time order, then the lifecycle's own order of steps, then the stable key.
    return facts.sort((a, b) => a.at.localeCompare(b.at) ||
        ORDER.indexOf(a.step) - ORDER.indexOf(b.step) ||
        a.key.localeCompare(b.key));
}
/** Every attempt's facts, earliest attempt first; the current attempt last. */
export function lifecycleFacts(record) {
    const earlier = (record.attempts ?? []).map((a) => ({
        attempt: a.attempt,
        facts: factsOf(a.record),
    }));
    return [...earlier, { attempt: record.attempt ?? 1, facts: factsOf(record) }];
}
