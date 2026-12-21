import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { createMcpProxy, type ToolCallObservation } from "./mcpProxy.ts";
import { openRemoteSession, RemoteMcpError, type RemoteServer } from "./mcpRemote.ts";

/**
 * 0.8.0 (issue #206 R5): the dispatcher's own MCP broker, one per attempt.
 *
 * The agent's client is given a relay (the proxy's executable with `--broker`), never the server:
 * the relay passes bytes to this broker over a socket, and the broker, in the dispatcher's own
 * process, starts the real server, filters every message (`createMcpProxy`) and records each
 * tool call it carried or refused. A record exists only because a call went through the broker:
 * nothing the agent writes becomes one. Records stay in the dispatcher's memory until the
 * attempt ends, bound to the attempt, the policy digest and a correlation per call.
 *
 * What that proves depends on the deployment. With the agent under another OS identity (a
 * `dedicated-user` or `container` deployment) it cannot reach the dispatcher's process: the
 * record is `protected`. Under the same user an agent with an unrestricted shell could still
 * tamper with the dispatcher's process: `same-user`, reported as not tamper-resistant. Either
 * way a call the agent makes outside the broker (starting a server itself) is not recorded:
 * coverage is of mediated calls only.
 */
export const BROKER_HELLO = "comforge-mcp-broker/v1";

export interface BrokerStdioServer {
  id: string;
  tools: readonly string[];
  pins: Readonly<Record<string, string>>;
  command: string;
  args: readonly string[];
  /** The server's own variables (the policy's `env`), already resolved by the dispatcher. */
  env: Readonly<Record<string, string>>;
}

/** 0.8.0 (R5): a remote server, reached by the broker over Streamable HTTP. */
export interface BrokerRemoteServer {
  id: string;
  tools: readonly string[];
  pins: Readonly<Record<string, string>>;
  remote: RemoteServer;
}

export interface BrokerRecord {
  seq: number;
  attempt: number;
  server: string;
  tool: string;
  outcome: "succeeded" | "failed" | "refused" | "interrupted";
  ms?: number;
  /** SHA-256 of the session and the JSON-RPC id: one per call, never the id itself. */
  correlation: string;
  at: string;
}

export interface McpBroker {
  socket: string;
  /** A fresh secret per server, given to that server's relay only. */
  tokens: Readonly<Record<string, string>>;
  records(): readonly BrokerRecord[];
  /** Sessions refused (a wrong token, an unknown server, a malformed hello). */
  refusedSessions(): number;
  /** Remote failures by reason (never a URL, a header or a body). */
  failures(): readonly { server: string; reason: string }[];
  close(): Promise<void>;
}

const MAX_RECORDS = 2000;
const BASE_ENV = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ"];

