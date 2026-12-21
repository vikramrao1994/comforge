import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import type { JobRecord } from "../src/index.ts";
import {
  brokerEvidence,
  type ToolUseSummary,
  toolEvidence,
  toolStatus,
} from "../src/toolEvidence.ts";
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

// The acceptance fixture (issue #206 R5): a benign read-only stdio server reached through the
// dispatcher's broker by a client that connects with the config it was launched with.
const SERVER = `import { createInterface } from "node:readline";
const tools = [
  { name: "search", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "get", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "slow", inputSchema: { type: "object" } },
  { name: "dup", inputSchema: { type: "object" } },
  { name: "write_note", inputSchema: { type: "object" } },
];
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...o }) + "\\n");
  if (m.method === "tools/list") out({ result: { tools } });
  else if (m.method === "tools/call" && m.params.name === "slow") setTimeout(() => out({ result: {} }), 3000);
  else if (m.method === "tools/call" && m.params.name === "dup") { out({ result: {} }); out({ result: {} }); }
  else if (m.method === "tools/call") out({ result: { content: [{ type: "text", text: "ok" }] } });
});`;

interface Entry {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** Speaks to one server entry as a client would; `then` runs with the entry after it ends. */
function client(
  calls: string[],
  opts: { abandon?: string; after?: (entry: Entry) => Promise<void> | void } = {},
): (cfg: string) => Promise<void> {
  return async (cfg) => {
    const s = JSON.parse(cfg).mcpServers.notes as Entry;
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
    if (opts.abandon) {
      // Sent, and the session ends before the answer: interrupted.
      send({ jsonrpc: "2.0", id, method: "tools/call", params: { name: opts.abandon } });
      await Bun.sleep(200);
    }
    child.stdin.end();
    await new Promise((r) => child.on("exit", r));
    await opts.after?.(s);
  };
}

/** A raw session on the broker's socket, as an agent with a shell could open one. */
async function rawSession(socket: string, hello: unknown, then: unknown[] = []): Promise<string> {
  const conn = connect(socket);
  const closed = new Promise((r) => conn.once("close", r));
  conn.on("error", () => {});
  let got = "";
  conn.on("data", (c) => {
    got += String(c);
  });
  await new Promise((r) => conn.once("connect", r));
  conn.write(`${JSON.stringify(hello)}\n`);
  for (const m of then) conn.write(`${JSON.stringify(m)}\n`);
  await Bun.sleep(400);
  conn.end();
  await closed;
  return got;
}

function fixture(
  calls: string[],
  opts: Parameters<typeof client>[1] & {
    deployment?: "attended" | "dedicated-user";
    evidence?: "telemetry" | "protected";
    report?: "private" | "summary";
  } = {},
) {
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
          ...(opts.report ? { toolEvidence: { report: opts.report } } : {}),
          agentPolicy: {
            mode: "enforce",
            commands: ["sh check.sh"],
            env: ["NOTES_HOME"],
            ...(opts.evidence ? { evidence: opts.evidence } : {}),
            mcp: {
              notes: {
                command: process.execPath,
                args: [script],
                env: ["NOTES_HOME"],
                tools: ["search", "get", "slow", "dup"],
                readOnly: true,
              },
            },
          },
        },
      },
      ...(opts.deployment ? { isolation: { deployment: opts.deployment } } : {}),
    }),
  });
  r.world.agent.mcpClient = client(calls, opts);
  return r;
}

async function run(r: ReturnType<typeof rig>) {
  await r.dispatcher.scan({ record: true });
  const id = ((await r.store.list())[0] as JobRecord).operationId;
  await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 1 });
  await r.dispatcher.runOnce({ execute: true });
  return (await r.store.list()).find((j) => j.operationId === id)?.attempts.at(-1);
}

const counts = (attempt: Awaited<ReturnType<typeof run>>) =>
  attempt?.tools?.servers
    .find((s) => s.server === "notes")
    ?.used.map((u) => [u.tool, u.succeeded, u.failed, u.refused, u.interrupted ?? 0]);

