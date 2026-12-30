import { type ModelPack } from "./models.ts";
import { type Registration } from "./settings.ts";
/** The compiler's archives, from its own release page. */
export declare const COMPILER_ARCHIVES: Readonly<Record<string, {
    readonly name: string;
    readonly sha256: string;
}>>;
export declare const COMPILER: string;
export type Built = {
    readonly ok: true;
    readonly registration: Registration;
} | {
    readonly ok: false;
    readonly problem: string;
};
/**
 * Only standard input and output, and only the pinned checker. Both files are compared word for word with
 * what they must be, so that nothing has to be understood in them.
 */
export declare function packageProblem(manifest: string, lock: string): string | null;
export declare function buildModelEngine(o: {
    readonly checkout: string;
    /** The packs that this engine answers for; they describe one engine. */
    readonly packs: readonly ModelPack[];
    /** The compiler's archive. */
    readonly archive: string;
    /** Where the program goes: outside the repository. */
    readonly out: string;
    readonly platform?: string;
}): Built;
