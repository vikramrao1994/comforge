import { existsSync } from "node:fs";
import { readWorkingConfig } from "./config.js";
import { fail } from "./errors.js";
import { openGitHub } from "./github.js";
import { resolveHost } from "./host.js";
import { isEstablished, locateRepository, noLocalState, trustedConfigAt, } from "./repository.js";
import { openState } from "./state.js";
export function openContext(rt, options = {}) {
    const repo = options.repository ?? locateRepository(rt);
    let working = null;
    const access = new Map();
    const host = resolveHost(options.host, repo.root);
    return {
        rt,
        repo,
        host,
        state: options.state ?? openState(repo.commonDir),
        embeddedState: options.state !== undefined,
        working: () => {
            working ??= readWorkingConfig(repo.root);
            return working;
        },
        github: (trusted) => {
            if (!isEstablished(trusted))
                fail("untrusted-config-change", "a GitHub client opens only for the configuration on the trusted base");
            const key = JSON.stringify(trusted.repository) +
                JSON.stringify(trusted.security) +
                JSON.stringify(trusted.state);
            let a = access.get(key);
            if (!a) {
                a = openGitHub(rt, trusted, repo.commonDir, options.credentials, options.writeLedger);
                access.set(key, a);
            }
            return a;
        },
        checkpoint: () => {
            if (options.signal?.aborted)
                fail("cancelled", "the caller cancelled the command", {
                    reason: String(options.signal.reason ?? "aborted"),
                });
        },
    };
}
/** An initiative's record and the trusted configuration it started from. */
export async function loadInitiative(ctx, id) {
    const record = await ctx.state.get(id);
    if (!record)
        return noLocalState(ctx.rt, ctx.repo.root, id, `; run comforge start ${id}`);
    ctx.resolvedInitiative = record.operationId;
    if (record.cleanedAt)
        fail("stale", `${id} was cleaned up at ${record.cleanedAt}`, { initiative: id });
    const { config, digest } = trustedConfigAt(ctx.rt, ctx.repo.root, record.trustedConfigRevision ?? record.base.sha);
    if (digest !== record.trustedConfig)
        fail("conflict", "the trusted configuration at the recorded base no longer matches the record", {
            initiative: id,
        });
    return { record, trusted: config };
}
export function requireCheckout(record) {
    if (!existsSync(record.checkout))
        fail("not-found", `the checkout ${record.checkout} is missing`, { checkout: record.checkout });
    return record.checkout;
}
