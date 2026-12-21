import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobRecord } from "../src/index.ts";
import { toolEvidence, toolStatus } from "../src/toolEvidence.ts";
import { config, DIGEST, REPO, REPO_ID, rig } from "./harness.ts";

// Issue #206 R4 §2: proof of tool use. Only the dispatcher's MCP proxy observes a tool call;
// what it saw is kept per attempt, bounded, and checked against the policy it ran under.

const server = (id: string, tools: string[], mode: "proxied" | "declared" = "proxied") => ({
  id,
  command: "/bin/cat",
  args: [],
  env: [],
  tools,
  mode,
  pins: {},
});
const line = (o: Record<string, unknown>) =>
  JSON.stringify({ schema: "comforge-mcp-call/v1", at: "2026-12-21T10:00:00Z", ...o });

describe("#206 R4: tool evidence is what the proxy observed, checked against the policy", () => {
  test("counts per tool; an authorized tool never called is not-used; a refusal is denied", () => {
    const ev = toolEvidence(
      { mcp: { enforcement: "enforced", servers: [server("notes", ["search", "get", "list"])] } },
      [
        line({ server: "notes", tool: "search", outcome: "succeeded", ms: 12 }),
        line({ server: "notes", tool: "search", outcome: "succeeded" }),
        line({ server: "notes", tool: "get", outcome: "failed" }),
        line({ server: "notes", tool: "write_note", outcome: "refused" }),
      ].join("\n"),
    );
    const notes = ev?.servers[0];
    expect(notes?.coverage).toBe("observed");
    expect(notes?.used).toEqual([
      { tool: "get", succeeded: 0, failed: 1, refused: 0 },
      { tool: "search", succeeded: 2, failed: 0, refused: 0 },
      { tool: "write_note", succeeded: 0, failed: 0, refused: 1 },
    ]);
    if (!notes) throw new Error("no server");
    expect(toolStatus(notes, "search")).toBe("succeeded");
    expect(toolStatus(notes, "get")).toBe("failed");
    expect(toolStatus(notes, "list")).toBe("not-used");
    expect(toolStatus(notes, "write_note")).toBe("denied");
    expect(ev?.discarded).toBe(0);
  });

  test("nothing observes a declared server, or any server when the client is not held to the policy", () => {
    const declared = toolEvidence(
      { mcp: { enforcement: "enforced", servers: [server("notes", ["search"], "declared")] } },
      line({ server: "notes", tool: "search", outcome: "succeeded" }),
    );
    expect(declared?.servers[0]?.coverage).toBe("unobserved");
    expect(declared?.servers[0]?.used).toEqual([]);
    // A line for an unobserved server cannot have come from the proxy: discarded.
    expect(declared?.discarded).toBe(1);
    const s = declared?.servers[0];
    if (!s) throw new Error("no server");
    expect(toolStatus(s, "search")).toBe("unobserved");
    const inherited = toolEvidence(
      { mcp: { enforcement: "inherited", servers: [server("notes", ["search"])] } },
      null,
    );
    expect(inherited?.servers[0]?.coverage).toBe("unobserved");
  });

  test("tampered lines are discarded and counted, never credited", () => {
    const ev = toolEvidence(
      { mcp: { enforcement: "enforced", servers: [server("notes", ["search"])] } },
      [
        "not json",
        line({ server: "other-repo", tool: "search", outcome: "succeeded" }),
        // The proxy never forwards a tool outside the allowlist: a carried call to one is forged.
        line({ server: "notes", tool: "write_note", outcome: "succeeded" }),
        line({ server: "notes", tool: "search", outcome: "claimed" }),
        JSON.stringify({
          schema: "other/v1",
          server: "notes",
          tool: "search",
          outcome: "succeeded",
        }),
        line({ server: "notes", tool: "search; rm -rf /", outcome: "refused" }),
      ].join("\n"),
    );
    expect(ev?.servers[0]?.used).toEqual([]);
    expect(ev?.discarded).toBe(6);
  });

  test("a record longer than the bound is read in part and says so", () => {
    const many = Array.from({ length: 2005 }, () =>
      line({ server: "notes", tool: "search", outcome: "succeeded" }),
    ).join("\n");
    const ev = toolEvidence(
      { mcp: { enforcement: "enforced", servers: [server("notes", ["search"])] } },
      many,
    );
    expect(ev?.truncated).toBe(true);
    expect(ev?.servers[0]?.used[0]?.succeeded).toBe(2000);
  });

  test("an attempt without MCP servers carries no tool evidence", () => {
    expect(toolEvidence({ mcp: { enforcement: "enforced", servers: [] } }, null)).toBeNull();
  });
});

