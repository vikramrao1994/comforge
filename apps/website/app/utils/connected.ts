/**
 * The connected-agents chapter's words (#165), apart from the page's: the three paths, the
 * clients with their verification and the hero's constellation. A module of its own so that only
 * the components that draw them load it: the page's own chunk is preloaded on every visit, so it
 * should carry only what the page itself renders.
 */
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
 * The hero's constellation (#165, revisions 1 and 2): your repository at the centre, the records
 * agents work with on the inner orbit, and on the outer one the tools you already have, each a
 * live path into the same repository. Every node links to the chapter that shows it; a client's
 * name here is no claim about how far it was verified, which the linked chapter states for each.
 * Angles in degrees, 0 at three o'clock, clockwise.
 */
export const CONSTELLATION = {
  records: [
    { label: "Decisions", to: "#knowledge", angle: 206 },
    { label: "Rules", to: "#governance", angle: 270 },
    { label: "Evidence", to: "#workflow", angle: 340 },
    { label: "Artifacts", to: "#artifacts", angle: 20 },
    { label: "Pull requests", to: "#workflow", angle: 154 },
  ],
  tools: [
    { label: "ChatGPT", to: "#connected-agents", angle: 218 },
    { label: "Claude Code", to: "#connected-agents", angle: 322 },
    { label: "Codex", to: "#connected-agents", angle: 38 },
    { label: "OpenCode", to: "#connected-agents", angle: 142 },
    { label: "GitHub", to: "#workflow", angle: 90 },
  ],
} as const;
