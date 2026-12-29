import { type Runtime } from "../runtime.ts";
import { type CommandResult } from "./lifecycle.ts";
/**
 * `comforge dispatch`: the optional local dispatcher (`@comforge/dispatch`). It finds work the
 * owner authorized, runs a locally signed-in coding agent in the governed checkout, and verifies
 * and delivers through this CLI's own lifecycle services; it adds no write path of its own.
 *
 * The package is optional and loaded on first use, like `knowledge`. Its configuration is a local
 * file (`~/.config/comforge/dispatch.json`, or `--config`), off until it says `enabled: true`.
 * Every command that starts work or changes a job's course is a plan without `--execute` (run,
 * watch, retry, recover). `scan --record` and `enqueue` only queue work, which runs nothing until
 * the owner authorizes it; `authorize`, `cancel`, `pause` and `resume` are the owner's direct acts.
 */
export declare const DISPATCH_ACTIONS: readonly ["doctor", "policy", "readiness", "prepare", "capabilities", "reconcile", "mcp", "mcp-probe", "scan", "authorize", "answer", "run", "watch", "status", "inspect", "events", "pause", "resume", "cancel", "recover", "retry", "enqueue", "adapter", "follow-up", "options", "estimate", "handoff", "takeover", "return"];
export type DispatchAction = (typeof DISPATCH_ACTIONS)[number];
/** The flags each action takes (besides `--config` and the global ones). */
export declare const DISPATCH_ACTION_FLAGS: Readonly<Record<DispatchAction, readonly string[]>>;
/** Whether a client reads this ignored file as configuration (a path relative to the checkout). */
export declare function clientReads(file: string): boolean;
export interface DispatchOptions {
    action: DispatchAction;
    job?: string;
    config?: string;
    record?: boolean;
    repository?: string;
    issue?: number;
    pr?: number;
    expectDigest?: string;
    expectHead?: string;
    /** 0.28.0 (issue #206 R1): checks the owner defers to themselves (authorize, prepare). */
    defer?: string;
    grant?: string;
    /** 0.4.0 revision: `answer`'s request id and local answer text. */
    requestId?: string;
    text?: string;
    client?: string;
    /** readiness (0.28.0, issue #206 R4): the owner's bounded network and browser probes. */
    probe?: boolean;
    /** 0.28.0 (issue #206 R4): `mcp-probe`'s server alias, and the discovered entry's scope. */
    server?: string;
    scope?: string;
    timeout?: number;
    /** 0.29.0 (issue #216, R2): the launch profile a person chooses. */
    model?: string;
    effort?: string;
    maxOutputTokens?: number;
    maxThinkingTokens?: number;
    delivery?: string;
    hours?: number;
    launches?: number;
    once?: boolean;
    execute?: boolean;
    /** authorize: supersede the job's live grant explicitly (dispatch 0.4.0). */
    replace?: boolean;
    /** authorize (0.27.0): a follow-up budget: `ci`, `reviews` or `ci,reviews`, and its limits. */
    followUp?: string;
    followUpRounds?: number;
    followUpLaunches?: number;
    followUpHours?: number;
    /** Comma-separated GitHub logins whose trusted reviews the budget may run. */
    followUpReviewers?: string;
    /** follow-up: stop or resume a budget's rounds. */
    stop?: boolean;
    resume?: boolean;
    /** run: scan (recording) before choosing the job (dispatch 0.4.0). */
    scan?: boolean;
    /** watch: an attended loop, by the operator's consent at an interactive terminal (dispatch 0.4.0). */
    attended?: boolean;
    maxCycles?: number;
    since?: string;
    limit?: number;
    /** events: `journal` (default) or `cloudevents`, the CloudEvents 1.0 envelope. */
    format?: string;
    /** events: one delivery pass to the configured webhooks (a plan unless `execute`). */
    deliver?: boolean;
    /** events: the lifecycle's events of the configured repositories (dispatch 0.4.0). */
    lifecycle?: boolean;
    /** Revision 2: `events --lifecycle-refusals`. */
    lifecycleRefusals?: boolean;
    terminate?: boolean;
    /**
     * recover: the owner confirms that no agent process of the job remains. recover, reconcile: that
     * a checkout that cannot be compared holds nothing newer than what was published.
     */
    confirm?: boolean;
    offline?: boolean;
    request?: string;
    /** adapter: a definition file to register under the id, or the removal of that id. */
    register?: string;
    remove?: boolean;
    /** For `enqueue` without `--request`: the request read from standard input. */
    stdin?: () => string;
}
export declare function dispatch(rt: Runtime, options: DispatchOptions): Promise<CommandResult>;
/** The queue, a job, and each action's answer as people read them (`--json` keeps everything). */
export declare function renderDispatch(result: Record<string, unknown>): string;
