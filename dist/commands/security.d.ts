import type { Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
import { type ValidationLoader } from "./validation.ts";
/**
 * `comforge security`: the security engine of `@comforge/validation` (optional, loaded on first
 * use).
 *
 * - `check` judges a change: the staged index against HEAD, or with `--base REF` the committed
 *   HEAD against a trusted base. The policy and baseline come from the base side, never from the
 *   change.
 * - `validate` inspects the working tree against its own policy and baseline.
 * - `explain` describes a rule type or finding code. `doctor` reports readiness (policy, baseline,
 *   scanners). `baseline` prints a proposed baseline for the current findings.
 *
 * Read-only on the repository: it never edits, suppresses or fixes anything, and `baseline`
 * prints a proposal instead of writing one. Offline by default; scanners are optional and run only
 * as the trusted policy configures them.
 */
export declare const SECURITY_ACTIONS: readonly ["check", "validate", "explain", "doctor", "baseline"];
export type SecurityAction = (typeof SECURITY_ACTIONS)[number];
interface SecurityReportLike {
    schema: string;
    outcome: "pass" | "fail" | "incomplete" | "skipped";
    [key: string]: unknown;
}
interface SecurityModule {
    DEFAULT_SECURITY_POLICY_PATH: string;
    SECURITY_REPORT_SCHEMA: string;
    PolicyError: new (...args: never[]) => Error & {
        issues: readonly string[];
    };
    SecurityInputError: new (...args: never[]) => Error & {
        reason: string;
    };
    BaselineError: new (...args: never[]) => Error & {
        issues: readonly string[];
    };
    openRepository(root: string, options: {
        git: (args: readonly string[]) => GitResult;
    }): unknown;
    runSecurity(options: Record<string, unknown>): Promise<SecurityReportLike>;
    securityExitStatus(report: SecurityReportLike): number;
    parseSecurityPolicy(text: string, path: string): {
        policy: SecurityPolicyLike;
        identity: {
            path: string;
            digest: string;
        };
    };
    parseBaseline(text: string, path: string): {
        entries: unknown[];
        digest: string;
    };
    proposeBaseline(findings: unknown[], existing: unknown, reason: string | undefined): unknown;
    explain(query: string): unknown[];
    CATALOG: readonly {
        type: string;
    }[];
    ADAPTERS: Record<string, {
        versionArgs: readonly string[];
    }>;
    resolveBinary(name: string, root: string): {
        path: string;
    } | {
        refused: string;
    } | undefined;
    defaultProcessRunner(binary: string, args: readonly string[], options: {
        timeoutMs: number;
        cwd: string;
    }): {
        status: number | null;
        stdout: string;
    };
}
interface SecurityPolicyLike {
    rules: {
        id: string;
        type: string;
    }[];
    baseline: {
        path: string;
        blockExisting: boolean;
    } | null;
    scanners: Record<string, {
        required: boolean;
    } | undefined>;
}
interface GitResult {
    status: number | null;
    stdout: string;
}
/** Loads `@comforge/validation` and requires the security engine (0.3.0 and later). */
export declare function loadSecurity(loader?: ValidationLoader): Promise<SecurityModule>;
export interface SecurityOptions {
    action: SecurityAction;
    query?: string;
    policy?: string;
    base?: string;
    head?: string;
    sarif?: string[];
    requireTrustedPolicy?: boolean;
    reason?: string;
}
export declare function security(rt: Runtime, o: SecurityOptions): Promise<CommandResult>;
/** Human rendering; `--json`/`--agent` print the report itself. */
export declare function renderSecurity(result: Record<string, unknown>): string;
export {};
