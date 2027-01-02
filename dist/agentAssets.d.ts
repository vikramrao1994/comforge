/**
 * Portable agent integration assets, compiled into the package so an install needs nothing
 * else. Each skill is small and task-shaped: a client lists only its name and description at
 * session start and loads the body when the task matches. Every skill says when NOT to use
 * Comforge, and none of them grants, authorizes or requires anything.
 */
export declare const AGENT_CLIENTS: readonly ["claude-code", "codex", "opencode"];
export type AgentClient = (typeof AGENT_CLIENTS)[number];
export { SKILLS, type Skill, skillFile } from "./skills.ts";
export interface PinnedExecutable {
    command: string;
    version: string;
    /** How the version was established: the consumer record, or the install matching the pin. */
    verifiedBy: "consumer-verify" | "installed-version";
}
/**
 * The MCP server a generated configuration may start: the project's own installed
 * `@comforge/mcp`, declared at an exact version, installed at that version, and passing
 * `comforge consumer verify` when the project keeps a consumer record. Anything else is refused
 * with what to run, before any file is written.
 */
export declare function pinnedMcpExecutable(root: string): PinnedExecutable;
export interface AgentInstallPlan {
    schema: "comforge-agent-install/v1";
    client: AgentClient;
    written: boolean;
    files: {
        path: string;
        action: "create" | "replace" | "unchanged";
        bytes: number;
    }[];
    mcp: {
        path: string;
        action: "create" | "merge" | "unchanged";
        server: Record<string, unknown>;
        executable: PinnedExecutable;
    } | null;
    /** 0.32.0: the skills manifest beside them (name, version and digest of each skill). */
    manifest: {
        path: string;
        action: "create" | "replace" | "unchanged";
    };
    startupChars: {
        skillListing: number;
        note: string;
    };
    next: string[];
}
/** Where each client discovers project skills (the one directory Comforge writes). */
export declare const SKILL_DIRS: Record<AgentClient, string>;
/**
 * Where a client's Comforge skills are in this repository: its own directory, or for OpenCode, which reads
 * Claude Code's as well, that one where only it has them.
 */
export declare function skillDirOf(root: string, client: AgentClient): string;
/** JSON with comments and trailing commas, as OpenCode reads it, reduced to JSON. */
export declare function stripJsonc(text: string): {
    json: string;
    comments: boolean;
};
/** The tool sets of a server entry (`agent install --toolset`). */
export declare const MCP_TOOLSETS: readonly ["knowledge", "investigation", "review", "execution", "maintenance"];
/** The manifest beside a client's skills, with the entries of other versions' skills kept. */
export declare function planSkillsManifest(root: string, dir: string, names?: readonly string[], decided?: readonly {
    name: string;
    digest: string;
}[]): {
    readonly path: string;
    readonly action: "create" | "replace" | "unchanged";
    readonly text: string | null;
};
/**
 * The `comforge` server entry of a client's project configuration: what it would be and the file's
 * new text (null when it is already there). Refuses, with the reason, instead of guessing; writes
 * nothing. `agent install --mcp` and `onboarding plan` both use it.
 */
export declare function planMcpEntry(root: string, o: {
    client: AgentClient;
    force: boolean;
    toolset?: string;
    offline?: boolean;
    /** Judge an entry that is there, where the server itself is not installed. Never to write one. */
    judge?: true;
}): {
    mcp: NonNullable<AgentInstallPlan["mcp"]>;
    text: string | null;
};
/**
 * Plans, and with `write` performs, a client's integration: the task-shaped skills in the
 * client's skill directory, and with `mcp` a `comforge` server entry in its project MCP
 * configuration (`.mcp.json`, `.codex/config.toml`, or OpenCode's `opencode.json`). An existing
 * file that differs is replaced only with `force`; another server entry is never touched, and
 * nothing outside the repository is written.
 */
export declare function agentInstall(root: string, o: {
    client: AgentClient;
    write: boolean;
    force: boolean;
    mcp: boolean;
    toolset?: string;
    offline?: boolean;
}): AgentInstallPlan;
