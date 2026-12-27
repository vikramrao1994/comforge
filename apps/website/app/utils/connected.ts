/**
 * The connected-agents chapter's words (#165, #203), apart from the page's: the three paths, the
 * clients with their verification and what agents share through the repository. A module of its own so that only
 * the components that draw them load it: the page's own chunk is preloaded on every visit, so it
 * should carry only what the page itself renders.
 */
import { CAPABILITY_ICONS } from "./capabilities";
import { CLIENTS } from "./homepage";

/**
 * Where an agent's access holds (#165): the local CLI on its own checkout, a remote MCP host's
 * read-only principal, or a principal the host authorized to write. Different paths, different
 * permissions; none of them is the others'. Words of docs/reference/mcp.md (profiles, executing
 * tools) and docs/concepts/tool-call-enforcement.md.
 */
export const LANES = [
  { id: "local", label: "Local CLI and hook" },
  { id: "read", label: "MCP host, read-only" },
  { id: "write", label: "MCP host, writes if granted" },
] as const;
export type LaneId = (typeof LANES)[number]["id"];

const verifiedOf = (name: (typeof CLIENTS)[number]["name"]) => CLIENTS.find((c) => c.name === name)?.verified ?? "untested";

/**
 * The clients the chapter can select, each with the paths it uses and how far that was verified
 * (the verification is CLIENTS', so it has one owner; an untested client is listed as untested).
 * A path a client can use is not a permission it has: the host's principal decides that.
 */
export const CONNECTED_CLIENTS = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    to: "/docs/recipes/17-remote-http-mcp",
    lanes: ["read", "write"] as LaneId[],
    verified: `${verifiedOf("ChatGPT")}: files read as embedded resources; images dropped, links not fetched`,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    to: "/integrations/claude-code",
    lanes: ["local", "read"] as LaneId[],
    verified: verifiedOf("Claude Code"),
  },
  {
    id: "codex",
    name: "Codex",
    to: "/integrations/codex",
    lanes: ["local", "read"] as LaneId[],
    verified: `${verifiedOf("Codex")}, macOS, an alpha build`,
  },
  {
    id: "opencode",
    name: "OpenCode",
    to: "/integrations/opencode",
    lanes: ["local", "read"] as LaneId[],
    verified: verifiedOf("OpenCode"),
  },
  {
    id: "cursor",
    name: "Cursor",
    to: "/integrations/cursor",
    lanes: ["read"] as LaneId[],
    verified: verifiedOf("Cursor"),
  },
  {
    id: "host",
    name: "Your own host",
    to: "/docs/api/mcp",
    lanes: ["read", "write"] as LaneId[],
    verified: verifiedOf("Any MCP client"),
  },
] as const;

/**
 * What agents share through the repository, and what each keeps (#203, revision 1): the roles with
 * the runner identities that take them, the records every session and supported client reuses
 * (each a link to the chapter that shows it recorded), and what stays per client. Planning,
 * building and reviewing are roles, not runners; the planner and reviewer are the recorded demo's
 * principals, the builders the runners Comforge Studio knows. No name here claims verification.
 */
export const SHARED = {
  roles: [
    { role: "Plan", who: "a planning client, over MCP", runners: ["planner"] },
    { role: "Build", who: "the coding agent you signed in to", runners: ["claude-code", "codex", "opencode"] },
    { role: "Review", who: "a review client, or you", runners: ["reviewer"] },
  ],
  reused: [
    { id: "decisions", label: "Decisions", detail: "searched and cited by section", to: "#knowledge", icon: CAPABILITY_ICONS.knowledge },
    { id: "policies", label: "Policies", detail: "the base branch judges every change", to: "#governance", icon: "i-lucide-scale" },
    { id: "specifications", label: "Specifications", detail: "bound to a digest or a SHA-256", to: "#artifacts", icon: "i-lucide-file-check-2" },
    { id: "evidence", label: "Evidence", detail: "bound to the exact commit", to: "#workflow", icon: CAPABILITY_ICONS.evidence },
  ],
  kept: "decisions and policies as files; specifications, reviews and results on its issues and pull requests.",
  own: {
    label: "Kept per client:",
    detail: "its credential, grants and tools. Nothing shares a secret or passes an authorization between agents.",
  },
} as const;
