import { describe, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createMcpProxy, PROXY_REFUSAL, toolSchemaDigest } from "../src/mcpProxy.ts";

// Issue #175, owner revision 2 (R8): the host-owned MCP proxy. Pure message tests, then one run
// through its real executable with a fake server that records what reached it.

const SEARCH = {
  name: "search",
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
};
const WRITE = { name: "write_note", inputSchema: { type: "object" } };
const DROP = {
  name: "drop_all",
  inputSchema: { type: "object" },
  annotations: { destructiveHint: true },
};

function harness(policy: { allow: string[]; pins?: Record<string, string> }) {
  const toClient: unknown[] = [];
  const toServer: unknown[] = [];
  const p = createMcpProxy(policy, {
    toClient: (m) => toClient.push(m),
    toServer: (m) => toServer.push(m),
  });
  const list = (id: number, tools: unknown[]) => {
    p.fromClient({ jsonrpc: "2.0", id, method: "tools/list" });
    p.fromServer({ jsonrpc: "2.0", id, result: { tools } });
    return (toClient.at(-1) as { result: { tools: { name: string }[] } }).result.tools.map(
      (t) => t.name,
    );
  };
  const call = (id: number, name: string) => {
    const before = toServer.length;
    p.fromClient({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } });
    return toServer.length > before
      ? "forwarded"
      : ((toClient.at(-1) as { error?: { code: number } }).error?.code ?? "?");
  };
  return { p, toClient, toServer, list, call };
}

