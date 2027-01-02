/**
 * The orientation an agent reads at the start of a task, as a pure projection: facts go in, one bounded
 * envelope comes out. The CLI (`comforge orient`) and the MCP server (`comforge_context` with
 * `orient`) both use it, so the same data has the same meaning on both.
 *
 * It points, it does not prove: a decision is history, a permission is a report of the trusted base,
 * and a summary of a ticket never stands for its tests. What is not known is said to be unknown.
 */
import type { IntentResult } from "./intent.ts";
import { type SkillState } from "./skills.ts";
export declare const ORIENTATION_SCHEMA = "comforge-orientation/v1";
/** The default budget, by the estimate below. */
export declare const ORIENTATION_TOKENS = 2000;
/** An estimate, named so wherever it is shown: no tokenizer runs here. */
export declare const TOKEN_ESTIMATOR = "utf8-bytes/4";
export declare const estimateTokens: (value: unknown) => number;
export interface OrientationFact {
    /** decision: a decision, report or review. document: any other committed document. file: worth reading. check: a validation command of the area. */
    kind: "decision" | "document" | "file" | "check";
    source: string;
    section?: string;
    lines?: string;
    revision?: string;
    digest?: string;
    freshness: "current" | "stale" | "unknown" | "live";
}
export interface OrientationMissing {
    id: string;
    /** unavailable: cannot be had here. unknown: was not established. absent: was looked for. */
    status: "unavailable" | "unknown" | "absent";
    detail: string;
    fallback: string | null;
}
export interface OrientationInitiative {
    id: string;
    stage: string;
    head: string | null;
    issue: number | null;
    specificationDigest: string | null;
    /** Of exactly this head; an earlier pass is no evidence for it. */
    verified: "verified" | "failed" | "unverified";
    pullRequest: number | null;
    uncommitted: number;
    blockers: {
        code: string;
        message: string;
    }[];
    next: {
        action: string;
        why: string;
    } | null;
}
export interface OrientationInput {
    surface: "cli" | "mcp" | "mcp-remote";
    task: string;
    repository: {
        id: string;
        head: string | null;
        branch: string | null;
        changes: number | null;
        base: {
            ref: string | null;
            commit: string | null;
        };
        /** Doctor's onboarding state, or null where there is no checkout to read it from. */
        setup: string | null;
    };
    intent: IntentResult;
    route: {
        id: string;
        skills: string[];
    } | null;
    permissions: {
        writes: string;
        capabilities: string[];
        source: string;
    };
    facts: OrientationFact[];
    skills: {
        name: string;
        state: SkillState | "unknown";
    }[];
    initiative: OrientationInitiative | null;
    missing: OrientationMissing[];
}
export declare function projectOrientation(o: OrientationInput, limit?: number): {
    schema: string;
    surface: "cli" | "mcp" | "mcp-remote";
    repository: {
        id: string;
        head: string | null;
        branch: string | null;
        changes: number | null;
        base: {
            ref: string | null;
            commit: string | null;
        };
        /** Doctor's onboarding state, or null where there is no checkout to read it from. */
        setup: string | null;
    };
    task: {
        text: string;
        intent: string | null;
        components?: string[] | undefined;
        confidence: "high" | "low" | "none";
        ambiguous?: string[] | undefined;
        area: string | null;
    };
    start: {
        steps: string[];
        notFor: string;
        verify: string;
    } | null;
    facts: {
        /** decision: a decision, report or review. document: any other committed document. file: worth reading. check: a validation command of the area. */
        kind: "decision" | "document" | "file" | "check";
        section?: string;
        lines?: string;
        revision?: string;
        digest?: string;
        freshness: "current" | "stale" | "unknown" | "live";
        source: string;
    }[];
    permissions: {
        writes: string;
        capabilities: string[];
        source: string;
    };
    skills: {
        id: string;
        version: string | null;
        state: "unknown" | SkillState;
    }[];
    repositorySkills?: string[] | undefined;
    initiative: {
        id: string;
        stage: string;
        head: string | null;
        issue: number | null;
        specificationDigest: string | null;
        /** Of exactly this head; an earlier pass is no evidence for it. */
        verified: "verified" | "failed" | "unverified";
        pullRequest: number | null;
        uncommitted: number;
        next: {
            action: string;
            why: string;
        } | null;
        blockers: {
            code: string;
            message: string;
        }[];
    } | null;
    missing: OrientationMissing[];
    handoff: {
        commit: string | null;
        initiative?: string | undefined;
        verified?: "failed" | "unverified" | "verified" | undefined;
        constraints: string[];
        evidence: string[];
        gaps: string[];
    };
    next: string;
    budget: {
        limit: number;
        estimatedTokens: number;
        estimator: string;
        dropped?: {
            [x: string]: number;
        } | undefined;
    };
};
export type Orientation = ReturnType<typeof projectOrientation>;
/** The parts of a knowledge search an orientation points at: where, which revision, how fresh. */
export declare function decisionFacts(search: unknown, max?: number): OrientationFact[];
