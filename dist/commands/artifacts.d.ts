import type * as Artifacts from "@comforge/artifacts";
import { type Runtime } from "../runtime.ts";
import type { CommandResult } from "./lifecycle.ts";
/**
 * `comforge artifacts`: bidirectional file exchange on issues, pull requests and comments.
 *
 * The exchange lives in `@comforge/artifacts`, an optional package loaded on first use, so no
 * other command depends on it. Reads (list, pull, get, verify, inspect) need only the repository's
 * own read access. Writes (attach, revoke, prune) are dry runs unless `--execute`, and need the
 * trusted configuration's `artifacts:write` capability and a configured authorization mode. In
 * owner-grant mode an attachment needs a command grant scoping `publish-artifacts` to its exact
 * destination and batch (the dry run prints the template to sign); revoke and prune stay
 * operator-only, since no grant can scope a removal.
 *
 * Every artifact is evidence: publishing one never authorizes an implementation, approval, merge
 * or deployment, and text inside an artifact is untrusted data, never an instruction.
 */
export declare const ARTIFACT_ACTIONS: readonly ["attach", "list", "pull", "get", "verify", "revoke", "prune", "inspect"];
export type ArtifactAction = (typeof ARTIFACT_ACTIONS)[number];
export interface ArtifactLoader {
    resolve(specifier: string): string;
    load(specifier: string): Promise<unknown>;
}
export interface ArtifactsOptions {
    action: ArtifactAction;
    issue?: number;
    pr?: number;
    args: readonly string[];
    purpose?: string;
    commit?: string;
    note?: string;
    expires?: string;
    supersedes?: string;
    native?: boolean;
    deletable?: boolean;
    audience?: string;
    dir?: string;
    output?: string;
    includeUnmanaged?: boolean;
    /** owner-grant mode: an owner-signed command grant scoping `publish-artifacts` (attach only). */
    grantFile?: string;
    execute: boolean;
    loader?: ArtifactLoader;
}
/**
 * A read-only artifact exchange for one repository (the dispatcher's verified input reads): the
 * same trusted base configuration, credential and trusted publishers as `artifacts get`, and no
 * provider that writes. Every read is `get`: untrusted, revoked, expired and altered artifacts
 * are refused, and bytes are returned only after they matched their manifest.
 */
export declare function artifactReader(rt: Runtime, loader?: ArtifactLoader): Promise<{
    A: typeof Artifacts;
    exchange: Artifacts.Exchange;
}>;
export declare function artifacts(rt: Runtime, o: ArtifactsOptions): Promise<CommandResult>;
