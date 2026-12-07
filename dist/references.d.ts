import { type ArtifactManifest } from "./manifest.ts";
/**
 * The identity of one publication: the same files to the same place replay, never duplicate.
 * `migrated` lists the ids the publication republishes in new storage (a manifest whose
 * `supersedes` is its own id); it is part of the key only when
 * non-empty, so every publication without a migration keeps the key it always had, and a
 * migration is a new publication instead of a replay of the original.
 */
export declare function operationId(repository: string, target: string, manifestIds: readonly string[], migrated?: readonly string[]): string;
export interface ComposeInput {
    manifests: readonly ArtifactManifest[];
    operation: string;
    /** Free text a person reads above the table. It cannot contain a Comforge marker. */
    note?: string;
    /**
     * Local paths of files `gh --attach` uploads, keyed by artifact id: rendered as image links that
     * the GitHub CLI rewrites to the uploaded asset URL, with the artifact id as alt text.
     */
    attachPaths?: Readonly<Record<string, string>>;
    /**
     * Durable browser URLs from each provider's `link()`, keyed by artifact id. The filename links to
     * it, and a raster image stored as a release asset is also previewed from it (the reader's own
     * GitHub session loads it, so it shows only to people who can read that release).
     */
    links?: Readonly<Record<string, string>>;
}
export declare function composeComment(input: ComposeInput): string;
export interface ParsedComment {
    operation: string | null;
    /** Manifests whose marker parsed and validated; attachment URLs resolved from the body. */
    manifests: ArtifactManifest[];
    /** Markers that did not parse: reported, never guessed. */
    invalidMarkers: number;
}
export declare function parseComment(body: string): ParsedComment;
/** A file a person attached through GitHub's own UI (or any client), without a Comforge manifest. */
export interface UnmanagedAttachment {
    url: string;
    kind: "asset" | "file";
    /** The name GitHub put in a `files/` link, or the link text; untrusted. */
    name: string | null;
}
/**
 * Human-uploaded attachments in a body, outside Comforge comments: discovered so an agent sees a
 * mockup a person dropped into an issue, with no manifest (size and digest are learned on pull).
 */
export declare function discoverUnmanaged(body: string): UnmanagedAttachment[];
