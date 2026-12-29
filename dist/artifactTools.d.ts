import type * as Artifacts from "@comforge/artifacts";
import { type ComforgeConfig } from "@comforge/cli";
import type { Principal } from "./contracts.ts";
import type { RemoteGovernanceHost, RemoteHost } from "./host.ts";
import { type ToolSuccess } from "./results.ts";
/** Loaded on first use, so a host that serves no artifact tool never needs the package. */
export declare function loadArtifacts(): Promise<typeof Artifacts>;
/** Native image content up to this size; larger images go through a download link. */
export declare const MAX_IMAGE_BYTES: number;
/** Text returned in one result; the rest is reported truncated. */
export declare const MAX_TEXT_CHARS = 40000;
/** Files accepted by one MCP attach, decoded. */
export declare const MAX_ATTACH_BYTES: number;
export interface ArtifactAccess {
    config: ComforgeConfig;
    repository: string;
    token: string;
    /** The login the write credential acts as, when the host knows it. */
    identity?: string;
    fetchImpl?: typeof fetch;
    /** Present for a checkout-backed server: runs the GitHub CLI for native attachments. */
    runGh?: Artifacts.RunCommand;
    /** Remote writes: the host's decision for this exact publication. */
    authorize?: RemoteGovernanceHost["authorize"];
    /**
     * Checkout-backed owner-grant repositories: the grant template for a planned batch, or the
     * spent authorization of an owner-signed `publish-artifacts` grant for it (@comforge/cli).
     */
    ownerGrant?: (target: Artifacts.Target, batch: string, options: {
        execute: boolean;
        grantFile?: string;
    }) => Promise<{
        template?: Record<string, unknown> | null;
        authorization?: unknown;
        reason?: string;
    }>;
    /** Host-issued expiring download links (optional). */
    download?: RemoteHost["artifactDownload"];
    remote: boolean;
}
export interface ArtifactDeps {
    access(write: boolean): Promise<ArtifactAccess>;
    principal: Principal;
    detail: boolean;
    bindingId: string;
}
type Target = {
    issue?: number;
    pr?: number;
};
export declare function listArtifacts(d: ArtifactDeps, input: Target & {
    repository: string;
}): Promise<ToolSuccess>;
export declare function artifactContent(d: ArtifactDeps, input: Target & {
    repository: string;
    id?: string;
    url?: string;
    expectHead?: string;
    maxChars?: number;
    delivery?: "image" | "resource" | "link";
}): Promise<ToolSuccess>;
export interface AttachFileInput {
    filename: string;
    text?: string;
    contentBase64?: string;
}
export declare function attachArtifacts(d: ArtifactDeps, input: Target & {
    repository: string;
    files: AttachFileInput[];
    purpose: string;
    commit?: string;
    note?: string;
    supersedes?: string;
    deletable?: boolean;
    audience?: "writers" | "readers";
    expiresAt?: string;
    grant?: unknown;
    execute: boolean;
}): Promise<ToolSuccess>;
export {};