// The acceptance fixture: a benign read-only stdio server, reached by a client that connects
// with the config the dispatcher launched it with, through the real proxy executable.
const SERVER = `import { createInterface } from "node:readline";
const tools = [
  { name: "search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "get", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "write_note", inputSchema: { type: "object" } },
];
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...o }) + "\\n");
  if (m.method === "tools/list") out({ result: { tools } });
  else if (m.method === "tools/call") out({ result: { content: [{ type: "text", text: "ok" }] } });
});`;

function client(
  calls: string[],
  tamper?: (record: string) => void,
): (cfg: string) => Promise<void> {
  return async (cfg) => {
    const s = JSON.parse(cfg).mcpServers.notes as {
      command: string;
      args: string[];
      env?: Record<string, string>;
    };
    const child = spawn(s.command, s.args, {
      stdio: ["pipe", "pipe", "ignore"],
      env: { ...s.env, PATH: process.env.PATH ?? "" },
    });
    let out = "";
    child.stdout.on("data", (c) => {
      out += String(c);
    });
    const answered = async (id: number) => {
      const until = Date.now() + 20_000;
      while (!out.split("\n").some((l) => l.includes(`"id":${id}`))) {
        if (Date.now() > until) throw new Error(`no answer to ${id}`);
        await Bun.sleep(20);
      }
    };
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    await answered(1);
    let id = 2;
    for (const name of calls) {
      send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: { q: "x" } } });
      await answered(id);
      id += 1;
    }
    child.stdin.end();
    await new Promise((r) => child.on("exit", r));
    tamper?.(s.args[s.args.indexOf("--record") + 1] as string);
  };
}

function fixture(calls: string[], tamper?: (record: string) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-tool-evidence-"));
  const script = path.join(dir, "server.ts");
  writeFileSync(script, SERVER);
  const r = rig({
    config: config({
      repositories: {
        widgets: {
          repository: REPO,
          repositoryId: REPO_ID,
          checkout: "/nonexistent/primary/widgets",
          agentPolicy: {
            mode: "enforce",
            commands: ["sh check.sh"],
            mcp: {
              notes: {
                command: process.execPath,
                args: [script],
                tools: ["search", "get"],
                readOnly: true,
              },
            },
          },
        },
      },
    }),
  });
  r.world.agent.mcpClient = client(calls, tamper);
  return r;
}

async function run(r: ReturnType<typeof rig>) {
  await r.dispatcher.scan({ record: true });
  const id = ((await r.store.list())[0] as JobRecord).operationId;
  await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 1 });
  await r.dispatcher.runOnce({ execute: true });
  return (await r.store.list()).find((j) => j.operationId === id)?.attempts.at(-1);
}

describe("#206 R4 acceptance: a real proxied call, a denied tool, an unused tool, tampering", () => {
  test("the attempt records what the proxy carried and refused; arguments are never kept", async () => {
    const attempt = await run(fixture(["search", "write_note"]));
    const notes = attempt?.tools?.servers.find((s) => s.server === "notes");
    expect(notes?.coverage).toBe("observed");
    expect(notes?.authorized).toEqual(["search", "get"]);
    expect(notes?.used.map((u) => [u.tool, u.succeeded, u.refused])).toEqual([
      ["search", 1, 0],
      ["write_note", 0, 1],
    ]);
    if (!notes) throw new Error("no evidence");
    expect(toolStatus(notes, "get")).toBe("not-used");
    expect(JSON.stringify(attempt?.tools)).not.toContain('"q"');
  }, 60_000);

  test("lines the agent forges into the record are discarded, not credited", async () => {
    const attempt = await run(
      fixture(["search"], (record) => {
        appendFileSync(
          record,
          `${line({ server: "notes", tool: "write_note", outcome: "succeeded" })}\n{oops\n`,
        );
      }),
    );
    const notes = attempt?.tools?.servers.find((s) => s.server === "notes");
    expect(notes?.used.map((u) => u.tool)).toEqual(["search"]);
    expect(attempt?.tools?.discarded).toBe(2);
  }, 60_000);
});
