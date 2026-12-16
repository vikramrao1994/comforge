/**
 * The dispatcher's seams, versioned with the package. The dispatcher depends on these and nothing
 * else: an embedder (the `comforge` CLI, a test, a future host) supplies them. Every value that
 * crosses one is a typed identifier; a port never hands the dispatcher a command, a path to run,
 * an environment or a prompt.
 */
export const PORTS_VERSION = 1;
/** A lifecycle refusal (`code` is the lifecycle's error code) or failure, typed. */
export class LifecycleError extends Error {
    code;
    /** `refused`: a governance check said no; `failed`: the environment failed; `incomplete`: stopped part-way. */
    kind;
    detail;
    constructor(kind, code, message, detail = {}) {
        super(message);
        this.name = "LifecycleError";
        this.kind = kind;
        this.code = code;
        this.detail = detail;
    }
}
/**
 * Polls one repository's tracker. The cursor is the ISO time the previous scan started (minus a
 * minute of overlap, so an item changed during a scan is seen again rather than missed);
 * duplicates are harmless because job identity deduplicates.
 */
export function githubPollSource(tracker, options) {
    return {
        kind: "github-poll",
        async scan(cursor) {
            const started = options.clock();
            const candidates = await tracker.discover(cursor, options.maxPages);
            return { candidates, nextCursor: new Date(started - 60_000).toISOString() };
        },
    };
}
/** A deterministic source for tests and demonstrations: it returns its references once. */
export function fixtureSource(refs) {
    let done = false;
    return {
        kind: "fixture",
        async scan(cursor) {
            if (done)
                return { candidates: [], nextCursor: cursor };
            done = true;
            return { candidates: [...refs], nextCursor: "fixture-done" };
        },
    };
}
