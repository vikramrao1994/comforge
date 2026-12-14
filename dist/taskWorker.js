/**
 * The reference task worker's thread (tasks.ts, `createThreadTaskWorker`): one tool call, run the
 * way the `comforge-mcp` executable runs it locally. The tool is registered with the same
 * function as every server (`registerComforgeTools`), so the profile, execution and repository
 * checks run again here, and the result is the call's ordinary envelope, redacted as usual.
 *
 * Before the call it reads the initiative checkout's head and reports it. A head other than the one
 * the task was submitted at is refused (`head-moved`) before anything runs; `comforge_verify` is
 * pinned to exactly that commit. The CLI's commands block this thread only. A cancel message
 * aborts the call's signal, which the CLI checks between stages: a call past its last stage
 * finishes and is reported as finished.
 */
import { parentPort, workerData } from "node:worker_threads";
import { createLifecycleServices, defaultRuntime } from "@comforge/cli";
import { INPUTS } from "./contracts.js";
import { repositoryOf } from "./host.js";
import { registerComforgeTools } from "./server.js";
const { job, env, cancelFlag } = workerData;
const port = parentPort;
const controller = new AbortController();
const flag = cancelFlag ? new Int32Array(cancelFlag) : null;
/**
 * The call's signal. `aborted` also reads the shared flag, because this thread is usually blocked
 * in a command when the cancel arrives and cannot run the message handler; the CLI reads
 * `aborted` at its next checkpoint.
 */
const signal = new Proxy(controller.signal, {
    get(target, key) {
        if (key === "aborted")
            return target.aborted || (flag !== null && Atomics.load(flag, 0) === 1);
        if (key === "reason")
            return target.reason ?? "cancelled by the client";
        const value = Reflect.get(target, key, target);
        return typeof value === "function" ? value.bind(target) : value;
    },
});
port?.on("message", (m) => {
    if (m?.type === "cancel")
        controller.abort("cancelled by the client");
});
const report = (outcome) => port?.postMessage({ type: "outcome", outcome });
async function main() {
    const binding = job.repository;
    const principal = job.principal;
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
    const head = brief.ok &&
        typeof brief.value.checkout?.head === "string"
        ? brief.value.checkout.head
        : null;
    port?.postMessage({ type: "started", head });
    // Unbound work is not run: the task names the head it ran at, or it does not run.
    if (!head)
        return {
            kind: "failed",
            message: "the initiative checkout's head could not be read",
            code: "head-unknown",
        };
    if (job.expectedHead && head !== job.expectedHead)
        return {
            kind: "failed",
            message: "the initiative checkout's head moved after the task was submitted; nothing ran",
            code: "head-moved",
        };
    const callbacks = new Map();
    registerComforgeTools({
        registerTool(name, _config, callback) {
            callbacks.set(name, callback);
            return { remove: () => callbacks.delete(name) };
        },
    }, { repositories: [binding], host: { runtime }, principal, transport: "stdio" });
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
    const result = (await call(parsed.data, { signal }));
    // A call the CLI stopped at a checkpoint because of the cancel is cancelled; one that finished
    // is a result, whatever was requested meanwhile.
    const text = result.content?.[0]?.text ?? "";
    if (result.isError && signal.aborted && /"code":"cancelled"/.test(text))
        return { kind: "cancelled" };
    return { kind: "result", result };
}
// A thrown error's text can name host paths: the task records a fixed message.
main().then(report, () => report({ kind: "failed", message: "the task's call failed", code: "worker-failed" }));
