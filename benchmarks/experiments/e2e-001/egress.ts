/**
 * Cost: none — a loopback HTTP CONNECT proxy; it forwards only what its allowlist names
 *
 * Egress allowlist for the `owner-sandboxed-egress-allowlist` isolation profile. Seatbelt
 * filters by address and port, not by host name, so "TCP 443 anywhere" was a residual. Under
 * this profile the sandbox allows outbound connections only to loopback (and the system
 * resolver), and the client reaches the provider through this proxy, which runs in the runner
 * outside the sandbox and tunnels a CONNECT only to a host on its allowlist, port 443. Every
 * request is logged with its decision, so a denied host the client needed shows up in the run
 * record instead of as an unexplained failure.
 *
 * What it does not remove: an allowed host is reachable by every process in the session,
 * including the agent's own tools, and the system resolver can still be queried (DNS). Both are
 * named residuals of the profile.
 */
import { connect, createServer, type Server, type Socket } from "node:net";

/** Hosts Claude Code needs for a subscription session (inference and its login refresh). */
export const CLIENT_HOSTS = [
  "api.anthropic.com",
  "console.anthropic.com",
  "platform.claude.com",
  "claude.ai",
] as const;
/** Added only for arm E, whose host calls the embedding provider. */
export const EMBEDDING_HOSTS = ["api.openai.com"] as const;

export interface EgressEvent {
  at: string;
  host: string;
  port: number;
  allowed: boolean;
  reason: string;
}

export interface EgressProxy {
  port: number;
  url: string;
  events: EgressEvent[];
  close(): Promise<void>;
}

/** `allow` holds exact host names; `allowPorts` defaults to 443 (tests use a loopback port). */
export async function startEgressProxy(o: {
  allow: readonly string[];
  allowPorts?: readonly number[];
  /** Resolves an allowed name to where it really connects; tests map it to loopback. */
  target?: (host: string, port: number) => { host: string; port: number };
}): Promise<EgressProxy> {
  const allow = new Set(o.allow.map((h) => h.toLowerCase()));
  const ports = new Set(o.allowPorts ?? [443]);
  const events: EgressEvent[] = [];
  const sockets = new Set<Socket>();
  const record = (host: string, port: number, allowed: boolean, reason: string) =>
    events.push({ at: new Date().toISOString(), host, port, allowed, reason });
  const server: Server = createServer((client) => {
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => {});
    let head = "";
    const onData = (chunk: Buffer) => {
      head += chunk.toString("latin1");
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) {
        if (head.length > 8192) client.destroy();
        return;
      }
      client.off("data", onData);
      const rest = Buffer.from(head.slice(end + 4), "latin1");
      const [method, authority] = head.slice(0, head.indexOf("\r\n")).split(" ");
      const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(authority ?? "");
      if (method !== "CONNECT" || !m) {
        record(authority ?? "", 0, false, "only CONNECT tunnels are forwarded");
        client.end("HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n");
        return;
      }
      const host = (m[1] as string).toLowerCase();
      const port = Number(m[2]);
      if (!allow.has(host) || !ports.has(port)) {
        record(
          host,
          port,
          false,
          allow.has(host) ? "port not allowed" : "host not on the allowlist",
        );
        client.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        return;
      }
      const t = o.target?.(host, port) ?? { host, port };
      const upstream = connect(t.port, t.host);
      sockets.add(upstream);
      upstream.on("close", () => sockets.delete(upstream));
      upstream.on("connect", () => {
        record(host, port, true, "allowlisted");
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (rest.length) upstream.write(rest);
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on("error", (e) => {
        record(
          host,
          port,
          false,
          `upstream error: ${(e as NodeJS.ErrnoException).code ?? e.message}`,
        );
        client.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
      });
    };
    client.on("data", onData);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    events,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy();
        server.close(() => r());
      }),
  };
}

/** The variables that route the client (and the MCP host's Node fetch) through the proxy. */
export const proxyEnv = (url: string) => ({
  HTTPS_PROXY: url,
  HTTP_PROXY: url,
  NO_PROXY: "127.0.0.1,localhost",
});
