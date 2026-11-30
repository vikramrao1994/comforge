/**
 * Portable agent integration assets, compiled into the package so an install needs nothing
 * else. Each skill is small and task-shaped: a client lists only its name and description at
 * session start and loads the body when the task matches. Every skill says when NOT to use
 * Comforge, and none of them grants, authorizes or requires anything.
 */
export declare const AGENT_CLIENTS: readonly ["claude-code"];
export type AgentClient = (typeof AGENT_CLIENTS)[number];
export interface Skill {
    name: string;
    description: string;
    body: string;
}
export declare const SKILLS: readonly Skill[];
export declare const skillFile: (s: Skill) => string;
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
    startupChars: {
        skillListing: number;
        note: string;
    };
    next: string[];
}
/**
 * Plans, and with `write` performs, the Claude Code integration: the skills under
 * `.claude/skills/`, and with `mcp` a `comforge` entry in the project `.mcp.json`. An existing
 * file that differs is replaced only with `force`; another server entry is never touched.
 */
export declare function agentInstall(root: string, o: {
    client: AgentClient;
    write: boolean;
    force: boolean;
    mcp: boolean;
    toolset?: string;
    offline?: boolean;
}): AgentInstallPlan;
