#!/usr/bin/env node
import { spawn } from "node:child_process";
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
  const pins: Record<string, string> = {};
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
    else if (a === "--pin") {
      const [tool, digest] = String(argv[++i] ?? "").split("=");
      if (!tool || !digest || !/^[0-9a-f]{64}$/.test(digest)) throw new Error("--pin tool=sha256");
      pins[tool] = digest;
    } else throw new Error(`unknown option ${a}`);
  }
  const command = argv[i + 1];
  if (!command || allow.length === 0)
    throw new Error("usage: --allow TOOLS [--pin T=SHA]... -- COMMAND [ARGS]");
  return { allow, pins, command, args: argv.slice(i + 2) };
}

const opts = parse(process.argv.slice(2));
const child = spawn(opts.command, opts.args, {
  stdio: ["pipe", "pipe", "inherit"],
  env: process.env,
});
const write = (stream: NodeJS.WritableStream) => (m: unknown) =>
  stream.write(`${JSON.stringify(m)}\n`);
const proxy = createMcpProxy(
  { allow: opts.allow, pins: opts.pins },
  { toClient: write(process.stdout), toServer: write(child.stdin as NodeJS.WritableStream) },
);
const lines = (stream: NodeJS.ReadableStream, on: (m: unknown) => void) =>
  createInterface({ input: stream }).on("line", (line) => {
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
