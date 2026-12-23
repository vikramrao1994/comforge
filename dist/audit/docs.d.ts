/** Markdown facts an audit needs, from text alone: links, heading anchors, documented commands. */
export interface MarkdownLink {
    target: string;
    line: number;
}
export interface DocumentedScript {
    name: string;
    line: number;
}
export interface MarkdownFacts {
    links: MarkdownLink[];
    anchors: Set<string>;
    scripts: DocumentedScript[];
}
/** GitHub's heading anchor: lower case, punctuation dropped, spaces as dashes. */
export declare function slug(heading: string): string;
export declare function markdownFacts(text: string): MarkdownFacts;
export type LinkTarget = {
    kind: "external";
} | {
    kind: "outside";
    path: string;
} | {
    kind: "internal";
    path: string;
    anchor: string | null;
};
/** Where a link in `from` points in the repository. A site-absolute path is not a repository path. */
export declare function linkTarget(from: string, target: string): LinkTarget;