export async function startMcpBroker(opts: {
  attempt: number;
  servers: readonly (BrokerStdioServer | BrokerRemoteServer)[];
  /** Injectable for tests: the HTTP client and the resolver a remote session uses. */
  fetch?: typeof fetch;
  resolve?: (host: string) => Promise<string[]>;
  /** The dispatcher's environment: only the base set reaches a server, besides its own env. */
  env: Readonly<Record<string, string | undefined>>;
  now?: () => number;
  /** Where the socket lives; a fresh private directory by default (short: socket paths are). */
  dir?: string;
}): Promise<McpBroker> {
  const clock = opts.now ?? (() => Date.now());
  const dir = opts.dir ?? mkdtempSync(path.join(tmpdir(), "cfb-"));
  const socket = path.join(dir, "mcp.sock");
  const tokens = Object.fromEntries(
    opts.servers.map((s) => [s.id, randomBytes(24).toString("hex")]),
  );
  const records: BrokerRecord[] = [];
  let seq = 0;
  let refused = 0;
  const failures: { server: string; reason: string }[] = [];
  const sockets = new Set<Socket>();
  const children = new Set<ReturnType<typeof spawn>>();

  const record = (r: Omit<BrokerRecord, "seq" | "attempt" | "at">) => {
    if (records.length >= MAX_RECORDS) return;
    seq += 1;
    records.push({
      seq,
      attempt: opts.attempt,
      ...r,
      at: new Date(clock()).toISOString(),
    });
  };

  const sameToken = (a: string, b: string) => {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  };

  const session = (conn: Socket) => {
    sockets.add(conn);
    conn.on("close", () => sockets.delete(conn));
    conn.on("error", () => conn.destroy());
    const lines = createInterface({ input: conn });
    let started = false;
    // A refused session is counted once; whatever it sent after is ignored.
    let rejected = false;
    const reject = () => {
      if (!rejected) refused += 1;
      rejected = true;
      lines.close();
      conn.destroy();
    };
    let toServer: ((m: unknown) => void) | null = null;
    let proxy: ReturnType<typeof createMcpProxy> | null = null;
    const sessionId = randomBytes(12).toString("hex");
    // Calls forwarded and not yet answered: their tool and correlation.
    const inflight = new Map<string, { tool: string; correlation: string }>();
    const correlate = (id: unknown) =>
      createHash("sha256")
        .update(`${sessionId}\0${JSON.stringify(id ?? null)}`)
        .digest("hex")
        .slice(0, 32);
    const write = (m: unknown) => {
      if (!conn.destroyed) conn.write(`${JSON.stringify(m)}\n`);
    };
    lines.on("line", (line) => {
      if (rejected || line.length > 4 * 1024 * 1024) return;
      let m: unknown;
      try {
        m = JSON.parse(line);
      } catch {
        if (!started) reject();
        return;
      }
      if (!started) {
        const hello = m as { hello?: unknown; server?: unknown; token?: unknown };
        const server = opts.servers.find((s) => s.id === hello.server);
        if (
          hello.hello !== BROKER_HELLO ||
          !server ||
          typeof hello.token !== "string" ||
          !sameToken(hello.token, tokens[server.id] as string)
        ) {
          reject();
          return;
        }
        started = true;
        // Messages the client sends before the server is reachable wait here, in order.
        const queued: unknown[] = [];
        let ready = false;
        const failCall = (msg: unknown, why: string) => {
          const id = (msg as { id?: unknown }).id;
          if (id === undefined || id === null) return;
          proxy?.fromServer({ jsonrpc: "2.0", id, error: { code: -32000, message: why } });
        };
        proxy = createMcpProxy(
          { allow: [...server.tools], pins: { ...server.pins } },
          {
            toClient: write,
            toServer: (msg) => {
              const m2 = msg as { id?: unknown; method?: unknown; params?: { name?: unknown } };
              if (m2.method === "tools/call" && m2.id !== undefined)
                inflight.set(JSON.stringify(m2.id), {
                  tool: String(m2.params?.name ?? "?").slice(0, 64),
                  correlation: correlate(m2.id),
                });
              if (ready) toServer?.(msg);
              else queued.push(msg);
            },
            observe: (c: ToolCallObservation) => {
              const key = JSON.stringify(c.id ?? null);
              record({
                server: server.id,
                tool: c.tool,
                outcome: c.outcome,
                ...(c.ms === undefined ? {} : { ms: c.ms }),
                correlation: inflight.get(key)?.correlation ?? correlate(c.id),
              });
              inflight.delete(key);
            },
            now: clock,
          },
        );
        const flush = () => {
          ready = true;
          for (const q of queued.splice(0)) toServer?.(q);
        };
        let stop: () => void = () => {};
        if ("remote" in server) {
          // A remote server: the broker is the HTTP client; the relay never sees its URL's
          // credentials, a token or a session id.
          void openRemoteSession({
            server: server.remote,
            env: opts.env,
            ...(opts.fetch ? { fetch: opts.fetch } : {}),
            ...(opts.resolve ? { resolve: opts.resolve } : {}),
            onMessage: (msg) => proxy?.fromServer(msg),
          }).then(
            (remote) => {
              toServer = (msg) => {
                void remote.send(msg).catch((e: unknown) => {
                  const why = e instanceof RemoteMcpError ? e.reason : "http-error";
                  failures.push({ server: server.id, reason: why });
                  // A call that cannot be delivered fails; it is never sent again.
                  failCall(msg, `the remote server could not be reached: ${why}`);
                });
              };
              stop = () => void remote.close();
              if (conn.destroyed) stop();
              else flush();
            },
            (e: unknown) => {
              const why = e instanceof RemoteMcpError ? e.reason : "http-error";
              failures.push({ server: server.id, reason: why });
              for (const q of queued.splice(0))
                failCall(q, `the remote server could not be reached: ${why}`);
              conn.end();
            },
          );
        } else {
          const serverEnv = Object.fromEntries([
            ...BASE_ENV.flatMap((n) =>
              typeof opts.env[n] === "string" ? [[n, opts.env[n] as string]] : [],
            ),
            ...Object.entries(server.env),
          ]);
          const cwd = mkdtempSync(path.join(tmpdir(), "comforge-mcp-"));
          const child = spawn(server.command, [...server.args], {
            cwd,
            stdio: ["pipe", "pipe", "ignore"],
            env: serverEnv,
          });
          children.add(child);
          child.stdin?.on("error", () => {});
          child.on("error", () => conn.destroy());
          child.on("exit", () => {
            children.delete(child);
            conn.end();
          });
          toServer = (msg) => child.stdin?.write(`${JSON.stringify(msg)}\n`);
          createInterface({ input: child.stdout as NodeJS.ReadableStream }).on("line", (l) => {
            if (l.length > 4 * 1024 * 1024) return;
            try {
              proxy?.fromServer(JSON.parse(l));
            } catch {}
          });
          stop = () => {
            if (child.exitCode === null) child.kill("SIGTERM");
            rmSync(cwd, { recursive: true, force: true });
          };
          flush();
        }
        conn.on("close", () => {
          // A call still in flight when the session ended did not finish: interrupted.
          for (const [, call] of inflight)
            record({
              server: server.id,
              tool: call.tool,
              outcome: "interrupted",
              correlation: call.correlation,
            });
          inflight.clear();
          stop();
        });
        return;
      }
      proxy?.fromClient(m);
    });
  };

  const server: Server = createServer(session);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socket, () => resolve());
  });
  // The relay may run as another OS user (a dedicated-user deployment): it may connect; only a
  // relay holding its server's token is served.
  chmodSync(socket, 0o666);

  return {
    socket,
    tokens,
    records: () => records.slice(),
    refusedSessions: () => refused,
    failures: () => failures.slice(),
    close: async () => {
      for (const s of sockets) s.destroy();
      for (const c of children) c.kill("SIGTERM");
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (!opts.dir) rmSync(dir, { recursive: true, force: true });
    },
  };
}