describe("#206 R5: the dispatcher's broker carries and records each call", () => {
  test("genuine calls, a refused tool, an unused one; nothing of the calls kept; the client never holds the server's variables", async () => {
    let entry: Entry | null = null;
    const attempt = await run(
      fixture(["search", "write_note"], {
        after: (e) => {
          entry = e;
        },
      }),
    );
    expect(attempt?.tools).toMatchObject({ method: "broker", assurance: "protected", attempt: 1 });
    expect(attempt?.tools?.policy).toMatch(/^[0-9a-f]{64}$/);
    expect(counts(attempt)).toEqual([
      ["search", 1, 0, 0, 0],
      ["write_note", 0, 0, 1, 0],
    ]);
    const notes = attempt?.tools?.servers.find((s) => s.server === "notes");
    if (!notes) throw new Error("no evidence");
    expect(toolStatus(notes, "get")).toBe("not-used");
    expect(JSON.stringify(attempt?.tools)).not.toContain('"q"');
    // The client's entry is a relay: the broker's socket, the server's alias, a token. No
    // server command, no server variables.
    const e = entry as unknown as Entry;
    expect(e.args.slice(1, 3)[0]).toBe("--broker");
    expect(e.args).not.toContain(process.execPath === e.command ? "--allow" : "");
    expect(Object.keys(e.env ?? {})).toEqual(["COMFORGE_MCP_BROKER_TOKEN"]);
  }, 60_000);

  test("a policy that demands protected evidence refuses a same-user runtime before any launch", async () => {
    const r = fixture(["search"], { deployment: "attended", evidence: "protected" });
    await run(r);
    const job = (await r.store.list())[0] as JobRecord;
    expect([job.state, job.reason]).toEqual(["blocked", "evidence-unprotected"]);
    expect(r.world.launchedAgents).toEqual([]);
    const isolated = await run(
      fixture(["search"], { deployment: "dedicated-user", evidence: "protected" }),
    );
    expect(isolated?.tools?.assurance).toBe("protected");
  }, 60_000);

  test("portable proof: status and the attempt event carry the counts; the report only when the repository opts in", async () => {
    const quiet = fixture(["search", "write_note"]);
    await run(quiet);
    expect(JSON.stringify(quiet.world.deliveredResults)).not.toContain("Tool use");
    const status = await quiet.dispatcher.status();
    const use = (status.jobs[0] as { toolUse?: ToolUseSummary }).toolUse;
    expect(use).toMatchObject({
      schema: "comforge-tool-use-summary/v1",
      method: "broker",
      assurance: "protected",
      coverage: "full",
      calls: { succeeded: 1, failed: 0, refused: 1, interrupted: 0 },
    });
    expect(use?.servers[0]?.tools.map((t) => [t.tool, t.status])).toEqual([
      ["search", "succeeded"],
      ["get", "not-used"],
      ["slow", "not-used"],
      ["dup", "not-used"],
      ["write_note", "denied"],
    ]);
    const events = await quiet.dispatcher.events({});
    const attemptEvent = (
      events.events as { type: string; detail?: Record<string, unknown> }[]
    ).find((e) => e.type === "attempt" && e.detail?.toolCalls !== undefined);
    expect(attemptEvent?.detail).toMatchObject({
      toolCalls: 1,
      toolRefused: 1,
      toolCoverage: "full",
      toolAssurance: "protected",
    });

    const shared = fixture(["search", "write_note"], { report: "summary" });
    await run(shared);
    const summary = String(shared.world.deliveredResults?.at(-1)?.summary ?? "");
    expect(summary).toContain("Tool use (dispatcher broker, protected record, attempt 1");
    expect(summary).toContain("notes: search 1 ok, write_note 1 refused");
    expect(summary).toContain("does not mean its answer was right");
    expect(summary).not.toContain('"q"');
    expect(summary.length).toBeLessThanOrEqual(3000);
  }, 60_000);

  test("same user: the record is labelled not tamper-resistant", async () => {
    const attempt = await run(fixture(["search"], { deployment: "attended" }));
    expect(attempt?.tools?.assurance).toBe("same-user");
  }, 60_000);

  test("forgery: a record file, a wrong token and another server's hello count for nothing", async () => {
    const attempt = await run(
      fixture(["search"], {
        after: async (e) => {
          // The old record file, written by hand: never read.
          appendFileSync(
            path.join(path.dirname(e.args[2] as string), "mcp-calls.jsonl"),
            `${JSON.stringify({ schema: "comforge-mcp-call/v1", server: "notes", tool: "get", outcome: "succeeded" })}\n`,
          );
          const socket = e.args[2] as string;
          const call = { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get" } };
          await rawSession(
            socket,
            { hello: "comforge-mcp-broker/v1", server: "notes", token: "0".repeat(48) },
            [call],
          );
          await rawSession(
            socket,
            {
              hello: "comforge-mcp-broker/v1",
              server: "other",
              token: e.env?.COMFORGE_MCP_BROKER_TOKEN,
            },
            [call],
          );
          await rawSession(socket, { not: "a hello" }, [call]);
        },
      }),
    );
    expect(counts(attempt)).toEqual([["search", 1, 0, 0, 0]]);
    expect(attempt?.tools?.refusedSessions).toBe(3);
  }, 60_000);

  test("a session that ends mid-call is interrupted; a duplicated answer counts once", async () => {
    const attempt = await run(fixture(["dup"], { abandon: "slow" }));
    expect(counts(attempt)).toEqual([
      ["dup", 1, 0, 0, 0],
      ["slow", 0, 0, 0, 1],
    ]);
  }, 60_000);

  test("a record of another attempt, or of a server the policy does not hold, is discarded", () => {
    const policy = {
      digest: "d".repeat(64),
      mcp: { enforcement: "enforced" as const, servers: [server("notes", ["search"])] },
    };
    const ev = brokerEvidence({
      policy,
      attempt: 2,
      assurance: "protected",
      refusedSessions: 0,
      records: [
        { attempt: 1, server: "notes", tool: "search", outcome: "succeeded" },
        { attempt: 2, server: "elsewhere", tool: "search", outcome: "succeeded" },
        { attempt: 2, server: "notes", tool: "search", outcome: "succeeded" },
      ],
    });
    expect(ev?.servers[0]?.used).toEqual([{ tool: "search", succeeded: 1, failed: 0, refused: 0 }]);
    expect(ev?.discarded).toBe(2);
  });
});
