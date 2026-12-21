import { describe, expect, test } from "vitest";
import { aliasFor, compatibilityOf, type DiscoveredServer, type Probe, policyServerFrom, policyStateOf, readDiscovery } from "../mcpConnections.ts";
import { changesFor, mcpOf, setMcpServer } from "../permissions.ts";
import { toolUseOf } from "../toolUse.ts";
import type { DispatchConfig } from "../types.ts";

// Issue #206 R4: MCP connections and tool evidence in the window.

const found = (over: Partial<DiscoveredServer> = {}): DiscoveredServer => ({
  client: "claude-code",
  scope: "user",
  source: "~/.claude.json",
  alias: "Notes_Server",
  transport: "stdio",
  command: "notes-mcp",
  resolvedCommand: "/opt/bin/notes-mcp",
  args: ["--read-only"],
  envNames: ["NOTES_HOME"],
  host: null,
  enabled: true,
  compatibility: { ok: true },
  inPolicy: null,
  ...over,
});
const probe: Probe = {
  ok: true,
  server: { name: "notes", version: "1" },
  tools: [
    { name: "search", readOnlyHint: true, destructiveHint: null, pin: "a".repeat(64) },
    { name: "drop", readOnlyHint: null, destructiveHint: true, pin: "b".repeat(64) },
  ],
  failure: null,
  truncated: false,
};
const config = (): DispatchConfig => ({
  schema: "comforge-dispatch-config/v1",
  repositories: { widgets: { repository: "acme/widgets", repositoryId: 1, checkout: "/w" } },
});

describe("#206 R4: choosing a discovered server", () => {
  test("only chosen, non-destructive tools, each pinned; the command resolved; env names kept", () => {
    expect(policyServerFrom(found(), probe, ["search", "drop"])).toEqual({
      command: "/opt/bin/notes-mcp",
      args: ["--read-only"],
      env: ["NOTES_HOME"],
      tools: ["search"],
      readOnly: true,
      pins: { search: "a".repeat(64) },
    });
    expect(policyServerFrom(found(), probe, ["drop"])).toBeNull();
    expect(policyServerFrom(found({ args: [null] }), probe, ["search"])).toBeNull();
    expect(policyServerFrom(found({ compatibility: { ok: false, reason: "not-stdio" } }), probe, ["search"])).toBeNull();
  });

  test("R5: a remote server is drafted by its URL and a sign-in by name, never a value", () => {
    const remote = found({ transport: "http", command: null, resolvedCommand: null, args: [], envNames: [], url: "https://mcp.example/notes" });
    const bearer = { kind: "bearer" as const, secret: "NOTES_TOKEN" };
    expect(policyServerFrom(remote, probe, ["search"], bearer)).toEqual({
      url: "https://mcp.example/notes",
      auth: bearer,
      tools: ["search"],
      readOnly: true,
      pins: { search: "a".repeat(64) },
    });
    expect(policyServerFrom({ ...remote, url: "http://mcp.example/notes" }, probe, ["search"])).toBeNull();
    const before = config();
    const after = setMcpServer(
      before,
      "widgets",
      "notes",
      policyServerFrom(remote, probe, ["search"], bearer) as NonNullable<ReturnType<typeof policyServerFrom>>,
    );
    expect(mcpOf(after.repositories.widgets).notes).toMatchObject({ url: "https://mcp.example/notes", auth: bearer });
    expect(mcpOf(after.repositories.widgets).notes?.command).toBeUndefined();
  });

  test("compatibility reads as an outcome with its reason", () => {
    expect(compatibilityOf(found()).text).toBe("Can be added");
    expect(compatibilityOf(found({ inPolicy: "notes" })).text).toBe("In this policy");
    expect(compatibilityOf(found({ client: "codex", compatibility: { ok: false, reason: "client-not-enforceable" } })).why).toMatch(/gets none/);
  });

  test("a policy alias is derived, never colliding", () => {
    expect(aliasFor("Notes_Server", [])).toBe("notes-server");
    expect(aliasFor("Notes_Server", ["notes-server"])).toBe("notes-server-2");
    expect(aliasFor("123", [])).toBe("server");
  });

  test("drafting enforces the policy and names each widening; removing narrows", () => {
    const before = config();
    const server = policyServerFrom(found(), probe, ["search"]);
    if (!server) throw new Error("no server");
    const after = setMcpServer(before, "widgets", "notes", server);
    expect(after.repositories.widgets?.agentPolicy?.mode).toBe("enforce");
    expect(mcpOf(after.repositories.widgets).notes?.tools).toEqual(["search"]);
    expect(changesFor(before, after, "widgets").map((c) => [c.text, c.widens])).toContainEqual(["Gives the MCP server notes: search", true]);
    const removed = setMcpServer(after, "widgets", "notes", null);
    expect(removed.repositories.widgets?.agentPolicy?.mcp).toBeUndefined();
    expect(changesFor(after, removed, "widgets").map((c) => c.text)).toContain("Removes the MCP server notes");
  });
});

