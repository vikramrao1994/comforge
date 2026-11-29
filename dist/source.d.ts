/**
 * A knowledge source: one repository's index or bundle behind the three reads a host serves.
 *
 * A host that serves several repositories holds one source per repository and routes a
 * request to exactly one of them. A source never names a host path: its status carries
 * counts, the freshness and the revision, not where the files live.
 */
import { z } from "zod";
import type { BundleReference, KnowledgeBundle } from "./bundle.ts";
import { type GetOutput, type SearchOutput } from "./contracts.ts";
import type { KnowledgeService } from "./service.ts";
export declare const SourceStatusSchema: z.ZodObject<{
    kind: z.ZodLiteral<"status">;
    source: z.ZodEnum<{
        bundle: "bundle";
        index: "index";
    }>;
    freshness: z.ZodObject<{
        status: z.ZodEnum<{
            behind: "behind";
            current: "current";
            refreshed: "refreshed";
            snapshot: "snapshot";
            stale: "stale";
            unknown: "unknown";
        }>;
        checkedAt: z.ZodString;
        head: z.ZodNullable<z.ZodString>;
        branch: z.ZodNullable<z.ZodString>;
        indexedHead: z.ZodNullable<z.ZodString>;
        indexedAt: z.ZodNullable<z.ZodString>;
        referenceHead: z.ZodOptional<z.ZodNullable<z.ZodString>>;
        error: z.ZodOptional<z.ZodString>;
    }, z.core.$strict>;
    policyDigest: z.ZodString;
    retrieval: z.ZodEnum<{
        hybrid: "hybrid";
        lexical: "lexical";
    }>;
    documents: z.ZodNumber;
    sections: z.ZodNumber;
    checkout: z.ZodOptional<z.ZodObject<{
        head: z.ZodNullable<z.ZodString>;
        branch: z.ZodNullable<z.ZodString>;
        detached: z.ZodBoolean;
    }, z.core.$strict>>;
    index: z.ZodOptional<z.ZodObject<{
        databaseBytes: z.ZodNumber;
        schemaVersion: z.ZodNumber;
        parserVersion: z.ZodNumber;
        documents: z.ZodNumber;
        sections: z.ZodNumber;
        archivedDocuments: z.ZodNumber;
        documentsWithTicket: z.ZodNumber;
        documentsWithVerdictText: z.ZodNumber;
        documentsWithVerdictLetter: z.ZodNumber;
        parseFallbacks: z.ZodNumber;
        documentsWithRedactions: z.ZodNumber;
        byGitState: z.ZodRecord<z.ZodString, z.ZodNumber>;
    }, z.core.$strict>>;
    lastRun: z.ZodOptional<z.ZodNullable<z.ZodObject<{
        id: z.ZodNumber;
        kind: z.ZodString;
        status: z.ZodString;
        startedAt: z.ZodString;
        finishedAt: z.ZodNullable<z.ZodString>;
        durationMs: z.ZodNullable<z.ZodNumber>;
        head: z.ZodNullable<z.ZodString>;
        discovered: z.ZodNumber;
        added: z.ZodNumber;
        updated: z.ZodNumber;
        metadataUpdated: z.ZodNumber;
        removed: z.ZodNumber;
        unchanged: z.ZodNumber;
        renamed: z.ZodNumber;
        parseFallbacks: z.ZodNumber;
        exclusions: z.ZodRecord<z.ZodString, z.ZodNumber>;
        error: z.ZodNullable<z.ZodString>;
    }, z.core.$strict>>>;
    bundle: z.ZodOptional<z.ZodObject<{
        repository: z.ZodString;
        revision: z.ZodString;
        revisionDate: z.ZodNullable<z.ZodString>;
        logicalDigest: z.ZodString;
        history: z.ZodNullable<z.ZodString>;
        bytes: z.ZodNumber;
    }, z.core.$strict>>;
}, z.core.$strict>;
export type SourceStatus = z.infer<typeof SourceStatusSchema>;
export interface KnowledgeSource {
    search(input: unknown): Promise<SearchOutput>;
    get(input: unknown): Promise<GetOutput>;
    status(): Promise<SourceStatus>;
    close(): void;
}
/** A local index as a source. `hybrid` needs a service created with an embedder. */
export declare function serviceSource(service: KnowledgeService, options?: {
    hybrid?: boolean;
}): KnowledgeSource;
/**
 * A verified bundle as a source. `reference` is asked on every call for the revision the
 * bundle should represent; without it every answer is a `snapshot` of the bundle's commit.
 * A bundle that failed verification answers nothing: every read throws its refusal.
 */
export declare function bundleSource(bundle: KnowledgeBundle, options?: {
    reference?: () => BundleReference | Promise<BundleReference>;
    hybrid?: boolean;
}): KnowledgeSource;
