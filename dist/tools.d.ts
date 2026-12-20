import { type Runtime } from "@comforge/cli";
import type { z } from "zod";
import { type INPUTS, type Principal, type ToolName } from "./contracts.ts";
import { type DispatchFeed, type HostServices, type KnowledgeSource, type RemoteHost, type RemoteRepositoryBinding, type RepositoryBinding } from "./host.ts";
import { type McpError, type ToolSuccess } from "./results.ts";
export declare const SERVER_NAME = "comforge-mcp";
/**
 * Reported as `serverInfo.version`. A literal on purpose: a bundler cannot resolve a runtime
 * read of package.json. test/version.test.ts fails when it differs from package.json.
 */
export declare const SERVER_VERSION = "0.22.0";
export interface CallContext {
    principal: Principal;
    binding: RepositoryBinding | null;
    /** A checkout-free repository (0.2.0); `binding` and `rt` are null for it. */
    remote?: RemoteRepositoryBinding | null;
    remoteHost?: RemoteHost | null;
    /** The runtime for this call: the host's, or the isolation provider's for execution. */
    rt: Runtime | null;
    /** 0.7.0: the named repository's knowledge source, for the knowledge tools only. */
    knowledge?: KnowledgeSource | null;
    /** 0.18.0: the named repository's dispatch feed, for the dispatch monitoring tools only. */
    dispatch?: DispatchFeed | null;
    host: HostServices;
    signal: AbortSignal;
    transport: "stdio" | "http";
    /** Every credential value seen during the call, for redaction. */
    secrets: string[];
    /** Static facts capabilities reports. */
    server: {
        bindings: readonly RepositoryBinding[];
        /** 0.2.0; absent means none. */
        remoteBindings?: readonly RemoteRepositoryBinding[];
        executionAvailable: boolean;
        isolation: string | null;
        tools: readonly ToolName[];
        /** 0.7.0: the repositories whose knowledge this principal may search; absent means none. */
        knowledgeRepositories?: readonly string[];
        /** 0.18.0: the repositories whose dispatch feed this principal may read; absent means none. */
        dispatchRepositories?: readonly string[];
        /** 0.8.0: the operator's tool set and the permitted tools it left unlisted; absent: none. */
        toolset?: {
            name: string;
            omitted: readonly ToolName[];
        };
        /** 0.9.0: GitHub reads left unlisted because the host reports no reachable tracker. */
        trackerReads?: {
            omitted: readonly ToolName[];
            reason: string;
        };
    };
}
export type HandlerOutcome = ToolSuccess | McpError;
type Input<N extends ToolName> = z.infer<(typeof INPUTS)[N]>;
/**
 * The tools a checkout-free repository serves: GitHub evidence reads under a host-supplied
 * trusted configuration. Nothing that runs commands, reads lifecycle state or writes.
 */
export declare const REMOTE_READ_TOOLS: readonly ToolName[];
/**
 * The governed publications a checkout-free repository serves when its host supplies governance
 * (0.4.0): no command runs, no lifecycle state is read; every write is authorized, reconciled and
 * read back exactly as with a checkout.
 */
export declare const REMOTE_GOVERNANCE_TOOLS: readonly ToolName[];
/**
 * The check runs of one head commit as an explicit aggregate (0.6.0). Until 0.5.0 `ok` was the
 * required-check result with no required list, so it was false for every pull request.
 *
 * - `state`: `failing` when any completed run concluded outside success/skipped/neutral (failure,
 *   cancelled, timed_out, action_required, stale, startup_failure or an unknown conclusion);
 *   else `pending` when any run is not completed; else `passing` when at least one run succeeded;
 *   else `neutral` (every run skipped or neutral); `none` when the commit has no check run.
 * - `ok` is `state === "passing"`.
 * - Only check runs are read. Commit statuses and the repository's required checks are not, so
 *   `required` says so instead of implying they passed.
 */
export declare function summarizeChecks(runs: readonly {
    name: string;
    status: string;
    conclusion: string | null;
}[]): {
    ok: boolean;
    state: string;
    total: number;
    counts: {
        passed: number;
        skipped: number;
        neutral: number;
        failing: number;
        pending: number;
    };
    failing: string[];
    pending: string[];
    sources: string[];
    required: {
        evaluated: boolean;
        reason: string;
    };
};
export declare const HANDLERS: {
    [N in ToolName]: (c: CallContext, input: Input<N>) => Promise<HandlerOutcome>;
};
export {};
