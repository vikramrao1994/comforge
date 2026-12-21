#!/usr/bin/env node
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { createMcpProxy } from "./mcpProxy.ts";

/**
 * The MCP proxy's executable (issue #175, owner revision 2, R8), started by the agent's client in
 * place of a policy's MCP server:
 *   mcpProxyBin --allow tool[,tool] [--pin tool=sha256]... -- <server command> [args...]
 * It starts the server with the same environment and filters every message (see `mcpProxy.ts`).
 * A malformed line is dropped, never forwarded.
 */

function parse(argv: readonly string[]) {
  const allow: string[] = [];
  const env: string[] = [];
  const pins: Record<string, string> = {};
  let record: string | null = null;
  let server = "server";
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--") break;
    if (a === "--allow")
      allow.push(
        ...String(argv[++i] ?? "")
          .split(",")
          .filter(Boolean),
      );
    else if (a === "--env") {
      const name = String(argv[++i] ?? "");
      if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name)) throw new Error("--env NAME");
      env.push(name);
    } else if (a === "--pin") {
      const [tool, digest] = String(argv[++i] ?? "").split("=");
      if (!tool || !digest || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("--pin tool=sha256");
      pins[tool] = digest;
    } else if (a === "--record") {
      // 0.8.0 (issue #206 R4): where observed tool calls are appended (the attempt's scratch).
      record = String(argv[++i] ?? "");
      if (!path.isAbsolute(record)) throw new Error("--record ABSOLUTE-FILE");
    } else if (a === "--server") {
      server = String(argv[++i] ?? "");
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(server)) throw new Error("--server ALIAS");
    } else throw new Error(`unknown option ${a}`);
  }
  const command = argv[i + 1];
  if (!command || allow.length === 0)
    throw new Error("usage: --allow TOOLS [--pin T=SHA]... -- COMMAND [ARGS]");
  return { allow, pins, env, record, server, command, args: argv.slice(i + 2) };
}

const opts = parse(process.argv.slice(2));
// The server runs outside any checkout (a fresh private directory), with a small base
// environment and only the variables the policy names: not the agent's whole environment.
const BASE = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ"];
const serverEnv = Object.fromEntries(
  [...BASE, ...opts.env].flatMap((n) =>
    typeof process.env[n] === "string" ? [[n, process.env[n] as string]] : [],
  ),
);
const cwd = mkdtempSync(path.join(tmpdir(), "comforge-mcp-"));
const child = spawn(opts.command, opts.args, {
  cwd,
  stdio: ["pipe", "pipe", "inherit"],
  env: serverEnv,
});
child.stdin?.on("error", () => {});
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const)
  process.on(sig, () => {
    child.kill(sig);
    process.exit(1);
  });
const write = (stream: NodeJS.WritableStream) => (m: unknown) =>
  stream.write(`${JSON.stringify(m)}\n`);
// Observed calls: one line each (the server alias, the tool, how it ended, how long), bounded;
// never an argument or a result. Written by this process, which runs as the agent's user: what an
// agent with an unrestricted shell could alter, and labelled so (issue #206 R4).
let recorded = 0;
const observe = opts.record
  ? (c: { tool: string; outcome: string; ms?: number }) => {
      if (recorded >= 2000) return;
      recorded += 1;
      try {
        appendFileSync(
          opts.record as string,
          `${JSON.stringify({ schema: "comforge-mcp-call/v1", server: opts.server, tool: c.tool, outcome: c.outcome, ...(c.ms === undefined ? {} : { ms: c.ms }), at: new Date().toISOString() })}\n`,
          { mode: 0o600 },
        );
      } catch {}
    }
  : undefined;
const proxy = createMcpProxy(
  { allow: opts.allow, pins: opts.pins },
  {
    toClient: write(process.stdout),
    toServer: write(child.stdin as NodeJS.WritableStream),
    ...(observe ? { observe } : {}),
  },
);
const lines = (stream: NodeJS.ReadableStream, on: (m: unknown) => void) =>
  createInterface({ input: stream }).on("line", (line) => {
    // A line past 4 MiB is dropped unread.
    if (line.length > 4 * 1024 * 1024) return;
    try {
      on(JSON.parse(line));
    } catch {
      // Not JSON-RPC: dropped.
    }
  });
lines(process.stdin, (m) => proxy.fromClient(m));
lines(child.stdout as NodeJS.ReadableStream, (m) => proxy.fromServer(m));
process.stdin.on("end", () => child.stdin?.end());
child.on("exit", (code) => process.exit(code ?? 1));