describe("R8: the MCP proxy admits only allowlisted tools from the server's own inventory", () => {
  test("a listing shows only allowlisted tools; an unlisted tool is never called", () => {
    const h = harness({ allow: ["search"] });
    expect(h.list(1, [SEARCH, WRITE])).toEqual(["search"]);
    expect(h.call(2, "search")).toBe("forwarded");
    expect(h.call(3, "write_note")).toBe(PROXY_REFUSAL);
    expect(
      h.toServer.some((m) => (m as { params?: { name?: string } }).params?.name === "write_note"),
    ).toBe(false);
  });

  test("calling before any listing is refused (fail closed)", () => {
    const h = harness({ allow: ["search"] });
    expect(h.call(1, "search")).toBe(PROXY_REFUSAL);
  });

  test("server metadata never grants: a destructive hint refuses even an allowlisted tool", () => {
    const h = harness({ allow: ["search", "drop_all"] });
    expect(h.list(1, [SEARCH, DROP])).toEqual(["search"]);
    expect(h.call(2, "drop_all")).toBe(PROXY_REFUSAL);
    expect(h.p.inventory().refused).toEqual([{ tool: "drop_all", reason: "destructive" }]);
  });

  test("a pinned schema that changed is not admitted; a change announced mid-session re-checks", () => {
    const pin = toolSchemaDigest(SEARCH.inputSchema);
    const h = harness({ allow: ["search"], pins: { search: pin } });
    expect(h.list(1, [SEARCH])).toEqual(["search"]);
    expect(h.call(2, "search")).toBe("forwarded");
    // The server changes the tool and says so: nothing is callable until listed again.
    h.p.fromServer({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    expect(h.call(3, "search")).toBe(PROXY_REFUSAL);
    const changed = {
      ...SEARCH,
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    };
    expect(h.list(4, [changed])).toEqual([]);
    expect(h.call(5, "search")).toBe(PROXY_REFUSAL);
    expect(h.p.inventory().refused).toEqual([{ tool: "search", reason: "schema-changed" }]);
  });

  test("resources, prompts and server-to-client requests are refused; nothing reaches the agent", () => {
    const h = harness({ allow: ["search"] });
    h.p.fromClient({
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: { uri: "file:///x" },
    });
    expect((h.toClient.at(-1) as { error: { code: number } }).error.code).toBe(PROXY_REFUSAL);
    h.p.fromClient({ jsonrpc: "2.0", id: 2, method: "prompts/get", params: { name: "x" } });
    expect(h.toServer).toEqual([]);
    const clientSeen = h.toClient.length;
    h.p.fromServer({ jsonrpc: "2.0", id: 9, method: "sampling/createMessage", params: {} });
    expect(h.toClient.length).toBe(clientSeen);
    expect((h.toServer.at(-1) as { error: { code: number } }).error.code).toBe(PROXY_REFUSAL);
  });
});

describe("#206 R4: the proxy observes each tool call it carried, and only those", () => {
  test("refused, succeeded and failed calls are observed with their tool; an unanswered call is not", () => {
    const seen: unknown[] = [];
    let t = 1000;
    const toClient: unknown[] = [];
    const p = createMcpProxy(
      { allow: ["search"] },
      {
        toClient: (m) => toClient.push(m),
        toServer: () => {},
        observe: (c) => seen.push(c),
        now: () => t,
      },
    );
    p.fromClient({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    p.fromServer({ jsonrpc: "2.0", id: 1, result: { tools: [SEARCH, WRITE] } });
    p.fromClient({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "write_note" } });
    p.fromClient({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "search" } });
    t = 1040;
    p.fromServer({ jsonrpc: "2.0", id: 3, result: { content: [] } });
    p.fromClient({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search" } });
    p.fromServer({ jsonrpc: "2.0", id: 4, result: { isError: true, content: [] } });
    p.fromClient({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "search" } });
    expect(seen).toEqual([
      { tool: "write_note", outcome: "refused", id: 2 },
      { tool: "search", outcome: "succeeded", ms: 40, id: 3 },
      { tool: "search", outcome: "failed", ms: 0, id: 4 },
    ]);
  });

  test("a listing is not a tool call, and a response to no call observes nothing", () => {
    const seen: unknown[] = [];
    const p = createMcpProxy(
      { allow: ["search"] },
      { toClient: () => {}, toServer: () => {}, observe: (c) => seen.push(c) },
    );
    p.fromClient({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    p.fromServer({ jsonrpc: "2.0", id: 1, result: { tools: [SEARCH] } });
    p.fromServer({ jsonrpc: "2.0", id: 9, result: { content: [] } });
    expect(seen).toEqual([]);
  });
});

describe("R8: through the proxy's executable, with a fake server", () => {
  test("the server sees only the admitted call", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-mcp-proxy-"));
    const log = path.join(dir, "seen.jsonl");
    const server = path.join(dir, "server.ts");
    writeFileSync(
      server,
      `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
createInterface({ input: process.stdin }).on("line", (line) => {
  appendFileSync(${JSON.stringify(log)}, line + "\\n");
  const m = JSON.parse(line);
  if (m.method === "tools/list") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { tools: [${JSON.stringify(SEARCH)}, ${JSON.stringify(WRITE)}] } }) + "\\n");
  if (m.method === "tools/call") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result: { content: [] } }) + "\\n");
});`,
    );
    const bin = path.join(import.meta.dir, "..", "src", "mcpProxyBin.ts");
    const child = spawn(
      process.execPath,
      [
        bin,
        "--record",
        path.join(dir, "calls.jsonl"),
        "--server",
        "notes",
        "--allow",
        "search",
        "--",
        process.execPath,
        server,
      ],
      {
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    const out: string[] = [];
    child.stdout.on("data", (c) => out.push(String(c)));
    const send = (m: unknown) => child.stdin.write(`${JSON.stringify(m)}\n`);
    // Each step waits for the answer it depends on, not for a fixed time: under load the proxy
    // and the server start slowly, and a fixed sleep could end the input before the admitted
    // call was forwarded (the test was flaky in a loaded full run).
    const answered = async (id: number) => {
      const until = Date.now() + 20_000;
      while (
        !out
          .join("")
          .split("\n")
          .some((l) => l.includes(`"id":${id}`))
      ) {
        if (Date.now() > until) throw new Error(`no answer to request ${id}`);
        await Bun.sleep(20);
      }
    };
    send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    await answered(1);
    send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "write_note" } });
    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "search", arguments: { q: "x" } },
    });
    await answered(2);
    await answered(3);
    child.stdin.end();
    await new Promise((r) => child.on("exit", r));
    const seen = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(seen.map((m) => [m.method, m.params?.name ?? null])).toEqual([
      ["tools/list", null],
      ["tools/call", "search"],
    ]);
    const answers = out
      .join("")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(
      answers.find((a) => a.id === 1)?.result.tools.map((t: { name: string }) => t.name),
    ).toEqual(["search"]);
    expect(answers.find((a) => a.id === 2)?.error.code).toBe(PROXY_REFUSAL);
    const calls = readFileSync(path.join(dir, "calls.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(calls.map((c) => [c.schema, c.server, c.tool, c.outcome])).toEqual([
      ["comforge-mcp-call/v1", "notes", "write_note", "refused"],
      ["comforge-mcp-call/v1", "notes", "search", "succeeded"],
    ]);
    // Only metadata: no arguments, no results.
    expect(JSON.stringify(calls)).not.toContain('"q"');
    expect((statSync(path.join(dir, "calls.jsonl")).mode & 0o777).toString(8)).toBe("600");
  });
});

