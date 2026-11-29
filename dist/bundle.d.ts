import { type Freshness, type GetOutput, type SearchOutput } from "./contracts.ts";
import { type KnowledgePolicy } from "./policy.ts";
import type { Embedder } from "./semantic/embedder.ts";
import type { KnowledgeDatabase, SqliteOpener } from "./sqlite.ts";
export declare const BUNDLE_SCHEMA = "comforge-knowledge-bundle/v1";
export declare function isBundleCorpusPath(p: string, policy: KnowledgePolicy): boolean;
/** Personal addresses are not engineering evidence; the policy lists the domains that stay. */
export declare function redactPersonalData(text: string, keepDomains: readonly string[]): {
    text: string;
    count: number;
};
/**
 * SHA-256 over the canonical rows: every document and section in key order, without the
 * build time, row ids or anything else the engine or the clock decides.
 */
export declare function logicalDigest(db: KnowledgeDatabase): string;
export interface BundleDescriptor {
    schema: typeof BUNDLE_SCHEMA;
    /** `owner/name` of the repository the blobs came from. */
    repository: string;
    revision: string;
    /** Committer date of `revision`; the bundle's only timestamp. */
    revisionDate: string;
    policyDigest: string;
    policyVersion: number;
    schemaVersion: number;
    parserVersion: number;
    logicalDigest: string;
    documents: number;
    sections: number;
    history: "full" | "shallow";
    personalDataRedactions: number;
    exclusions: Record<string, number>;
    /** Size and SHA-256 of this build's file. */
    bytes: number;
    sha256: string;
}
export declare function bundleDescriptorFile(bundleFile: string): string;
/**
 * Build the bundle for one committed revision of the repository at `root`, and write its
 * descriptor beside it. Both replace any previous files atomically (write beside, rename).
 */
export declare function buildKnowledgeBundle(options: {
    root: string;
    repository: string;
    revision: string;
    policy: KnowledgePolicy;
    sqlite: SqliteOpener;
    outFile: string;
}): BundleDescriptor;
export type BundleHealth = "healthy" | "unavailable" | "rejected";
/** Why a bundle answers nothing. Stable codes; none carries document text. */
export type BundleRefusal = "missing" | "corrupt" | "not-a-bundle" | "schema-mismatch" | "repository-mismatch" | "policy-mismatch" | "revision-mismatch" | "file-digest-mismatch" | "content-digest-mismatch";
export declare class KnowledgeBundleUnavailableError extends Error {
    readonly health: Exclude<BundleHealth, "healthy">;
    readonly refusal: BundleRefusal;
    constructor(health: Exclude<BundleHealth, "healthy">, refusal: BundleRefusal);
}
/** What the host knows about the branch the bundle should represent, per call. */
export interface BundleReference {
    /**
     * The reference revision (for example the default branch head): a commit, `null` when the
     * host tried and could not determine it, or omitted when the host does not compare.
     */
    referenceHead?: string | null;
}
export interface KnowledgeBundle {
    health: BundleHealth;
    refusal: BundleRefusal | null;
    file: string;
    repository: string | null;
    revision: string | null;
    revisionDate: string | null;
    policyDigest: string | null;
    logicalDigest: string | null;
    history: string | null;
    bytes: number | null;
    documents: number | null;
    sections: number | null;
    freshness(reference?: BundleReference): Freshness;
    search(input: unknown, reference?: BundleReference): SearchOutput;
    /** Hybrid when this bundle's verified vectors and an embedder exist; else lexical. */
    searchHybrid(input: unknown, reference?: BundleReference): Promise<SearchOutput>;
    get(input: unknown, reference?: BundleReference): GetOutput;
    close(): void;
}
export interface OpenBundleOptions {
    file: string;
    sqlite: SqliteOpener;
    policy: KnowledgePolicy;
    expect: {
        /** The repository this host binding serves; a bundle of another repository is refused. */
        repository: string;
        /** Pin the commit, when the host knows which revision it deployed. */
        revision?: string;
        /** Pin the file, from the descriptor the host trusts. */
        sha256?: string;
    };
    /** Recompute the logical digest on open (default true); it reads every row once. */
    verifyContent?: boolean;
    embedder?: Embedder | null;
    semanticDisabled?: boolean;
    vectorsFile?: string;
}
/** Open and verify a bundle. Never throws: an unusable file yields a fail-closed handle. */
export declare function openKnowledgeBundle(options: OpenBundleOptions): KnowledgeBundle;
