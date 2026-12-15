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
  { id: "local", label: "Local CLI and hook", detail: "start, verify, deliver, enforce" },
  { id: "read", label: "MCP host, read-only", detail: "knowledge and evidence" },
  { id: "write", label: "MCP host, authorized", detail: "specifications, files, reviews, if granted" },
] as const;
export type LaneId = (typeof LANES)[number]["id"];

const verifiedOf = (name: (typeof CLIENTS)[number]["name"]) => CLIENTS.find((c) => c.name === name)?.verified ?? "untested";

/**
 * The clients the chapter can select, each with the paths it uses and how far that was verified
 * (the verification is CLIENTS', so it has one owner). A path a client can use is not a
 * permission it has: the host's principal decides that.
 */
export const CONNECTED_CLIENTS = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    to: "/docs/recipes/17-remote-http-mcp",
    lanes: ["read", "write"] as LaneId[],
    through: "Remote MCP over HTTP, via a host you run and authenticate; nothing runs locally.",
    verified: `${verifiedOf("ChatGPT")}: files read as embedded resources; images dropped, links not fetched`,
  },
  {
    id: "claude-code",
    name: "Claude Code",
    to: "/integrations/claude-code",
    lanes: ["local", "read"] as LaneId[],
    through: "MCP over stdio, the CLI and the tool-call hook, in its own checkout.",
    verified: verifiedOf("Claude Code"),
  },
  {
    id: "codex",
    name: "Codex",
    to: "/integrations/codex",
    lanes: ["local", "read"] as LaneId[],
    through: "MCP over stdio, the CLI and the tool-call hook, in its own checkout.",
    verified: `${verifiedOf("Codex")}, macOS, an alpha build`,
  },
  {
    id: "opencode",
    name: "OpenCode",
    to: "/integrations/opencode",
    lanes: ["local", "read"] as LaneId[],
    through: "MCP over stdio, the CLI and its plugin, in its own checkout.",
    verified: verifiedOf("OpenCode"),
  },
  {
    id: "host",
    name: "Your own host",
    to: "/docs/api/mcp",
    lanes: ["read", "write"] as LaneId[],
    through: "Your server, with the SDK: your authentication maps each caller to a principal with its profiles and repositories.",
    verified: verifiedOf("Any MCP client"),
  },
] as const;

/**
 * The hero's constellation (#165): the repository at the centre, the records an agent works with
 * on the inner orbit, the ways in on the outer one. Each node links to the chapter that shows it;
 * angles in degrees, 0 at three o'clock, clockwise.
 */
export const CONSTELLATION = {
  records: [
    { label: "Decisions", to: "#knowledge", angle: 206 },
    { label: "Rules", to: "#governance", angle: 270 },
    { label: "Evidence", to: "#workflow", angle: 340 },
    { label: "Artifacts", to: "#artifacts", angle: 20 },
    { label: "Pull requests", to: "#workflow", angle: 154 },
  ],
  paths: [
    { label: "MCP · HTTP", to: "#connected-agents", angle: 235 },
    { label: "MCP · stdio", to: "#connected-agents", angle: 305 },
    { label: "CLI", to: "#connected-agents", angle: 90 },
  ],
} as const;
