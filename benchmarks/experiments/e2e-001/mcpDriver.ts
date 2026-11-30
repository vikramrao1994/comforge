/**
 * Cost: none — drives the pinned MCP host over stdio with scripted calls; no model
 *
 * A minimal MCP client for deterministic diagnosis: it starts host.mjs exactly as an arm's
 * client would (the arm's own server configuration), lists the tools and calls them, so a
 * lifecycle path an agent took can be replayed call by call. A new driver is a fresh host
 * process, which is how a fresh agent session sees durable state.
 */
import { spawn } from "node:child_process";

export interface ServerConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface ToolResult {
  isError: boolean;
  text: string;
  /** The comforge refusal code, when the result is one. */
  code: string | null;
  structured: Record<string, unknown> | null;
}

export async function startDriver(config: ServerConfig, cwd: string, timeoutMs = 60_000) {
  const child = spawn(config.command, config.args, {
    cwd,
    env: config.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const pending = new Map<number, (v: unknown) => void>();
  let buf = "";
  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr = `${stderr}${d}`.slice(-4000);
  });
  child.stdout.on("data", (d) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      try {
        const m = JSON.parse(line) as { id?: number };
        if (typeof m.id === "number") pending.get(m.id)?.(m);
      } catch {}
    }
  });
  let id = 0;
  const rpc = (method: string, params: unknown) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(
        () => reject(new Error(`${method} timed out: ${stderr.slice(-500)}`)),
        timeoutMs,
      );
      pending.set(n, (v) => {
        clearTimeout(timer);
        resolve(v as Record<string, unknown>);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: n, method, params })}\n`);
    });
  const initialized = (await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "bench-driver", version: "0" },
  })) as { result?: { instructions?: string; serverInfo?: { name?: string; version?: string } } };
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const listed = (await rpc("tools/list", {})) as {
    result?: { tools?: { name: string }[] };
  };
  return {
    tools: (listed.result?.tools ?? []).map((t) => t.name).sort(),
    /** What a client is given at start: the initialization instructions and the full listing. */
    instructions: initialized.result?.instructions ?? null,
    serverInfo: initialized.result?.serverInfo ?? null,
    listing: listed.result?.tools ?? [],
    async call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
      const r = (await rpc("tools/call", { name, arguments: args })) as {
        result?: {
          content?: { text?: string }[];
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        };
      };
      const text = r.result?.content?.map((c) => c.text ?? "").join("\n") ?? JSON.stringify(r);
      let code: string | null = null;
      try {
        const body = JSON.parse(text) as { schema?: string; code?: string };
        if (body.schema === "comforge-mcp-error/v1") code = body.code ?? null;
      } catch {}
      return {
        isError: r.result?.isError === true,
        text,
        code,
        structured: r.result?.structuredContent ?? null,
      };
    },
    stop() {
      child.kill();
    },
  };
}
