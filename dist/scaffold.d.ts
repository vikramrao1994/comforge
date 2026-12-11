import type { Repository } from "./repository.ts";
export declare const SCAFFOLD_KINDS: readonly ["architecture", "hygiene", "security"];
export type ScaffoldKind = (typeof SCAFFOLD_KINDS)[number];
/** Languages the architecture analyzers read. */
export declare const SCAFFOLD_LANGUAGES: readonly ["go", "typescript", "rust"];
export type ScaffoldLanguage = (typeof SCAFFOLD_LANGUAGES)[number];
export interface Scaffold {
    readonly kind: ScaffoldKind;
    readonly path: string;
    /** The policy text (2-space JSON and a final newline), already parsed by its schema. */
    readonly text: string;
    /** What the owner should review before committing it. */
    readonly notes: readonly string[];
}
export interface Unsupported {
    readonly kind: ScaffoldKind;
    readonly reason: string;
}
export declare function scaffoldHygiene(repo: Repository, languages: readonly ScaffoldLanguage[], planned?: readonly string[]): Scaffold;
export declare function scaffoldSecurity(repo: Repository, languages: readonly ScaffoldLanguage[]): Scaffold;
export declare function scaffoldArchitecture(repo: Repository, languages: readonly ScaffoldLanguage[]): Promise<Scaffold | Unsupported>;
