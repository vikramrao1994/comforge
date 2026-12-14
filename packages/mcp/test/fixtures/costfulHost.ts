/**
 * An isolated, fake host with two costful tools (`render_report`, `render_summary`), offered as tasks through
 * `hostTasksExtension`. No provider is called and nothing is written outside this object: the
 * "provider" is a timer, each "record" a version number in memory. The host owns
 * authorization, quota and storage; the package owns admission, task state and its lifetime.
 *
 * One quota serves the synchronous tool handler and the task path alike, as a real host's must.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Principal } from "../../src/contracts.ts";
import {
  type HostTaskResult,
  type HostTaskStore,
  hostTasksExtension,
  type TaskCharge,
  type TaskToolDescriptor,
} from "../../src/tasks.ts";

export const RENDERERS = ["render_report", "render_summary"] as const;
export type Renderer = (typeof RENDERERS)[number];

const Input = z
  .object({ recordId: z.string().regex(/^rec_[a-z0-9]{1,32}$/), tone: z.string().max(40) })
  .strict();

export interface Rendering {
  principal: string;
  tool: Renderer;
  recordId: string;
  revision: string;
  aborted: boolean;
}

/** The host's own state: records, who may render, the quota and the "provider" log. */
export function createCostfulHost(
  options: { quota?: number; providerMs?: number; ignoreAbort?: boolean; fail?: boolean } = {},
) {
  const records = new Map<string, number>([
    ["rec_one", 1],
    ["rec_two", 1],
  ]);
  const allowed = new Set<string>(["alice", "bob"]);
  const used = new Map<string, number>();
  const limit = options.quota ?? 100;
  const charges: TaskCharge[] = [];
  const refunds: TaskCharge[] = [];
  /** Every handler start: what a paid provider would have been asked for. */
  const provider: Rendering[] = [];
  let revisionReads = 0;
  /** Set by a test to move the revision between submission and claim. */
  let moveAfterReads: number | null = null;

  /** The shared quota: an atomic check-and-increment, for the synchronous and the task path. */
  const charge = (principal: string) => {
    const n = used.get(principal) ?? 0;
    if (n >= limit) return false;
    used.set(principal, n + 1);
    return true;
  };

  async function render(
    tool: Renderer,
    principal: Principal,
    input: z.infer<typeof Input>,
    revision: string,
    signal: AbortSignal | null,
  ): Promise<HostTaskResult> {
    if (options.fail) throw new Error("provider at /srv/secret/path failed");
    const record: Rendering = {
      principal: principal.id,
      tool,
      recordId: input.recordId,
      revision,
      aborted: false,
    };
    provider.push(record);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, options.providerMs ?? 20);
      signal?.addEventListener(
        "abort",
        () => {
          record.aborted = true;
          if (options.ignoreAbort) return;
          clearTimeout(t);
          reject(new Error("aborted"));
        },
        { once: true },
      );
    });
    const documentId = `doc_${tool === "render_report" ? "report" : "summary"}_${input.recordId}_r${revision}`;
    return {
      content: [{ type: "text", text: `rendered ${documentId}` }],
      structuredContent: { documentId, revision, tone: input.tone },
    };
  }

  const revisionOf = (input: Record<string, unknown>) => {
    revisionReads++;
    const id = String(input.recordId);
    if (moveAfterReads !== null && revisionReads > moveAfterReads)
      records.set(id, (records.get(id) ?? 0) + 1);
    return String(records.get(id) ?? 0);
  };

  const descriptor = (tool: Renderer): TaskToolDescriptor => ({
    parse: (input) => {
      const r = Input.safeParse(input);
      return r.success && records.has(r.data.recordId) ? r.data : null;
    },
    revision: (input) => revisionOf(input),
    authorize: (p) => allowed.has(p.id),
    reference: (input) => `record:${String(input.recordId)}`,
    quota: {
      charge: (c) => {
        charges.push(c);
        return charge(c.principal.id)
          ? { ok: true }
          : { ok: false, message: `${c.principal.id} has used the ${limit} renderings allowed` };
      },
      refund: (c) => {
        refunds.push(c);
        used.set(c.principal.id, Math.max(0, (used.get(c.principal.id) ?? 1) - 1));
      },
    },
    costful: true,
    run: (job, signal) =>
      render(tool, job.principal, job.input as z.infer<typeof Input>, job.revision, signal),
  });
  const tools = Object.fromEntries(RENDERERS.map((t) => [t, descriptor(t)])) as Record<
    Renderer,
    TaskToolDescriptor
  >;

  /** The host's server for one request's principal: its tools, offered as tasks when `tasks`. */
  function server(principal: Principal, tasks: HostTaskStore | null) {
    const s = new McpServer(
      { name: "costful-host", version: "1.0.0" },
      tasks ? { extensions: [hostTasksExtension({ tasks, principal, tools })] } : {},
    );
    for (const tool of RENDERERS)
      s.registerTool(tool, { description: `fake ${tool}`, inputSchema: Input }, async (input) => {
        if (!allowed.has(principal.id))
          return { content: [{ type: "text", text: "not permitted" }], isError: true };
        if (!charge(principal.id))
          return { content: [{ type: "text", text: "quota exceeded" }], isError: true };
        return (await render(
          tool,
          principal,
          input,
          String(records.get(input.recordId)),
          null,
        )) as never;
      });
    return s;
  }

  return {
    server,
    tools,
    provider,
    charges,
    refunds,
    used,
    records,
    revoke: (id: string) => allowed.delete(id),
    moveRevisionAfter: (reads: number) => {
      moveAfterReads = revisionReads + reads;
    },
  };
}
