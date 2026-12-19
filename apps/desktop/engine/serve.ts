/**
 * The request loop: reads newline-delimited requests, answers each in order of completion.
 * Bounded both ways, and closed when stdin closes (the native shell went away).
 */
import { call, type HostOptions, versions } from "./host.ts";
import {
  type EngineResponse,
  type Hello,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  PROTOCOL,
  RequestSchema,
} from "./protocol.ts";
import { METHODS } from "./routes.ts";

export function hello(): Hello {
  const v = versions();
  return {
    type: "hello",
    protocol: PROTOCOL,
    versions: {
      desktop: v.desktop as string,
      cli: v.cli as string,
      dispatch: v.dispatch as string,
      runtime: v.runtime as string,
    },
    methods: METHODS,
    platform: { os: process.platform, arch: process.arch },
  };
}

/** One line in, one response out. Exported for the contract tests. */
export async function handleLine(line: string, options: HostOptions): Promise<EngineResponse> {
  if (Buffer.byteLength(line) > MAX_REQUEST_BYTES)
    return {
      id: null,
      ok: false,
      error: { code: "request-too-large", message: "the request is too large", detail: {} },
    };
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return {
      id: null,
      ok: false,
      error: { code: "protocol-invalid", message: "the request is not JSON", detail: {} },
    };
  }
  const request = RequestSchema.safeParse(raw);
  if (!request.success) {
    const id = (raw as { id?: unknown } | null)?.id;
    return {
      id: typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null,
      ok: false,
      error: {
        code: "protocol-invalid",
        message: "the request does not match the protocol",
        detail: { issues: request.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) },
      },
    };
  }
  const response = await call(request.data.id, request.data.method, request.data.params, options);
  if (Buffer.byteLength(JSON.stringify(response)) > MAX_RESPONSE_BYTES)
    return {
      id: request.data.id,
      ok: false,
      error: {
        code: "response-too-large",
        message: "the result is too large; narrow the request (a smaller limit)",
        detail: {},
      },
    };
  return response;
}

export async function serve(
  options: HostOptions,
  io: { lines: AsyncIterable<string>; write(text: string): void },
): Promise<void> {
  io.write(`${JSON.stringify(hello())}\n`);
  const pending = new Set<Promise<void>>();
  for await (const line of io.lines) {
    if (line.trim() === "") continue;
    const task: Promise<void> = handleLine(line, options)
      .then((response) => io.write(`${JSON.stringify(response)}\n`))
      .finally(() => pending.delete(task));
    pending.add(task);
  }
  await Promise.all(pending);
}

/** Splits a byte stream into lines, dropping (and reporting) a line past the bound. */
export async function* linesOf(
  stream: AsyncIterable<Uint8Array | string>,
  maxBytes = MAX_REQUEST_BYTES,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let overflow = false;
  for await (const chunk of stream) {
    buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
    for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      // An oversized line is still answered (as request-too-large), never silently skipped.
      yield overflow ? "x".repeat(maxBytes + 1) : line;
      overflow = false;
    }
    if (Buffer.byteLength(buffer) > maxBytes) {
      buffer = "";
      overflow = true;
    }
  }
  if (buffer.trim() !== "" && !overflow) yield buffer;
}
