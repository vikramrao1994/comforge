import { type ComforgeConfig } from "../config.ts";
import { type Runtime } from "../runtime.ts";
import { type AuditConfig } from "./config.ts";
import { type AuditScope, type AuditSeverity, type CheckState } from "./contracts.ts";
import type { Snapshot } from "./snapshot.ts";
/**
 * The deterministic checks: each reads the pinned commit and normalizes what an existing engine
 * or a small parser says. None runs a command of the repository, asks the network or writes. A
 * check that lacks a fact says so (`incomplete`, `not-checked`, `not-applicable`); its silence is
 * never a pass.
 */
export interface RawFinding {
    ruleId: string;
    severity: AuditSeverity;
    title: string;
    explanation: string;
    remediation: string;
    path?: string;
    line?: number;
    endLine?: number;
    /** What it is about, without a line number or a commit: part of its identity. */
    subject: string;
    /** Its identity does not include `path`: the finding is about several files at once. */
    anywhere?: boolean;
    confidence?: "low" | "medium" | "high";
    advisory?: boolean;
}
export interface CheckOutcome {
    state: Extract<CheckState, "pass" | "findings" | "incomplete" | "not-applicable" | "not-checked" | "failed">;
    reasonCode?: string;
    note?: string;
    coverage?: {
        checked: number;
        expected: number;
    };
    findings: RawFinding[];
}
export interface CheckContext {
    rt: Runtime;
    /** The real checkout: read through Git at pinned commits only. */
    root: string;
    snap: Snapshot;
    /** The repository's own configuration at the audited commit; null when it has none (or bad). */
    config: ComforgeConfig | null;
    configProblem: boolean;
    /** The trusted base's configuration, which decides what a change is judged by. */
    trusted: {
        commit: string;
        text: string;
        config: ComforgeConfig;
    } | null;
    base: string | null;
    audit: AuditConfig | null;
    resolvable(specifier: string): boolean;
    /** The installed policy engine's version; null without it. Its rules are part of a result. */
    engineVersion: string | null;
    /** A partial clone: some objects are only on the remote, which an audit never asks. */
    partial: boolean;
}
export interface CheckDefinition {
    id: string;
    scope: AuditScope;
    title: string;
    requires: readonly string[];
    /** Bumped when the check's rules change: results of two versions are not compared. */
    version: string;
    /** Known before a run: whether it can run on this commit. */
    availability(c: CheckContext): {
        availability: "available" | "blocked" | "not-applicable";
        reasonCode?: string;
    };
    /** The text of every input besides the commit that decides its result. */
    configuration(c: CheckContext): string;
    run(c: CheckContext): Promise<CheckOutcome>;
}
/** A message without what varies while the problem stays: positions, counts, "and 2 other files". */
export declare const stableSubject: (message: string) => string;
export declare const CHECKS: readonly CheckDefinition[];
/** The adapter's version, with its engine's: results of two engines are not compared. */
export declare const adapterVersion: (d: CheckDefinition, c: CheckContext) => string;
/** What else a stored result depends on: a security exception ends on a day. */
export declare const cacheDay: (d: CheckDefinition, c: CheckContext) => string;
export declare const configurationDigest: (d: CheckDefinition, c: CheckContext) => string;
