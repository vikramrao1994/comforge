import { complete, deliver, publish, recover } from "./commands/delivery.js";
import { adoptSpecification, advisoryReviews, artifact, issueComments, publishComment, publishReview, publishSpecification, pullRequests, } from "./commands/governance.js";
import { adopt, brief, cleanup, revise, start, status, verify, } from "./commands/lifecycle.js";
import { migrate } from "./commands/migrate.js";
import { report } from "./commands/report.js";
import { tdd } from "./commands/tdd.js";
import { openContext } from "./context.js";
import { CliError, ERROR_CODES, EXIT } from "./errors.js";
/** A thrown command error as a value; anything that is not a CliError is `internal`. */
export function toServiceError(error) {
    if (error instanceof CliError)
        return { code: error.code, message: error.message, detail: error.detail, exit: error.exit };
    return {
        code: "internal",
        message: error instanceof Error ? error.message : String(error),
        detail: {},
        exit: EXIT.failed,
    };
}
/** The lifecycle actions whose refusals are audited (revision 2, R9). */
export const AUDITED_COMMANDS = [
    "start",
    "adopt",
    "revise",
    "verify",
    "publish",
    "complete",
    "deliver",
    "recover",
    "cleanup",
    "migrate",
    "tdd",
];
export function createLifecycleServices(options) {
    const { runtime, ...context } = options;
    /**
     * Revision 2 (R9): a refused or failed action of a known initiative is recorded at this
     * boundary, for every caller (the CLI and embedders). Only actions that act are audited; a usage
     * error or an unknown initiative is not. The audit never fails the call it describes.
     */
    const auditFailure = async (name, o, failure, resolved) => {
        // The initiative the command itself resolved (whatever names its target: an id, a pull
        // request, a result); else the id the caller gave, which records nothing when unknown.
        if (!name || failure.code === "usage" || (failure.code === "not-found" && !resolved))
            return;
        const id = resolved ??
            (o && typeof o === "object"
                ? (o.id ?? o.initiative)
                : undefined);
        if (typeof id !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,99}$/.test(id))
            return;
        const outcome = failure.exit === EXIT.refused
            ? "refused"
            : failure.exit === EXIT.incomplete
                ? "incomplete"
                : "failed";
        try {
            await openContext(runtime, context).state.recordAudit(id, {
                command: name,
                code: Object.hasOwn(ERROR_CODES, failure.code) ? failure.code : "internal",
                outcome,
                at: new Date(runtime.now()).toISOString(),
            });
        }
        catch {
            // The audit is evidence about the call; its own failure is not the call's.
        }
    };
    // A fresh context per call: no state, credential or GitHub access is shared between calls.
    const call = (command, name) => async (o) => {
        let ctx = null;
        try {
            ctx = openContext(runtime, context);
            // Stripped at run time too: a JavaScript caller is not held by the types.
            const safe = o !== null && typeof o === "object" && "authorized" in o
                ? (({ authorized: _ignored, ...rest }) => rest)(o)
                : o;
            const { result, exit = EXIT.ok } = await command(ctx, safe);
            return { ok: true, value: result, exit: exit };
        }
        catch (error) {
            const failure = toServiceError(error);
            await auditFailure(name, o, failure, ctx?.resolvedInitiative);
            return { ok: false, error: failure };
        }
    };
    return {
        start: call(start, "start"),
        adopt: call(adopt, "adopt"),
        revise: call(revise, "revise"),
        status: call(status),
        brief: call(brief),
        verify: call(verify, "verify"),
        publish: call(publish, "publish"),
        complete: call(complete, "complete"),
        deliver: call(deliver, "deliver"),
        recover: call(recover, "recover"),
        cleanup: call(cleanup, "cleanup"),
        migrate: call(migrate, "migrate"),
        publishSpecification: call(publishSpecification),
        adoptSpecification: call(adoptSpecification),
        publishReview: call(publishReview),
        publishComment: call(publishComment),
        issueComments: call(issueComments),
        pullRequests: call(pullRequests),
        advisoryReviews: call(advisoryReviews),
        artifact: call(artifact),
        report: call(report),
        tdd: call(tdd, "tdd"),
    };
}
