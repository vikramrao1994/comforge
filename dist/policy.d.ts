import { z } from "zod";
import { type DocType } from "./contracts.ts";
export interface DocTypeRule {
    /** Lower-cased path prefix. */
    readonly prefix?: string;
    /** Lower-cased exact paths. */
    readonly paths?: readonly string[];
    /** Regular expression source tested on the lower-cased file name without `.md`. */
    readonly stem?: string;
    readonly type: DocType;
}
export interface KnowledgePolicy {
    /** Bumped by the owner of the policy when its meaning changes without its data changing. */
    readonly version: number;
    /** git pathspecs that bound every listing; nothing outside them is ever read. */
    readonly pathspecs: readonly string[];
    /** Directory prefixes (with trailing slash) whose Markdown is indexed at any depth. */
    readonly prefixes: readonly string[];
    /** Prefixes indexed only at an exact path depth (`depth` counts the file itself). */
    readonly shallowPrefixes: readonly {
        readonly prefix: string;
        readonly depth: number;
    }[];
    /** Exact paths indexed although they are under no prefix. */
    readonly rootFiles: readonly string[];
    /** Directory names never indexed, at any depth. */
    readonly excludedSegments: readonly string[];
    /** Exact paths never indexed (generated files that duplicate their sources). */
    readonly excludedFiles: readonly string[];
    /** Directory name that marks historical documents. */
    readonly archiveSegment: string;
    readonly maxDocumentBytes: number;
    /**
     * Regular expression source for one ticket id, without anchors or capture groups. The
     * default is `PREFIX-…-NNN` with an optional letter-led suffix. Matched case-insensitively;
     * ids are stored upper-cased.
     */
    readonly ticketPattern: string;
    /** First match wins; without a match a document with a ticket is a report, else a document. */
    readonly docTypeRules: readonly DocTypeRule[];
    readonly domain: {
        /** Top-level directories whose second path segment is the domain. */
        readonly nestedRoots: readonly string[];
        /** Top-level directory → domain. */
        readonly byTop: Readonly<Record<string, string>>;
        /** Domain of a file at the repository root. */
        readonly root: string;
    };
    /** What an exact-revision bundle for a checkout-free host may contain. */
    readonly bundle: {
        readonly prefixes: readonly string[];
        readonly rootFiles: readonly string[];
        /** Email domains left readable in a bundle; every other address is redacted. */
        readonly keepEmailDomains: readonly string[];
    };
}
export declare const DEFAULT_TICKET_PATTERN = "[A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*?-\\d{3}(?:[A-Za-z][A-Za-z0-9]*)?";
/** A conservative default for a repository that keeps its documents under `docs/`. */
export declare const DEFAULT_POLICY: KnowledgePolicy;
/** SHA-256 of the policy's canonical JSON: equal digests mean the same corpus rules. */
export declare function policyDigest(policy: KnowledgePolicy): string;
export interface TicketGrammar {
    readonly inHeading: RegExp;
    readonly inFilename: RegExp;
    /** Global; use with `matchAll` or `replace` only. */
    readonly anywhere: RegExp;
}
export declare function ticketGrammar(policy: KnowledgePolicy): TicketGrammar;
/** Refuses a policy that could read outside the repository or that cannot be compiled. */
export declare function assertPolicy(policy: KnowledgePolicy): KnowledgePolicy;
/** The policy as untrusted JSON (a configuration file): strict, bounded, then `assertPolicy`. */
export declare const KnowledgePolicySchema: z.ZodObject<{
    version: z.ZodNumber;
    pathspecs: z.ZodArray<z.ZodString>;
    prefixes: z.ZodArray<z.ZodString>;
    shallowPrefixes: z.ZodArray<z.ZodObject<{
        prefix: z.ZodString;
        depth: z.ZodNumber;
    }, z.core.$strict>>;
    rootFiles: z.ZodArray<z.ZodString>;
    excludedSegments: z.ZodArray<z.ZodString>;
    excludedFiles: z.ZodArray<z.ZodString>;
    archiveSegment: z.ZodString;
    maxDocumentBytes: z.ZodNumber;
    ticketPattern: z.ZodString;
    docTypeRules: z.ZodArray<z.ZodObject<{
        prefix: z.ZodOptional<z.ZodString>;
        paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
        stem: z.ZodOptional<z.ZodString>;
        type: z.ZodEnum<{
            agent: "agent";
            architecture: "architecture";
            audit: "audit";
            decision: "decision";
            document: "document";
            guide: "guide";
            instructions: "instructions";
            knowledge: "knowledge";
            planning: "planning";
            protocol: "protocol";
            report: "report";
            review: "review";
            security: "security";
            skill: "skill";
        }>;
    }, z.core.$strict>>;
    domain: z.ZodObject<{
        nestedRoots: z.ZodArray<z.ZodString>;
        byTop: z.ZodRecord<z.ZodString, z.ZodString>;
        root: z.ZodString;
    }, z.core.$strict>;
    bundle: z.ZodObject<{
        prefixes: z.ZodArray<z.ZodString>;
        rootFiles: z.ZodArray<z.ZodString>;
        keepEmailDomains: z.ZodArray<z.ZodString>;
    }, z.core.$strict>;
}, z.core.$strict>;
/** Parses and checks a policy read from a file. Throws a `TypeError` naming the first problem. */
export declare function parsePolicy(value: unknown): KnowledgePolicy;
