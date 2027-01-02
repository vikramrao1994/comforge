import type { LanguageId } from "./adoption.ts";
import { type Runtime } from "./runtime.ts";
export type BranchSource = "override" | "remote" | "remote-tracking" | "local" | "git-default" | "fallback";
/**
 * `confirmed`: the remote said so (or the owner did, with an override). `inferred`: local Git
 * metadata only. `ambiguous`: sources disagree and none is authoritative. `unknown`: nothing
 * names a branch (an empty remote and a detached or unborn checkout); the value is a placeholder.
 */
export type BranchStatus = "confirmed" | "inferred" | "ambiguous" | "unknown";
export interface BranchDiscovery {
    readonly branch: string;
    readonly source: BranchSource;
    readonly status: BranchStatus;
    /** What each source said; null when it named nothing. */
    readonly evidence: {
        readonly remote: string | null;
        readonly remoteTracking: string | null;
        readonly local: string | null;
        readonly gitDefault: string | null;
    };
    /** The remote has no branches yet (a freshly created repository). */
    readonly remoteEmpty: boolean;
    /** Why the remote could not be asked (offline, private without credentials, no remote). */
    readonly remoteError: string | null;
    readonly notes: readonly string[];
}
export declare function discoverBaseBranch(rt: Runtime, root: string, remote: string | null, options?: {
    override?: string;
    offline?: boolean;
    outside?: boolean;
}): BranchDiscovery;
export interface LanguageDetection {
    readonly id: LanguageId;
    /** Files that show it, relative to the root. */
    readonly evidence: readonly string[];
    /** Whether it is at the root (proposed validation) or only nested (reported, not guessed). */
    readonly root: boolean;
}
export interface Detection {
    readonly languages: readonly LanguageDetection[];
    /** single: one language at the root; multi-language: several; nested: manifests below it. */
    readonly layout: "empty" | "single" | "multi-language" | "nested";
    readonly ci: readonly string[];
    readonly notes: readonly string[];
}
export declare function detectRepository(root: string, hint?: readonly LanguageId[]): Detection;
export interface ProposedCommand {
    readonly name: string;
    readonly run: readonly string[];
    /** Where it comes from: a script or target the repository already has, or a language default. */
    readonly source: string;
}
export interface ValidationProposal {
    readonly commands: readonly ProposedCommand[];
    readonly provision: readonly (readonly string[])[];
    readonly recommendations: readonly string[];
}
/** The Go format check: lists unformatted files and fails, never rewrites them. */
export declare const GOFMT_CHECK: readonly ["sh", "-c", 'out="$(gofmt -l .)"; if [ -n "$out" ]; then echo "gofmt would change:" >&2; echo "$out" >&2; exit 1; fi'];
export declare function proposeValidation(root: string, detection: Detection): ValidationProposal;
/**
 * What `init --tdd MODE` would write to `workflow.tdd`. Never written without that explicit
 * choice, never activated by detection, and never a recommendation: TDD stays off unless the
 * owner picks a mode, and the section only takes effect once merged to the base branch.
 */
export interface TddProposal {
    /**
     * focused: a Bun or Vitest runner with `{changed}` (only the changed test files run).
     * fixed-command: a supported runner that runs its whole command (Go, pytest).
     * unsupported: no runner adapter fits (Jest, Mocha, Playwright, Rust, or no test command).
     */
    readonly status: "focused" | "fixed-command" | "unsupported";
    readonly reason: string;
    readonly evidence: readonly string[];
    readonly section: {
        readonly protectTests: true;
        readonly testPaths: readonly string[];
        readonly supportPaths: readonly string[];
        readonly runner: {
            readonly kind: "bun" | "vitest" | "go" | "pytest";
            readonly run: readonly string[];
        };
    } | null;
}
export declare function proposeTddRunner(root: string, detection: Detection): TddProposal;
