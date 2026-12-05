import type { HookClient } from "./clients.ts";
import { type McpIdentities, type Mode } from "./policy.ts";
export declare const HOOK_SCOPES: readonly ["project", "local"];
export type HookScope = (typeof HOOK_SCOPES)[number];
export declare const HOOK_BIN: string;
export declare const HOOK_TIMEOUT_SECONDS = 10;
/** The tools the policy reads, per command-hook client: shell, file edits and every MCP tool. */
export declare const HOOK_MATCHER = "Bash|Write|Edit|MultiEdit|NotebookEdit|mcp__.*";
export declare const CODEX_HOOK_MATCHER = "Bash|apply_patch|Edit|Write|mcp__.*";
export declare const OPENCODE_PLUGIN: string;
export declare function hookCommand(mode: Mode, failClosed: boolean, client?: "claude-code" | "codex", servers?: McpIdentities): string;
export declare function hookEntry(mode: Mode, failClosed: boolean, client?: "claude-code" | "codex", servers?: McpIdentities): Record<string, unknown>;
export interface OwnedHook {
    matcher: string;
    command: string;
    mode: Mode | "unknown";
    failClosed: boolean;
    servers: McpIdentities;
    onFailure: string | null;
    canonical: boolean;
}
/**
 * `rel` under `root` as the file system resolves it, refused when a symlinked file or directory
 * (`.codex` linked to `~/.codex`) would take the write outside the repository: an install never
 * changes user, global or another repository's configuration.
 */
export declare function insideRepository(root: string, rel: string): string;
export interface HookExecutable {
    command: string;
    version: string;
    verifiedBy: "consumer-verify" | "installed-version";
}
/**
 * The evaluator a hook may run: the project's own installed `@comforge/cli`, pinned exactly and
 * installed at that version (and passing `comforge consumer verify` when the project keeps a
 * record). Never a download, never a path an agent passes in. For OpenCode the installed
 * version must also export the in-process adapter the plugin imports.
 */
export declare function pinnedHookExecutable(root: string, client?: HookClient): HookExecutable;
export declare function openCodePluginSource(mode: Mode, failClosed: boolean, servers?: McpIdentities): string;
export interface HookInstallPlan {
    client: HookClient;
    path: string;
    scope: HookScope;
    action: "create" | "merge" | "replace" | "unchanged";
    mode: Mode;
    failClosed: boolean;
    servers: McpIdentities;
    entry: {
        matcher: string;
        hooks: Record<string, unknown>[];
    } | {
        plugin: string;
    };
    executable: HookExecutable;
    preserved: {
        otherPreToolUseGroups: number;
        otherKeys: string[];
    };
    /** What the client still needs from its user before the hook runs. */
    activation: string[];
    text: string | null;
}
export interface HookInstallOptions {
    client?: HookClient;
    scope: HookScope;
    mode: Mode;
    failClosed: boolean;
    force: boolean;
    servers?: McpIdentities;
}
export declare function planHookInstall(root: string, o: HookInstallOptions): HookInstallPlan;
export declare function applyHookInstall(root: string, plan: HookInstallPlan): void;
export declare const MODE_NOTES: Record<Mode, string>;
export declare function hooksUninstall(root: string, o: {
    client?: HookClient;
    scope: HookScope;
    write: boolean;
    force?: boolean;
}): {
    schema: string;
    client: "opencode";
    path: string;
    scope: string;
    action: string;
    removed: {
        plugin: string;
        mode: "enforce" | "observe" | "off" | "unknown";
    }[];
    written: boolean;
    next: string[];
} | {
    schema: string;
    client?: "codex" | undefined;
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
export declare function hooksStatus(root: string, o?: {
    client?: HookClient;
    env?: NodeJS.ProcessEnv;
}): {
    schema: string;
    policy: string;
    client: "opencode";
    scopes: {
        scope: HookScope;
        path: string;
        exists: boolean;
        error: null;
        hooks: {
            matcher: string;
            mode: "enforce" | "observe" | "off" | "unknown";
            failClosed: boolean;
            servers: McpIdentities;
            onFailure: null;
            canonical: boolean;
        }[];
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
} | {
    schema: string;
    policy: string;
    client: "claude-code" | "codex";
    scopes: {
        scope: "local" | "project";
        path: string;
        exists: boolean;
        error: string | null;
        hooks: {
            matcher: string;
            mode: Mode | "unknown";
            failClosed: boolean;
            servers: McpIdentities;
            onFailure: string | null;
            canonical: boolean;
        }[];
        disableAllHooks?: boolean | undefined;
        defaultMode?: string | null | undefined;
        nativeDenyRules?: string[] | undefined;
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
    review?: {
        recorded: boolean | null;
        note: string;
    } | undefined;
    warnings: string[];
    note: string;
};
/**
 * Runs the installed evaluator (the project's own executable or adapter, never the command text
 * from a settings file) on fixed probe events in an empty scratch directory, and reports whether
 * each answer matches the installed mode, with its wall time. Nothing a probe names is executed.
 * It checks the evaluator, not the client: whether the client runs the hook (Codex's review,
 * OpenCode's plugin loading) is reported by `status`.
 */
export declare function hooksCheck(root: string, o?: {
    client?: HookClient;
    scope?: HookScope;
}): {
    schema: string;
    client?: "codex" | "opencode" | undefined;
    ok: boolean;
    error: string;
    results: never[];
} | {
    schema: string;
    client?: "codex" | "opencode" | undefined;
    ok: boolean;
    executable: HookExecutable;
    results: Record<string, unknown>[];
};
