import { type VerificationReport } from "./contracts.ts";
import { modelClaims } from "./modelEvidence.ts";
export declare const EVIDENCE_LIMITS: {
    readonly bytes: number;
    readonly steps: 40;
    readonly findings: 20;
};
export interface EvidenceQuestion {
    readonly scope: string;
    readonly says: string;
    readonly model: string | null;
    /** What the file claims. `not-judged`: the question could not be put to the engine at all. */
    readonly claims: VerificationReport["outcome"] | "not-judged";
    readonly reason: string | null;
    readonly complete: boolean;
    readonly states: number;
    readonly bounds: VerificationReport["bounds"] | null;
    readonly notCovered: readonly string[];
    /** Incomplete facts that the policy let pass. */
    readonly tolerated: readonly string[];
    readonly gaps: readonly string[];
    readonly findings: readonly string[];
    readonly steps: readonly string[];
    /** There was more than is shown here. */
    readonly shortened: boolean;
    /** Of a model that a repository brings itself (0.2.0): its own bounds, engine, assumptions and guards. */
    readonly consumer?: ReturnType<typeof modelClaims>;
}
export type Evidence = {
    readonly state: "unreadable";
    readonly why: string;
} | {
    readonly state: "read";
    /** Always the same: a file is a claim. Whoever needs to know runs the check. */
    readonly standing: "claimed-by-the-file";
    readonly repository: string;
    readonly head: string;
    /** Null: no commit was named to compare it with. */
    readonly current: boolean | null;
    readonly engine: VerificationReport["engine"] | null;
    readonly questions: readonly EvidenceQuestion[];
    /** Models that the repository describes and that this run was not asked about (0.2.0). */
    readonly notAsked?: readonly string[];
};
/** A model checker's report by its look, so that any other file is left alone. */
export declare const looksLikeEvidence: (text: string) => boolean;
export declare function readEvidence(text: string, expectHead?: string): Evidence;