describe("#206 R4: a policy server's state", () => {
  const server = { command: "/opt/bin/notes-mcp", tools: ["search", "get"], readOnly: true as const, pins: { search: "c".repeat(64) } };
  test("stale, drifted, a changed pinned schema and a vanished tool are each said", () => {
    const states = policyStateOf("notes", server, { alias: "notes", state: "command-missing", differsFrom: ["codex:user"] }, probe);
    expect(states.map((s) => s.text)).toEqual(["Stale", "Differs from client settings", "Pinned schema changed", "Tool gone"]);
    expect(states[1]?.why).toContain("Codex (user)");
  });
  test("in order when nothing differs", () => {
    expect(
      policyStateOf("notes", { ...server, pins: {}, tools: ["search"] }, { alias: "notes", state: "present", differsFrom: [] }, probe).map((s) => s.text),
    ).toEqual(["In order"]);
  });
  test("an engine answer without discovery reads as none", () => {
    expect(readDiscovery({ action: "mcp" })).toBeNull();
  });
});

describe("#206 R4: tools used", () => {
  test("observed: used, failed, refused and not used; unobserved: unknown, never not used", () => {
    const v = toolUseOf({
      schema: "comforge-tool-evidence/v1",
      servers: [
        {
          server: "notes",
          coverage: "observed",
          authorized: ["search", "get", "list"],
          used: [
            { tool: "search", succeeded: 2, failed: 0, refused: 0 },
            { tool: "get", succeeded: 0, failed: 1, refused: 0 },
            { tool: "write_note", succeeded: 0, failed: 0, refused: 1 },
          ],
        },
        { server: "raw", coverage: "unobserved", authorized: ["fetch"], used: [] },
      ],
      discarded: 2,
      truncated: false,
    });
    expect(v?.servers[0]?.tools.map((t) => [t.tool, t.label.text, t.counts, t.authorized])).toEqual([
      ["search", "Used", "2 succeeded", true],
      ["get", "Called · failed", "1 failed", true],
      ["list", "Not used", "", true],
      ["write_note", "Refused", "1 refused", false],
    ]);
    expect(v?.servers[1]?.coverage.text).toBe("Not observed");
    expect(v?.servers[1]?.tools[0]?.label.text).toBe("Unknown");
    expect(v?.discarded).toBe(2);
    // A record without its method is from before the broker: telemetry, never evidence.
    expect(v?.assurance.text).toBe("Agent-writable telemetry");
    expect(toolUseOf({ schema: "comforge-tool-evidence/v1", servers: [], assurance: "same-user" })?.assurance.text).toMatch(/not tamper-resistant/);
    expect(toolUseOf({ schema: "comforge-tool-evidence/v1", servers: [], assurance: "protected" })?.assurance.tone).toBe("ok");
  });
  test("an attempt without the record shows nothing", () => {
    expect(toolUseOf(undefined)).toBeNull();
    expect(toolUseOf({ schema: "other", servers: [] })).toBeNull();
  });
});

describe("#206 R5: hosted servers in readiness", () => {
  test("a probe's stage is said, and an old one is stale", async () => {
    const { mcpReadinessText } = await import("../mcpConnections.ts");
    const at = "2026-12-21T10:00:00.000Z";
    const m = { server: "notes", status: "ready" as const, reasons: [], env: [], probe: { stage: "ok", reason: null, tools: 2, at } };
    expect(mcpReadinessText(m, Date.parse(at) + 60_000)).toBe("probe answered and listed its tools (2 tools)");
    expect(mcpReadinessText(m, Date.parse(at) + 11 * 60_000)).toContain("stale: probe again");
    expect(mcpReadinessText({ server: "x", status: "missing", reasons: ["auth-missing"], env: ["X_TOKEN"] }, 0)).toBe(
      "its credential is not in the dispatcher's environment · names: X_TOKEN",
    );
  });
});