describe("R8 review: the proxy forwards only well-formed single messages", () => {
  test("a batch array from the server, or a message that is not JSON-RPC 2.0, reaches no one", () => {
    const h = harness({ allow: ["search"] });
    const before = h.toClient.length;
    h.p.fromServer([{ jsonrpc: "2.0", id: 9, method: "sampling/createMessage", params: {} }]);
    h.p.fromServer({ id: 3, result: {} });
    h.p.fromServer({ jsonrpc: "2.0", id: 4, result: {}, error: { code: 1 } });
    expect(h.toClient.length).toBe(before);
    h.p.fromClient([{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search" } }]);
    expect(h.toServer).toEqual([]);
  });

  test("a fresh listing replaces what was admitted; a name listed twice is refused", () => {
    const h = harness({ allow: ["search", "get"] });
    expect(h.list(1, [SEARCH, { name: "get", inputSchema: {} }])).toEqual(["search", "get"]);
    expect(h.list(2, [SEARCH])).toEqual(["search"]);
    expect(h.call(3, "get")).toBe(PROXY_REFUSAL);
    expect(h.list(4, [DROP, SEARCH, { ...SEARCH }])).toEqual([]);
    expect(h.call(5, "search")).toBe(PROXY_REFUSAL);
  });

  test("initialize goes on without the client's sampling, roots and elicitation capabilities", () => {
    const h = harness({ allow: ["search"] });
    h.p.fromClient({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        capabilities: { sampling: {}, roots: { listChanged: true }, elicitation: {}, other: {} },
      },
    });
    expect((h.toServer[0] as { params: { capabilities: unknown } }).params.capabilities).toEqual({
      other: {},
    });
  });

  test("an error answer to a listing stays an error, with no result", () => {
    const h = harness({ allow: ["search"] });
    h.p.fromClient({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    h.p.fromServer({ jsonrpc: "2.0", id: 1, error: { code: -1, message: "x" } });
    expect(h.toClient.at(-1)).toEqual({ jsonrpc: "2.0", id: 1, error: { code: -1, message: "x" } });
  });
});

describe("R8 review: the server runs outside the checkout with only the variables it was given", () => {
  test("its working directory is not the caller's, and its environment is the named variables and a base", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-mcp-proxy-"));
    const out = path.join(dir, "seen.json");
    const server = path.join(dir, "server.ts");
    writeFileSync(
      server,
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(out)}, JSON.stringify({ cwd: process.cwd(), env: Object.keys(process.env).sort() }));`,
    );
    const bin = path.join(import.meta.dir, "..", "src", "mcpProxyBin.ts");
    const child = spawn(
      process.execPath,
      [bin, "--allow", "search", "--env", "KEEP_ME", "--", process.execPath, server],
      {
        cwd: dir,
        env: { PATH: process.env.PATH ?? "", HOME: dir, KEEP_ME: "1", DROP_ME: "secret-ish" },
        stdio: ["pipe", "pipe", "inherit"],
      },
    );
    child.stdin.end();
    await new Promise((r) => child.on("exit", r));
    const seen = JSON.parse(readFileSync(out, "utf8")) as { cwd: string; env: string[] };
    expect(seen.cwd).not.toBe(dir);
    expect(seen.env).toContain("KEEP_ME");
    expect(seen.env).not.toContain("DROP_ME");
  });
});
