import { type CapabilityId } from "./adoption.ts";
import { type ComforgeConfig } from "./config.ts";
import { type BranchDiscovery } from "./onboarding.ts";
import { type Runtime } from "./runtime.ts";
export declare const ONBOARDING_STATES: readonly ["uninitialized", "local-plan", "awaiting-trusted-baseline", "awaiting-owner-authorization", "ready-read-only", "ready-governed"];
export type OnboardingState = (typeof ONBOARDING_STATES)[number];
export declare const CAPABILITY_STATUSES: readonly ["active", "available", "recommended", "blocked", "unsupported", "unknown"];
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];
export interface CapabilityReport {
    readonly id: CapabilityId;
    readonly status: CapabilityStatus;
    /** Stable, upper-case: CONFIG_MISSING, BASELINE_MISSING, AUTHORIZATION_MISSING… */
    readonly reasonCode: string;
    readonly reason: string;
    readonly prerequisites: readonly string[];
    readonly remediation: string | null;
    readonly evidence: readonly string[];
}
export interface OnboardingInput {
    readonly root: string;
    readonly working: ComforgeConfig | null;
    /** The trusted configuration's text on the configured base, as last fetched; null when absent. */
    readonly trustedText: string | null;
    /** Trusted sections the working copy changes (empty when equal or absent). */
    readonly trustedChanged: readonly string[];
    readonly lifecycleReady: boolean;
    readonly credentialPresent: boolean;
    readonly missingTools: readonly string[];
    /** Whether an optional package resolves next to this CLI. */
    readonly resolvable: (specifier: string) => boolean;
    readonly offline: boolean;
}
export interface OnboardingReport {
    readonly state: OnboardingState;
    readonly readOnlyReady: boolean;
    readonly repository: {
        readonly defaultBranch: string;
        readonly branchSource: BranchDiscovery["source"];
        readonly branchStatus: BranchDiscovery["status"];
        readonly configuredBaseBranch: string | null;
        readonly ambiguity: readonly string[];
        readonly languages: readonly string[];
        readonly layout: string;
        readonly ci: readonly string[];
    };
    readonly trustedBaseline: {
        readonly status: "present" | "absent" | "differs" | "unknown";
        readonly ref: string | null;
        readonly digest: string | null;
    };
    readonly authorization: {
        readonly mode: "operator" | "owner-grant" | null;
        readonly writes: "refused" | "operator" | "owner-grant";
        readonly credential: {
            readonly source: string;
            readonly present: boolean;
        };
        readonly capabilities: readonly string[];
        readonly guidance: readonly string[];
    };
    readonly capabilities: readonly CapabilityReport[];
    readonly next: readonly string[];
}
export declare function onboardingReport(rt: Runtime, input: OnboardingInput): OnboardingReport;
