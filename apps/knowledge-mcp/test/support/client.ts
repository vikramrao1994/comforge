/**
 * A small OAuth 2.1 + MCP client for the integration tests and the evaluation runner, against a
 * Worker running locally in workerd (`wrangler dev`). It registers a client (dynamic
 * registration), authorizes with PKCE through the test-only `/__test/authorize` route (which
 * stands in for GitHub), exchanges the code at the real token endpoint, and speaks Streamable HTTP
 * JSON-RPC to /mcp.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import path from "node:path";

export const APP = path.join(import.meta.dirname, "..", "..");
export const HOST = "localhost:8790";
export const REDIRECT = "http://127.0.0.1:43123/callback";

const b64url = (b: Buffer) =>
  b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export interface Running {
  base: string;
  stop(): Promise<void>;
  log(): string;
}

/** Starts `wrangler dev` with a config and waits for /health. */
export async function startWorker(options: {
  config: string;
  port: number;
  persist: string;
}): Promise<Running> {
  let output = "";
  const child: ChildProcess = spawn(
    path.join(APP, "node_modules", ".bin", "wrangler"),
    [
      "dev",
      "-c",
      options.config,
      "--port",
      String(options.port),
      "--ip",
      "127.0.0.1",
      "--persist-to",
      options.persist,
      "--log-level",
      "log",
    ],
    { cwd: APP, env: { ...process.env, WRANGLER_SEND_METRICS: "false", NO_COLOR: "1" } },
  );
  child.stdout?.on("data", (d) => {
    output += String(d);
  });
  child.stderr?.on("data", (d) => {
    output += String(d);
  });
  const base = `http://127.0.0.1:${options.port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      const r = await fetch(`${base}/health`, { headers: { host: HOST } });
      if (r.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() > deadline) {
      child.kill("SIGTERM");
      throw new Error(`wrangler dev did not start:\n${output.slice(-2000)}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return {
    base,
    log: () => output,
    stop: () =>
      new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
        setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 5_000);
      }),
  };
}

export async function registerClient(base: string, redirectUris: string[] = [REDIRECT]) {
  const r = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { host: HOST, "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "comforge-knowledge-mcp tests",
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  return { status: r.status, body: (await r.json()) as { client_id?: string } };
}

export interface Tokens {
  access_token: string;
  refresh_token?: string;
  scope?: string;
}

/** Authorizes `githubUserId` through the test route and returns tokens (or the failure). */
export async function authorize(
  base: string,
  githubUserId: number,
  options: { scope?: string; resource?: string } = {},
): Promise<{ status: number; tokens?: Tokens; error?: string; clientId?: string }> {
  const client = await registerClient(base);
  if (!client.body.client_id) return { status: client.status, error: "registration" };
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const q = new URLSearchParams({
    response_type: "code",
    client_id: client.body.client_id,
    redirect_uri: REDIRECT,
    scope: options.scope ?? "engineering:read",
    state: "s1",
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: options.resource ?? "http://localhost:8790/mcp",
  });
  const r = await fetch(`${base}/__test/authorize?${q}`, {
    headers: { host: HOST, "x-test-github-user": String(githubUserId) },
    redirect: "manual",
  });
  if (r.status !== 302) return { status: r.status, error: await r.text() };
  const location = new URL(r.headers.get("location") ?? "");
  const code = location.searchParams.get("code");
  if (!code) return { status: r.status, error: location.searchParams.get("error") ?? "no code" };
  const t = await fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { host: HOST, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT,
      client_id: client.body.client_id,
      code_verifier: verifier,
      resource: options.resource ?? "http://localhost:8790/mcp",
    }),
  });
  const body = (await t.json()) as Tokens & { error?: string };
  return t.ok
    ? { status: t.status, tokens: body, clientId: client.body.client_id }
    : { status: t.status, error: body.error, clientId: client.body.client_id };
}

export interface RpcResponse {
  status: number;
  headers: Headers;
  json: { result?: Record<string, unknown>; error?: { code: number; message: string } } | null;
  text: string;
}

let nextId = 1;

export async function rpc(
  base: string,
  token: string | null,
  method: string,
  params?: unknown,
  extra: { headers?: Record<string, string>; body?: string; httpMethod?: string } = {},
): Promise<RpcResponse> {
  const headers: Record<string, string> = {
    host: HOST,
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-06-18",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...extra.headers,
  };
  const r = await fetch(`${base}/mcp`, {
    method: extra.httpMethod ?? "POST",
    headers,
    ...(extra.httpMethod && extra.httpMethod !== "POST"
      ? {}
      : {
          body:
            extra.body ??
            JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, ...(params ? { params } : {}) }),
        }),
  });
  const text = await r.text();
  return { status: r.status, headers: r.headers, json: parseAnswer(r.headers, text), text };
}

/**
 * The JSON-RPC answer in a body: plain JSON, or (a 2025-era answer from SDK v2, which streams
 * every answer to a client that accepts both) the last `data:` event of an SSE stream. A batch's
 * answer is an array either way.
 */
export function parseAnswer(headers: Headers, text: string): RpcResponse["json"] {
  let payload = text;
  if ((headers.get("content-type") ?? "").startsWith("text/event-stream")) {
    const events = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim());
    payload = events.at(-1) ?? "";
  }
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

export const initialize = (base: string, token: string) =>
  rpc(base, token, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "comforge-knowledge-mcp-tests", version: "1" },
  });

export async function callTool(
  base: string,
  token: string,
  name: string,
  args: Record<string, unknown>,
) {
  const r = await rpc(base, token, "tools/call", { name, arguments: args });
  const result = r.json?.result as
    | {
        isError?: boolean;
        structuredContent?: Record<string, unknown>;
        content?: { text: string }[];
      }
    | undefined;
  return { ...r, result };
}
