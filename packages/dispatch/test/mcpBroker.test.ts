import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { BROKER_HELLO, startMcpBroker } from "../src/mcpBroker.ts";
import { toolSchemaDigest } from "../src/mcpProxy.ts";

// Issue #206 R5: the dispatcher's MCP broker. It starts each server itself, filters every
// message with the policy's allowlist and pins, and records only the calls it carried.

const SEARCH = {
  name: "search",
  inputSchema: { type: "object", properties: { q: { type: "string" } } },
};
const GET = { name: "get", inputSchema: { type: "object" } };

function serverScript(log: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-broker-"));
  const file = path.join(dir, "server.ts");
  writeFileSync(
    file,
    `import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ env: Object.keys(process.env).sort(), cwd: process.cwd() }) + "\\n");
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  appendFileSync(${JSON.stringify(log)}, l + "\\n");
  const out = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...o }) + "\\n");
  if (m.method === "tools/list") out({ result: { tools: [${JSON.stringify(SEARCH)}, ${JSON.stringify(GET)}] } });
  if (m.method === "tools/call") out({ result: { content: [] } });
});`,
  );
  return file;
}

async function session(socket: string, hello: unknown, messages: unknown[]) {
  const conn = connect(socket);
  const closed = new Promise((r) => conn.once("close", r));
  conn.on("error", () => {});
  let got = "";
  conn.on("data", (c) => {
    got += String(c);
  });
  await new Promise((r) => conn.once("connect", r));
  conn.write(`${JSON.stringify(hello)}\n`);
  // Each message waits for its answer (or a short grace for one that gets none): a call sent
  // before the listing came back would be refused, rightly, and that is not what is tested.
  for (const m of messages) {
    conn.write(`${JSON.stringify(m)}\n`);
    const id = (m as { id?: unknown }).id;
    const until = Date.now() + (id === undefined ? 300 : 10_000);
    while (Date.now() < until && !(id !== undefined && got.includes(`"id":${JSON.stringify(id)}`)))
      await Bun.sleep(20);
  }
  await Bun.sleep(200);
  conn.end();
  await closed;
  return got
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

describe("#206 R5: the broker", () => {
  test("filters with the allowlist and pins, records with correlations, and starts the server privately", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-broker-log-"));
    const log = path.join(dir, "seen.jsonl");
    const broker = await startMcpBroker({
      attempt: 3,
      env: { PATH: process.env.PATH, HOME: "/var/empty/acct", SECRET_TOKEN: "never" },
      servers: [
        {
          id: "notes",
          tools: ["search", "get"],
          // `get`'s schema is pinned to something else: the broker refuses it.
          pins: { search: toolSchemaDigest(SEARCH.inputSchema), get: "f".repeat(64) },
          command: process.execPath,
          args: [serverScript(log)],
          env: { NOTES_HOME: "/srv/notes" },
        },
      ],
    });
    const answers = await session(
      broker.socket,
      { hello: BROKER_HELLO, server: "notes", token: broker.tokens.notes },
      [
        { jsonrpc: "2.0", id: 1, method: "tools/list" },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "search", arguments: { q: "x" } },
        },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get" } },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "search" } },
      ],
    );
    expect(
      answers.find((a) => a.id === 1)?.result.tools.map((t: { name: string }) => t.name),
    ).toEqual(["search"]);
    const records = broker.records();
    expect(records.map((r) => [r.seq, r.attempt, r.server, r.tool, r.outcome])).toEqual([
      [1, 3, "notes", "search", "succeeded"],
      [2, 3, "notes", "get", "refused"],
      [3, 3, "notes", "search", "succeeded"],
    ]);
    // One correlation per call, never the JSON-RPC id itself.
    expect(new Set(records.map((r) => r.correlation)).size).toBe(3);
    expect(records.every((r) => /^[0-9a-f]{32}$/.test(r.correlation))).toBe(true);
    // The server saw only what was admitted, ran outside the caller's directory, and got the
    // base environment and its own variables: never another of the dispatcher's.
    const seen = readFileSync(log, "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(seen[0].env).toEqual(["HOME", "NOTES_HOME", "PATH"]);
    expect(seen[0].cwd).not.toBe(process.cwd());
    expect(seen.slice(1).map((m) => m.params?.name ?? m.method)).toEqual([
      "tools/list",
      "search",
      "search",
    ]);
    await broker.close();
  }, 30_000);

  test("a token for another server, or none, starts nothing", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-broker-log-"));
    const log = path.join(dir, "seen.jsonl");
    const broker = await startMcpBroker({
      attempt: 1,
      env: { PATH: process.env.PATH },
      servers: [
        {
          id: "notes",
          tools: ["search"],
          pins: {},
          command: process.execPath,
          args: [serverScript(log)],
          env: {},
        },
        {
          id: "docs",
          tools: ["search"],
          pins: {},
          command: process.execPath,
          args: [serverScript(log)],
          env: {},
        },
      ],
    });
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    expect(
      await session(
        broker.socket,
        { hello: BROKER_HELLO, server: "notes", token: broker.tokens.docs },
        [list],
      ),
    ).toEqual([]);
    expect(await session(broker.socket, { hello: BROKER_HELLO, server: "notes" }, [list])).toEqual(
      [],
    );
    expect(broker.refusedSessions()).toBe(2);
    expect(() => readFileSync(log)).toThrow();
    await broker.close();
  }, 30_000);
});
