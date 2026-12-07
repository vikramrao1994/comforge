// A MINIMAL MCP client for the example only: it speaks Streamable HTTP (JSON-RPC over POST)
// to the handler in-process, so no port is opened. A real agent connects with its own MCP
// client (Claude Code, Codex, the MCP SDK) to the URL where your server mounts the handler.
type Handle = (request: Request) => Promise<Response>;
type Rpc = { status: number; result?: Record<string, unknown>; error?: { message: string } };
export type ToolResult = { ok: boolean; code?: string; data?: Record<string, unknown> };

export async function connect(handle: Handle, token: string) {
  let session: string | null = null;
  let id = 0;
  const post = (body: object): Promise<Response> => {
    const headers = new Headers({
      host: "mcp.acme.example",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    });
    if (session) headers.set("mcp-session-id", session);
    const init = { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", ...body }) };
    return handle(new Request("https://mcp.acme.example/mcp", init));
  };
  const request = async (method: string, params: object = {}): Promise<Rpc> => {
    const response = await post({ id: ++id, method, params });
    if (!response.ok) return { status: response.status };
    session ??= response.headers.get("mcp-session-id");
    const text = await response.text();
    // The answer is JSON, or one Server-Sent Event whose data line is the JSON.
    const json = text.startsWith("{") ? text : (text.match(/^data: (.*)$/m)?.[1] ?? "{}");
    return { status: response.status, ...(JSON.parse(json) as Omit<Rpc, "status">) };
  };
  const initialized = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "example-agent", version: "1.0.0" },
  });
  if (initialized.status === 200) await post({ method: "notifications/initialized" });

  return {
    status: initialized.status,
    async listTools(): Promise<string[]> {
      const r = await request("tools/list");
      return ((r.result?.tools ?? []) as { name: string }[]).map((t) => t.name);
    },
    /** A tool's result envelope (`comforge-mcp/v1`): structured content, or the error's code. */
    async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
      const r = await request("tools/call", { name, arguments: args });
      const result = r.result as
        | { isError?: boolean; structuredContent?: ToolResult; content?: { text: string }[] }
        | undefined;
      if (!result) return { ok: false, code: r.error?.message ?? `http-${r.status}` };
      if (result.isError) return JSON.parse(result.content?.[0]?.text ?? "{}") as ToolResult;
      return result.structuredContent ?? { ok: false };
    },
  };
}
