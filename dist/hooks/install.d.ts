import { type Mode } from "./policy.ts";
export declare const HOOK_SCOPES: readonly ["project", "local"];
export type HookScope = (typeof HOOK_SCOPES)[number];
/** The tools the policy reads: shell, file edits (its own settings), and every MCP tool. */
export declare const HOOK_MATCHER = "Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*";
export declare const HOOK_BIN: string;
export declare const HOOK_TIMEOUT_SECONDS = 10;
export declare function hookCommand(mode: Exclude<Mode, "off"> | "off", failClosed: boolean): string;
export declare function hookEntry(mode: Mode, failClosed: boolean): Record<string, unknown>;
export interface OwnedHook {
    matcher: string;
    command: string;
    mode: Mode | "unknown";
    failClosed: boolean;
    onFailure: string | null;
    canonical: boolean;
}
export interface HookExecutable {
    command: string;
    version: string;
    verifiedBy: "consumer-verify" | "installed-version";
}
/**
 * The evaluator a hook may run: the project's own installed `@comforge/cli`, pinned exactly and
 * installed at that version (and passing `comforge consumer verify` when the project keeps a
 * record). Never a download, never a path an agent passes in.
 */
export declare function pinnedHookExecutable(root: string): HookExecutable;
export interface HookInstallPlan {
    path: string;
    scope: HookScope;
    action: "create" | "merge" | "replace" | "unchanged";
    mode: Mode;
    failClosed: boolean;
    entry: {
        matcher: string;
        hooks: Record<string, unknown>[];
    };
    executable: HookExecutable;
    preserved: {
        otherPreToolUseGroups: number;
        otherKeys: string[];
    };
    text: string | null;
}
export declare function planHookInstall(root: string, o: {
    scope: HookScope;
    mode: Mode;
    failClosed: boolean;
    force: boolean;
}): HookInstallPlan;
export declare function applyHookInstall(root: string, plan: HookInstallPlan): void;
export declare const MODE_NOTES: Record<Mode, string>;
export declare function hooksUninstall(root: string, o: {
    scope: HookScope;
    write: boolean;
}): {
    schema: string;
    path: string;
    scope: "local" | "project";
    action: string;
    removed: {
        matcher: string;
        mode: "enforce" | "observe" | "off" | "unknown";
    }[];
    written: boolean;
    next: string[];
};
export declare function hooksStatus(root: string): {
    schema: string;
    policy: string;
    client: string;
    scopes: {
        scope: "local" | "project";
        path: string;
        exists: boolean;
        error: string | null;
        hooks: {
            matcher: string;
            mode: Mode | "unknown";
            failClosed: boolean;
            onFailure: string | null;
            canonical: boolean;
        }[];
        disableAllHooks: boolean;
        defaultMode: string | null;
        nativeDenyRules: string[];
    }[];
    executable: HookExecutable | {
        error: string;
    };
    telemetry: {
        file: string;
        entries: number;
        byDecision: {};
        byCode: {};
        evaluationMs?: undefined;
    } | {
        file: string;
        entries: number;
        byDecision: Record<string, number>;
        byCode: Record<string, number>;
        evaluationMs: {
            p50: number | null;
            p95: number | null;
        };
    } | null;
    warnings: string[];
    note: string;
};
/**
 * Runs the installed evaluator (the project's own executable, never the command text from the
 * settings file) on fixed probe events in an empty scratch directory, and reports whether each
 * answer matches the installed mode, with its wall time. Nothing a probe names is executed.
 */
export declare function hooksCheck(root: string, o?: {
    scope?: HookScope;
}): {
    schema: string;
    ok: boolean;
    error: string;
    results: never[];
    executable?: undefined;
} | {
    error?: undefined;
    schema: string;
    ok: boolean;
    executable: HookExecutable;
    results: Record<string, unknown>[];
};
