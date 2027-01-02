/**
 * The tool contracts of comforge-mcp: names, the profiles that may discover and call each
 * tool, whether it executes repository commands, and strict versioned input schemas.
 *
 * Every input object is `.strict()`: an unknown field (a forged internal option such as
 * `authorized`, a path, a URL, a credential, a runtime adapter) is refused before a handler
 * runs. A repository is named by its allowlisted id, never by a path.
 */
import { z } from "zod";
export declare const RESULT_SCHEMA = "comforge-mcp/v1";
export declare const ERROR_SCHEMA = "comforge-mcp-error/v1";
export declare const CAPABILITIES_SCHEMA = "comforge-mcp-capabilities/v1";
export declare const PROFILES: readonly ["read-only", "reviewer", "executor", "publisher"];
export type Profile = (typeof PROFILES)[number];
/** Bounds every response is held to. Larger detail is paginated, never silently dropped. */
export declare const LIMITS: {
    /** Serialized size of one tool result's structured content. */
    readonly maxResultChars: 48000;
    /** One untrusted text field (issue body, review body, patch) unless detail is requested. */
    readonly excerptChars: 2000;
    /** One untrusted text field when detail is requested. */
    readonly detailChars: 20000;
    readonly pageSize: 10;
    readonly maxPageSize: 50;
    /** Serialized size of a deliver result document. */
    readonly maxResultDocumentChars: 200000;
};
export declare const KNOWLEDGE_LIMITS: {
    readonly queryChars: 500;
    readonly maxResults: 20;
    readonly defaultResults: 8;
    readonly maxSectionsPerDocument: 3;
    readonly maxSelectedSections: 12;
    readonly defaultGetBytes: 20000;
    /** Lower than the knowledge package's own 60,000: one tool result is bounded by `LIMITS`. */
    readonly maxGetBytes: 40000;
};
export declare const DISPATCH_JOB_STATES: readonly ["discovered", "awaiting_authorization", "ready", "claimed", "preparing", "running", "verifying", "delivering", "completed", "blocked", "failed", "cancelled", "uncertain", "superseded"];
/** An owner-signed grant envelope, verified by @comforge/cli against the trusted keys. */
export declare const GrantEnvelope: z.ZodObject<{
    grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
    keyId: z.ZodString;
    signature: z.ZodString;
}, z.core.$strict>;
export declare const INPUTS: {
    readonly comforge_capabilities: z.ZodObject<{}, z.core.$strict>;
    readonly comforge_context: z.ZodObject<{
        repository: z.ZodString;
        task: z.ZodOptional<z.ZodString>;
        orient: z.ZodOptional<z.ZodBoolean>;
        initiative: z.ZodOptional<z.ZodString>;
        expand: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            delivery: "delivery";
            provisioning: "provisioning";
            specification: "specification";
            validation: "validation";
        }>>>;
        known: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly comforge_status: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodOptional<z.ZodString>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_evidence: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodString;
        section: z.ZodEnum<{
            completions: "completions";
            operations: "operations";
            publications: "publications";
            revisions: "revisions";
            validations: "validations";
        }>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_issue: z.ZodObject<{
        repository: z.ZodString;
        number: z.ZodOptional<z.ZodNumber>;
        state: z.ZodOptional<z.ZodEnum<{
            all: "all";
            closed: "closed";
            open: "open";
        }>>;
        detail: z.ZodOptional<z.ZodBoolean>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_pr: z.ZodObject<{
        repository: z.ZodString;
        number: z.ZodNumber;
        include: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            checks: "checks";
            files: "files";
            reviews: "reviews";
        }>>>;
        expectedHeadSha: z.ZodOptional<z.ZodString>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_start: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodString;
        issue: z.ZodOptional<z.ZodNumber>;
        expectDigest: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly comforge_revise: z.ZodObject<{
        repository: z.ZodString;
        pr: z.ZodNumber;
        reviewedHead: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly comforge_tdd: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodString;
        action: z.ZodEnum<{
            begin: "begin";
            exception: "exception";
            green: "green";
            recommend: "recommend";
            red: "red";
            refactor: "refactor";
            reset: "reset";
            status: "status";
        }>;
        criterion: z.ZodOptional<z.ZodString>;
        expect: z.ZodOptional<z.ZodArray<z.ZodString>>;
        allowMissing: z.ZodOptional<z.ZodBoolean>;
        abandon: z.ZodOptional<z.ZodBoolean>;
        acceptDirty: z.ZodOptional<z.ZodBoolean>;
        noOp: z.ZodOptional<z.ZodBoolean>;
        reason: z.ZodOptional<z.ZodString>;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
        issue: z.ZodOptional<z.ZodNumber>;
        expectDigest: z.ZodOptional<z.ZodString>;
        taskType: z.ZodOptional<z.ZodString>;
        deterministic: z.ZodOptional<z.ZodEnum<{
            no: "no";
            unknown: "unknown";
            yes: "yes";
        }>>;
        meaningfulRed: z.ZodOptional<z.ZodEnum<{
            no: "no";
            unknown: "unknown";
            yes: "yes";
        }>>;
        mixedScope: z.ZodOptional<z.ZodEnum<{
            no: "no";
            unknown: "unknown";
            yes: "yes";
        }>>;
    }, z.core.$strict>;
    readonly comforge_verify: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodString;
        commit: z.ZodOptional<z.ZodString>;
        with: z.ZodOptional<z.ZodArray<z.ZodString>>;
    }, z.core.$strict>;
    readonly comforge_deliver: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodString;
        title: z.ZodString;
        result: z.ZodRecord<z.ZodString, z.ZodUnknown>;
        closes: z.ZodOptional<z.ZodNumber>;
        draft: z.ZodOptional<z.ZodBoolean>;
        withoutPullRequest: z.ZodOptional<z.ZodBoolean>;
        execute: z.ZodBoolean;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    readonly comforge_recover: z.ZodObject<{
        repository: z.ZodString;
        initiative: z.ZodString;
        execute: z.ZodBoolean;
        abandon: z.ZodOptional<z.ZodBoolean>;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    readonly comforge_cleanup: z.ZodObject<{
        repository: z.ZodString;
        target: z.ZodString;
        execute: z.ZodBoolean;
        allowMissingCompletion: z.ZodOptional<z.ZodBoolean>;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    readonly comforge_prs: z.ZodObject<{
        repository: z.ZodString;
        state: z.ZodOptional<z.ZodEnum<{
            all: "all";
            closed: "closed";
            open: "open";
        }>>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_comments: z.ZodObject<{
        repository: z.ZodString;
        number: z.ZodNumber;
        detail: z.ZodOptional<z.ZodBoolean>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_reviews: z.ZodObject<{
        repository: z.ZodString;
        pr: z.ZodNumber;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_artifact: z.ZodObject<{
        repository: z.ZodString;
        commit: z.ZodString;
        path: z.ZodString;
    }, z.core.$strict>;
    readonly comforge_artifacts: z.ZodObject<{
        repository: z.ZodString;
        issue: z.ZodOptional<z.ZodNumber>;
        pr: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_artifact_content: z.ZodObject<{
        repository: z.ZodString;
        issue: z.ZodOptional<z.ZodNumber>;
        pr: z.ZodOptional<z.ZodNumber>;
        id: z.ZodOptional<z.ZodString>;
        url: z.ZodOptional<z.ZodString>;
        expectHead: z.ZodOptional<z.ZodString>;
        maxChars: z.ZodOptional<z.ZodNumber>;
        delivery: z.ZodOptional<z.ZodEnum<{
            image: "image";
            link: "link";
            resource: "resource";
        }>>;
    }, z.core.$strict>;
    readonly comforge_artifacts_attach: z.ZodObject<{
        repository: z.ZodString;
        issue: z.ZodOptional<z.ZodNumber>;
        pr: z.ZodOptional<z.ZodNumber>;
        files: z.ZodArray<z.ZodObject<{
            filename: z.ZodString;
            text: z.ZodOptional<z.ZodString>;
            contentBase64: z.ZodOptional<z.ZodString>;
        }, z.core.$strict>>;
        purpose: z.ZodEnum<{
            evidence: "evidence";
            input: "input";
            output: "output";
            reference: "reference";
            review: "review";
        }>;
        commit: z.ZodOptional<z.ZodString>;
        note: z.ZodOptional<z.ZodString>;
        supersedes: z.ZodOptional<z.ZodString>;
        expiresAt: z.ZodOptional<z.ZodString>;
        deletable: z.ZodOptional<z.ZodBoolean>;
        audience: z.ZodOptional<z.ZodEnum<{
            readers: "readers";
            writers: "writers";
        }>>;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
        execute: z.ZodBoolean;
    }, z.core.$strict>;
    readonly comforge_publish_review: z.ZodObject<{
        repository: z.ZodString;
        review: z.ZodRecord<z.ZodString, z.ZodUnknown>;
        execute: z.ZodBoolean;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    readonly comforge_publish_specification: z.ZodObject<{
        repository: z.ZodString;
        ticket: z.ZodString;
        title: z.ZodString;
        body: z.ZodString;
        issue: z.ZodOptional<z.ZodNumber>;
        idempotencyKey: z.ZodOptional<z.ZodString>;
        execute: z.ZodBoolean;
        grant: z.ZodOptional<z.ZodObject<{
            grant: z.ZodRecord<z.ZodString, z.ZodUnknown>;
            keyId: z.ZodString;
            signature: z.ZodString;
        }, z.core.$strict>>;
    }, z.core.$strict>;
    readonly comforge_publish_comment: z.ZodObject<{
        repository: z.ZodString;
        issue: z.ZodNumber;
        body: z.ZodString;
        idempotencyKey: z.ZodString;
        relatedReview: z.ZodOptional<z.ZodObject<{
            prNumber: z.ZodNumber;
            commentId: z.ZodNumber;
            reviewedHeadSha: z.ZodString;
        }, z.core.$strict>>;
        execute: z.ZodBoolean;
    }, z.core.$strict>;
    readonly comforge_knowledge_search: z.ZodObject<{
        repository: z.ZodString;
        query: z.ZodDefault<z.ZodString>;
        ticket: z.ZodOptional<z.ZodString>;
        docType: z.ZodOptional<z.ZodArray<z.ZodEnum<{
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
        }>>>;
        domain: z.ZodOptional<z.ZodArray<z.ZodString>>;
        pathPrefix: z.ZodOptional<z.ZodString>;
        verdictLetter: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            A: "A";
            B: "B";
            C: "C";
            D: "D";
            E: "E";
            F: "F";
            G: "G";
            H: "H";
        }>>>;
        hasVerdict: z.ZodOptional<z.ZodBoolean>;
        gitState: z.ZodOptional<z.ZodArray<z.ZodEnum<{
            added: "added";
            committed: "committed";
            modified: "modified";
            untracked: "untracked";
        }>>>;
        includeArchive: z.ZodDefault<z.ZodBoolean>;
        limit: z.ZodDefault<z.ZodNumber>;
        sectionsPerDocument: z.ZodDefault<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_knowledge_get: z.ZodObject<{
        repository: z.ZodString;
        path: z.ZodOptional<z.ZodString>;
        ticket: z.ZodOptional<z.ZodString>;
        mode: z.ZodDefault<z.ZodEnum<{
            full: "full";
            outline: "outline";
            sections: "sections";
        }>>;
        sections: z.ZodOptional<z.ZodArray<z.ZodString>>;
        maxBytes: z.ZodDefault<z.ZodNumber>;
        known: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    readonly comforge_knowledge_status: z.ZodObject<{
        repository: z.ZodString;
    }, z.core.$strict>;
    readonly comforge_dispatch_status: z.ZodObject<{
        repository: z.ZodString;
    }, z.core.$strict>;
    readonly comforge_dispatch_jobs: z.ZodObject<{
        repository: z.ZodString;
        state: z.ZodOptional<z.ZodEnum<{
            awaiting_authorization: "awaiting_authorization";
            blocked: "blocked";
            cancelled: "cancelled";
            claimed: "claimed";
            completed: "completed";
            delivering: "delivering";
            discovered: "discovered";
            failed: "failed";
            preparing: "preparing";
            ready: "ready";
            running: "running";
            superseded: "superseded";
            uncertain: "uncertain";
            verifying: "verifying";
        }>>;
        cursor: z.ZodOptional<z.ZodString>;
        pageSize: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_dispatch_job: z.ZodObject<{
        repository: z.ZodString;
        job: z.ZodString;
        events: z.ZodOptional<z.ZodNumber>;
    }, z.core.$strict>;
    readonly comforge_dispatch_intervention: z.ZodObject<{
        repository: z.ZodString;
        job: z.ZodString;
    }, z.core.$strict>;
    readonly comforge_dispatch_events: z.ZodObject<{
        repository: z.ZodString;
        after: z.ZodOptional<z.ZodNumber>;
        pageSize: z.ZodOptional<z.ZodNumber>;
        types: z.ZodOptional<z.ZodArray<z.ZodString>>;
        order: z.ZodOptional<z.ZodEnum<{
            newest: "newest";
            oldest: "oldest";
        }>>;
    }, z.core.$strict>;
};
export type ToolName = keyof typeof INPUTS;
export declare const TOOL_NAMES: ToolName[];
export interface ToolContract {
    name: ToolName;
    title: string;
    description: string;
    /** The least profile that may discover and call the tool. */
    profiles: readonly Profile[];
    /** Runs repository commands (clone, validation, push): needs local trust or host isolation. */
    executes: boolean;
    /** May write to GitHub when `execute: true`. */
    writes: boolean;
    destructive: boolean;
}
/** Descriptions are deliberately short: they are paid for on every discovery. */
export declare const TOOLS: Readonly<Record<ToolName, ToolContract>>;
/**
 * Tool sets (0.8.0): an operator's static choice of which tools a server lists, for one kind of
 * task. A set only narrows: a tool is listed when the principal's profiles permit it AND the set
 * names it, so a set never grants anything and nothing changes during a session. A tool outside
 * the set is not registered; `comforge_capabilities` names the set and what it left out.
 */
export declare const TOOLSETS: {
    readonly knowledge: readonly ["comforge_capabilities", "comforge_knowledge_search", "comforge_knowledge_get", "comforge_knowledge_status"];
    readonly investigation: readonly ["comforge_capabilities", "comforge_context", "comforge_status", "comforge_evidence", "comforge_issue", "comforge_pr", "comforge_prs", "comforge_comments", "comforge_reviews", "comforge_artifact", "comforge_knowledge_search", "comforge_knowledge_get"];
    readonly review: readonly ["comforge_capabilities", "comforge_issue", "comforge_pr", "comforge_comments", "comforge_reviews", "comforge_artifact", "comforge_artifacts", "comforge_artifact_content", "comforge_publish_review", "comforge_knowledge_search", "comforge_knowledge_get"];
    readonly execution: readonly ["comforge_capabilities", "comforge_context", "comforge_issue", "comforge_start", "comforge_revise", "comforge_verify", "comforge_tdd", "comforge_deliver", "comforge_recover"];
    readonly artifacts: readonly ["comforge_capabilities", "comforge_artifacts", "comforge_artifact_content", "comforge_artifacts_attach"];
    readonly monitoring: readonly ["comforge_capabilities", "comforge_dispatch_status", "comforge_dispatch_jobs", "comforge_dispatch_job", "comforge_dispatch_intervention", "comforge_dispatch_events"];
    readonly maintenance: readonly ["comforge_capabilities", "comforge_context", "comforge_status", "comforge_evidence", "comforge_pr", "comforge_prs", "comforge_recover", "comforge_cleanup"];
};
export type Toolset = keyof typeof TOOLSETS;
export declare const TOOLSET_NAMES: Toolset[];
/** The GitHub reads: unlisted when the host reports no reachable tracker (no credential, offline). */
export declare const TRACKER_READS: readonly ToolName[];
/** The knowledge reads: listed only where the host supplies a knowledge source. */
export declare const KNOWLEDGE_TOOLS: readonly ToolName[];
/** 0.18.0: the dispatch monitoring reads: listed only where the host serves a dispatch feed. */
export declare const DISPATCH_TOOLS: readonly ToolName[];
/** Reviewer reads patches and review bodies in detail; read-only gets summaries. */
export declare const DETAIL_PROFILES: readonly Profile[];
export interface Principal {
    /** Stable, non-secret identifier for audit and session binding. */
    id: string;
    profiles: readonly Profile[];
    /** Allowlisted repository ids this principal may use; "*" means every configured one. */
    repositories: readonly string[] | "*";
}
export declare const PrincipalSchema: z.ZodObject<{
    id: z.ZodString;
    profiles: z.ZodArray<z.ZodEnum<{
        executor: "executor";
        publisher: "publisher";
        "read-only": "read-only";
        reviewer: "reviewer";
    }>>;
    repositories: z.ZodUnion<readonly [z.ZodLiteral<"*">, z.ZodArray<z.ZodString>]>;
}, z.core.$strict>;
