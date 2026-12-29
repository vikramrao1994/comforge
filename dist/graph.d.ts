/**
 * What of a repository's graph and policy the oracle can judge, and what it cannot.
 *
 * It covers two rule types, `domain-dependencies` and `cycles`, over resolved edges. What it does not
 * cover is refused by name, never judged approximately: a second rule of a type, two domains with one
 * root, a Go file (a Go import names a folder), a coverage choice that depends on globs. The facts are
 * the analyzers'; whether they are complete and trusted stays the host's decision, passed in `gaps`.
 */
import type { GraphInput } from "./contracts.ts";
/** The parts of `comforge-dependency-graph/v1` that are read here. */
export interface GraphFacts {
    readonly analyzers: readonly {
        readonly id: string;
        readonly status: string;
        readonly facts?: readonly string[] | undefined;
    }[];
    readonly files: readonly {
        readonly path: string;
        readonly analyzer?: string | undefined;
        readonly language: string;
        readonly parsed?: boolean | undefined;
    }[];
    readonly edges: readonly {
        readonly from: string;
        readonly to?: string | undefined;
        readonly specifier?: string | undefined;
        readonly kind: string;
        readonly relation: string;
        readonly resolution: string;
    }[];
    readonly diagnostics: readonly {
        readonly kind: string;
        readonly analyzer?: string | undefined;
    }[];
}
interface PolicyRule {
    readonly id: string;
    readonly type: string;
    readonly severity?: string;
    readonly ignoreKinds?: readonly string[];
    readonly exceptions?: readonly unknown[];
    readonly kinds?: readonly string[];
    readonly relations?: readonly string[];
    readonly scope?: string;
}
/** The parts of `comforge-architecture-policy/v1`, defaults applied, that are read here. */
export interface PolicyFacts {
    readonly domains: readonly {
        readonly id: string;
        readonly root: string;
        readonly mayImport: readonly string[];
    }[];
    readonly analyzers: Readonly<Record<string, unknown>>;
    readonly coverage: {
        readonly require?: readonly string[] | undefined;
        readonly parseFailures: string;
        readonly unresolved: string;
        readonly unsupported: string;
        readonly acknowledged: readonly unknown[];
    };
    readonly rules: readonly PolicyRule[];
}
export type Projection = {
    readonly ok: true;
    readonly input: GraphInput;
    /** The types of rule that are judged. */
    readonly asked: readonly string[];
    /** Rules of the policy that are not, by id. */
    readonly notCovered: readonly string[];
    /** Incomplete facts that the policy lets pass: a proof is in spite of them. */
    readonly tolerated: readonly string[];
} | {
    readonly ok: false;
    readonly unsupported: readonly string[];
};
export declare function projectGraph(graph: GraphFacts, policy: PolicyFacts, options?: {
    readonly metadataLanguages?: ReadonlySet<string>;
    readonly gaps?: readonly string[];
    readonly tolerated?: readonly string[];
}): Projection;
export {};
