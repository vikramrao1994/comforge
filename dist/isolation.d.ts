import type { DispatchConfig } from "./config.ts";
/**
 * What the dispatcher can say about the machine it runs unattended on.
 *
 * The limit it cannot remove: an agent with a shell runs as the dispatcher's operating-system
 * user. The agent's environment carries no credential and its client's permission system and the
 * repository's hooks are in force, but a shell command can still read any file that user can
 * read, including the Git metadata of the checkout and the stored sign-in the lifecycle delivers
 * with. Hooks and permission lists are checks, never a sandbox.
 *
 * So the unattended loop is refused unless a deployment that bounds that exposure is declared
 * and what can be checked about it holds:
 * - `dedicated-user`: an account used for nothing else. Checked: not root, and no other
 *   credential stores in its home (SSH keys, cloud, registry, container and cluster credentials).
 * - `container`: a Linux container whose filesystem holds only this work. Checked: a container
 *   marker. Not available on macOS or Windows.
 * Not checked, because it cannot be read: how narrow the delivering credential is. The guide
 * says what it must be (one repository, contents and pull requests only).
 */
export interface HostFacts {
    platform: string;
    uid: number | undefined;
    home: string;
    exists(file: string): boolean;
    /** The directory's entries; empty when it does not exist; null when it cannot be read. */
    list(dir: string): string[] | null;
}
export declare const systemHost: (env: Readonly<Record<string, string | undefined>>) => HostFacts;
export interface IsolationReport {
    deployment: DispatchConfig["isolation"]["deployment"];
    /** Whether the unattended loop may run here. */
    unattended: boolean;
    /** Short codes of what failed (empty when `unattended`). */
    problems: string[];
    /** Credential stores found in the home directory (ids only). */
    stores: string[];
    /** Allowed agents that have an unrestricted shell by configuration. */
    unrestrictedShell: string[];
    /** What was checked for this deployment, and what cannot be. */
    checked: string[];
    notChecked: string[];
}
/** One sentence per problem code, for a person. */
export declare function isolationProblem(code: string): string;
export declare function isolationReport(config: DispatchConfig, host: HostFacts): IsolationReport;
