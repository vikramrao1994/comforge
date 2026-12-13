/**
 * The reference task worker's thread (tasks.ts, `createThreadTaskWorker`): one tool call, run the
 * way the `comforge-mcp` executable runs it locally. The tool is registered with the same
 * function as every server (`registerComforgeTools`), so the profile, execution and repository
 * checks run again here, and the result is the call's ordinary envelope, redacted as usual.
 *
 * Before the call it reads the initiative checkout's head and reports it; `comforge_verify` is
 * then pinned to exactly that commit. The CLI's commands block this thread only. A cancel message
 * aborts the call's signal, which the CLI checks between stages: a call past its last stage
 * finishes and is reported as finished.
 */
import { parentPort, workerData } from "node:worker_threads";
import { createLifecycleServices, defaultRuntime } from "@comforge/cli";
import type { Principal } from "./contracts.ts";
import { INPUTS } from "./contracts.ts";
import { type RepositoryBinding, repositoryOf } from "./host.ts";
import { registerComforgeTools } from "./server.ts";
import type { TaskJob, TaskOutcome } from "./tasks.ts";

const { job, env } = workerData as { job: TaskJob; env?: Record<string, string> };
const port = parentPort;
const controller = new AbortController();
port?.on("message", (m: { type?: string }) => {
  if (m?.type === "cancel") controller.abort("cancelled by the client");
});
const report = (outcome: TaskOutcome) => port?.postMessage({ type: "outcome", outcome });

async function main(): Promise<TaskOutcome> {
  const binding = job.repository as RepositoryBinding;
  const principal = job.principal as Principal;
  const runtime = () => {
    const base = defaultRuntime();
    return { ...base, cwd: binding.root, ...(env ? { env: { ...env } } : {}) };
  };

  // The head the task is bound to, read from the initiative's own record.
  const services = createLifecycleServices({
    runtime: runtime(),
    repository: repositoryOf(binding),
  });
  const brief = await services.brief({ id: String(job.arguments.initiative) });
  const head =
    brief.ok &&
    typeof (brief.value as { checkout?: { head?: unknown } }).checkout?.head === "string"
      ? ((brief.value as { checkout: { head: string } }).checkout.head as string)
      : null;
  port?.postMessage({ type: "started", head });

  const callbacks = new Map<string, (input: unknown, extra: unknown) => Promise<unknown>>();
  registerComforgeTools(
    {
      registerTool(name: string, _config: unknown, callback: unknown) {
        callbacks.set(name, callback as (input: unknown, extra: unknown) => Promise<unknown>);
        return { remove: () => callbacks.delete(name) };
      },
    } as never,
    { repositories: [binding], host: { runtime }, principal, transport: "stdio" },
  );
  const call = callbacks.get(job.tool);
  if (!call)
    return { kind: "failed", message: `${job.tool} is not permitted here`, code: "profile-denied" };
  const args = {
    ...job.arguments,
    ...(job.tool === "comforge_verify" && head && !job.arguments.commit ? { commit: head } : {}),
  };
  const parsed = INPUTS[job.tool].safeParse(args);
  if (!parsed.success)
    return { kind: "failed", message: "the task's input no longer parses", code: "usage" };
  const result = (await call(parsed.data, { signal: controller.signal })) as Record<
    string,
    unknown
  >;
  // A call the CLI stopped at a checkpoint because of the cancel is cancelled; one that finished
  // is a result, whatever was requested meanwhile.
  const text = (result.content as { type: string; text?: string }[] | undefined)?.[0]?.text ?? "";
  if (result.isError && controller.signal.aborted && /"code":"cancelled"/.test(text))
    return { kind: "cancelled" };
  return { kind: "result", result };
}

main().then(report, (error: unknown) =>
  report({ kind: "failed", message: error instanceof Error ? error.message : String(error) }),
);
