export interface Skill {
    name: string;
    /** The CLI version that first shipped the current text; test/skills.test.ts keeps it honest. */
    version: string;
    description: string;
    body: string;
}
export declare const SKILLS: readonly Skill[];
export declare const skillFile: (s: Skill) => string;
export declare const textDigest: (text: string) => string;
/**
 * Every text an earlier release installed, by digest, with the first version that shipped it. A file
 * with one of these digests is ours and unedited, also where no manifest was written.
 */
export declare const RELEASED_SKILLS: Readonly<Record<string, Readonly<Record<string, string>>>>;
export declare const SKILLS_MANIFEST = "comforge-skills.json";
export declare const SKILLS_MANIFEST_SCHEMA = "comforge-skills-manifest/v1";
export interface SkillsManifest {
    schema: typeof SKILLS_MANIFEST_SCHEMA;
    skills: {
        name: string;
        version: string;
        digest: string;
    }[];
    /** Edited skills the owner decided to keep, each with the text that was decided on. */
    kept?: {
        name: string;
        digest: string;
    }[];
}
/** What this version installs. Repository text once written: it informs, and proves nothing. */
export declare const skillsManifest: (names?: readonly string[]) => SkillsManifest;
export declare function parseSkillsManifest(text: string | null): SkillsManifest | null;
export declare const semverLess: (a: string, b: string) => boolean;
/**
 * current: this version's text. stale: an earlier release's, unedited. newer: a later release's, by
 * its manifest. customized: anything else, the owner's own. linked: a symlink, never written through.
 */
export type SkillState = "missing" | "current" | "stale" | "newer" | "customized" | "linked";
export declare function skillState(skill: Skill, text: string | null, manifest: SkillsManifest | null): {
    state: SkillState;
    version: string | null;
    digest: string | null;
};
