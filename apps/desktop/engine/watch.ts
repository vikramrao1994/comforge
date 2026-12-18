/**
 * The runtime child: the pinned dispatcher's own foreground loop (`dispatch watch --execute`),
 * unchanged. This file adds only what a windowed host needs around it: a start and an exit line
 * for the supervisor, and a drain when the window that consented goes away (stdin closes), the
 * same way the CLI drains when the consenting terminal hangs up.
 *
 * Signals are the CLI's own contract: the first SIGTERM drains (no new job, running ones finish),
 * the second cancels the running jobs too.
 */
import { CliError, defaultRuntime, parseArgs, runCommand } from "@comforge/cli";
import { failureOf, type HostOptions } from "./host.ts";
import { PROTOCOL, type RuntimeLine } from "./protocol.ts";

export async function watch(
  options: HostOptions & { attended: boolean; maxCycles?: number },
  io: { write(text: string): void; closed: Promise<void> },
): Promise<number> {
  const emit = (line: RuntimeLine) => io.write(`${JSON.stringify(line)}\n`);
  const at = () => new Date((options.now ?? Date.now)()).toISOString();
  emit({ type: "runtime", protocol: PROTOCOL, event: "starting", pid: process.pid, at: at() });
  let signals = 0;
  const onSignal = () => {
    signals += 1;
    emit({
      type: "runtime",
      protocol: PROTOCOL,
      event: signals === 1 ? "draining" : "cancelling",
      at: at(),
    });
  };
  process.on("SIGTERM", onSignal);
  process.on("SIGINT", onSignal);
  // The owner's window is gone: stop taking work, let running jobs finish.
  void io.closed.then(() => {
    if (signals === 0) process.kill(process.pid, "SIGTERM");
  });
  const argv = ["dispatch", "watch", "--execute"];
  if (options.attended) argv.push("--attended");
  if (options.maxCycles !== undefined) argv.push("--max-cycles", String(options.maxCycles));
  if (options.configFile) argv.push("--config", options.configFile);
  try {
    const r = await runCommand(parseArgs(argv), {
      ...defaultRuntime(),
      env: options.env,
      now: options.now ?? Date.now,
      interactive: options.interactive ?? (() => false),
    });
    emit({
      type: "runtime",
      protocol: PROTOCOL,
      event: "exited",
      at: at(),
      ok: true,
      cycles: Number(r.result.cycles ?? 0),
      mode: String(r.result.mode ?? ""),
    });
    return 0;
  } catch (error) {
    const failure = failureOf(error);
    emit({
      type: "runtime",
      protocol: PROTOCOL,
      event: "exited",
      at: at(),
      ok: false,
      error: failure,
    });
    return error instanceof CliError ? error.exit : 3;
  } finally {
    process.off("SIGTERM", onSignal);
    process.off("SIGINT", onSignal);
  }
}
