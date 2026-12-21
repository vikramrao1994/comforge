/**
 * 0.8.0 (issue #206 R1): which differences between the configuration a `watch` runs and the one
 * saved since may be taken on between jobs, and which need a restart. Conservative by design:
 * only settings read afresh at each use and bound to no process, identity, credential or file
 * are reloadable. Everything else (repository identity and checkouts, secrets and the variables
 * they come from, agents' executables and adapters, signing keys, sources, events and their
 * secrets, isolation, the state directory) keeps the running configuration until a restart.
 *
 * Returns the changed paths that need a restart; an empty list means the new configuration may be
 * applied, between jobs, as it is. A job already running keeps the snapshot it started with:
 * `watch` applies a new configuration only when none runs.
 */
const RELOADABLE_TOP = new Set(["limits", "retention", "delivery", "recovery", "enabled"]);
const RELOADABLE_ENTRY = new Set([
    "baseBranches",
    "priority",
    "revisions",
    "agent",
    "tdd",
    "followUp",
    "cleanup",
]);
const POLICY_SENSITIVE = new Set(["secrets", "mcp"]);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const keys = (a, b) => [
    ...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]),
];
export function restartPaths(running, next, knownAgents) {
    const out = [];
    const r = running;
    const n = next;
    for (const top of keys(r, n)) {
        if (same(r[top], n[top]))
            continue;
        if (RELOADABLE_TOP.has(top))
            continue;
        if (top === "authorization") {
            const a = (r.authorization ?? {});
            const b = (n.authorization ?? {});
            // Revocations take effect at once (each grant and key is checked against them per use).
            for (const k of keys(a, b))
                if (!same(a[k], b[k]) && k !== "revoked" && k !== "revokedKeys")
                    out.push(`authorization.${k}`);
            continue;
        }
        if (top === "agents") {
            const a = (r.agents ?? {});
            const b = (n.agents ?? {});
            for (const k of keys(a, b)) {
                if (same(a[k], b[k]))
                    continue;
                // Which registered agents are allowed, and the default, are read per launch; a new
                // agent needs its adapter registered at start.
                if ((k === "allowed" || k === "default") &&
                    [b[k]].flat().every((id) => typeof id === "string" && knownAgents(id)))
                    continue;
                out.push(`agents.${k}`);
            }
            continue;
        }
        if (top === "repositories") {
            const a = (r.repositories ?? {});
            const b = (n.repositories ?? {});
            for (const key of keys(a, b)) {
                if (!a[key] || !b[key]) {
                    if (!same(a[key], b[key]))
                        out.push(`repositories.${key}`);
                    continue;
                }
                for (const field of keys(a[key], b[key])) {
                    if (same(a[key]?.[field], b[key]?.[field]))
                        continue;
                    if (RELOADABLE_ENTRY.has(field))
                        continue;
                    if (field === "agentPolicy") {
                        const pa = (a[key]?.agentPolicy ?? {});
                        const pb = (b[key]?.agentPolicy ?? {});
                        for (const p of keys(pa, pb))
                            if (!same(pa[p], pb[p]) && POLICY_SENSITIVE.has(p))
                                out.push(`repositories.${key}.agentPolicy.${p}`);
                        continue;
                    }
                    out.push(`repositories.${key}.${field}`);
                }
            }
            continue;
        }
        if (top === "events") {
            const a = (r.events ?? {});
            const b = (n.events ?? {});
            for (const k of keys(a, b))
                if (!same(a[k], b[k]))
                    out.push(`events.${k}`);
            continue;
        }
        out.push(top);
    }
    return out.sort();
}
