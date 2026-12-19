import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { loadavg, tmpdir } from "node:os";
import path from "node:path";
import type { RunOptions, RunResult } from "@comforge/cli";

/**
 * Bounded child processes for the MCP test harness (issue #186).
 *
 * On hosted Linux runners, git calls made while the fixtures were built stalled until the
 * harness bound. No git process was running or defunct when that happened, so either the child
 * never ran, or it ended and the synchronous spawn did not return. A synchronous spawn with pipes
 * returns only at end of file, which any process still holding the pipe withholds (the first
 * test in childRun.test.ts shows it). Every child here therefore runs without pipes: stdin from a
 * file or nothing, stdout and stderr to files, so the call waits only for the process to exit. It
 * is bounded and killed with SIGKILL.
 *
 * - `fixtureRun` builds fixtures. A fixture setup call (git init, add, commit, push to a local
 *   remote) is not what a test proves, so it may be retried once after a stall. Each stall is
 *   reported with its diagnosis, and a second stall fails.
 * - `pipeFreeRun` is the runtime's `run` for the code under test. It is never retried: a stall
 *   is reported and fails.
 * - `diagnose` describes the test process when a child stalls: the child's pid and whether it
 *   still exists, the test process's threads, open descriptors and children, zombies, load and
 *   memory. It reads /proc where there is one and degrades elsewhere. It prints no environment
 *   values and no file contents.
 */

export interface ChildCall {
  command: string;
  args: readonly string[];
  cwd: string;
  timeoutMs: number;
  /** The child's pid: a number, null when the spawn got none, undefined when the runner does not say. */
  pid?: number | null;
}

const MAX_LINES = 40;

const lines = (text: string, max = MAX_LINES): string[] => {
  const all = text.split("\n").filter((l) => l.trim() !== "");
  return all.length <= max ? all : [...all.slice(0, max), `… ${all.length - max} more`];
};

const read = (file: string): string | null => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Open descriptors of this process, by kind: how many, and how many are pipes or sockets. */
function descriptors(): string {
  try {
    const fds = readdirSync("/proc/self/fd");
    const kinds = new Map<string, number>();
    for (const fd of fds) {
      let target = "?";
      try {
        target = readlinkSync(`/proc/self/fd/${fd}`);
      } catch {
        // closed while listing
      }
      const kind = target.startsWith("pipe:")
        ? "pipe"
        : target.startsWith("socket:")
          ? "socket"
          : target.startsWith("anon_inode:")
            ? target.slice("anon_inode:".length)
            : target.startsWith("/")
              ? "file"
              : "other";
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const parts = [...kinds].sort().map(([k, n]) => `${k}=${n}`);
    return `${fds.length} (${parts.join(", ")})`;
  } catch {
    return "unavailable (no /proc)";
  }
}

/** The direct children of this process, from every thread's children list. */
function childrenOfSelf(): string {
  try {
    const pids = new Set<string>();
    for (const task of readdirSync("/proc/self/task")) {
      const list = read(`/proc/self/task/${task}/children`);
      for (const pid of (list ?? "").trim().split(/\s+/)) if (pid) pids.add(pid);
    }
    if (pids.size === 0) return "none";
    return [...pids]
      .map((pid) => {
        const stat = read(`/proc/${pid}/stat`) ?? "";
        // "pid (comm) state …": the command name may contain spaces, the state follows ")".
        const comm = stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")"));
        const state = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[0] ?? "?";
        return `${pid}:${comm}:${state}`;
      })
      .join(" ");
  } catch {
    return "unavailable (no /proc)";
  }
}

const field = (status: string | null, name: string) =>
  status?.match(new RegExp(`^${name}:\\s*(.+)$`, "m"))?.[1]?.trim() ?? "?";

/** Every process, unfiltered (a process that holds a pipe need not be git, node or bun). */
function processList(): string[] {
  const ps = Bun.spawnSync(["ps", "-A", "-o", "pid,ppid,pgid,stat,etime,comm"], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "ignore",
    timeout: 5_000,
    killSignal: "SIGKILL",
  });
  return ps.exitCode === 0 ? lines(ps.stdout.toString(), 60) : ["ps unavailable"];
}

/** A bounded, credential-free description of the test process when a child has stalled. */
export function diagnose(call: ChildCall): string {
  const status = read("/proc/self/status");
  const pid = call.pid;
  const childState =
    pid === undefined
      ? "pid not reported by this runner"
      : pid === null || pid <= 0
        ? "no pid: the child was not started"
        : existsSync(`/proc/${pid}`)
          ? `pid ${pid} exists: ${(read(`/proc/${pid}/stat`) ?? "").split(") ")[1]?.split(" ")[0] ?? "?"}`
          : existsSync("/proc/self")
            ? `pid ${pid} is gone: it ended and was reaped`
            : `pid ${pid} (no /proc to check)`;
  const processes = processList();
  const zombies = processes.filter((l) => /\sZ\S*\s/.test(l));
  const mem = read("/proc/meminfo");
  return [
    `harness: ${call.command} ${call.args.join(" ")} stalled past ${call.timeoutMs} ms in ${call.cwd}`,
    `  child: ${childState}`,
    `  test process ${process.pid}: threads=${field(status, "Threads")} rss=${field(status, "VmRSS")} fds=${descriptors()}`,
    `  children: ${childrenOfSelf()}`,
    `  zombies: ${zombies.length === 0 ? "none" : zombies.join(" | ")}`,
    `  load: ${loadavg()
      .map((n) => n.toFixed(2))
      .join(" ")}${mem ? ` memAvailable=${field(mem, "MemAvailable")}` : ""}`,
    "  processes:",
    ...processes.map((l) => `    ${l}`),
  ].join("\n");
}

export interface FixtureRunOptions {
  cwd: string;
  env?: Record<string, string | undefined>;
  /** The bound on one attempt. A fixture's git call takes milliseconds. */
  timeoutMs?: number;
  /** Retry once after a stall: for fixture setup only, never for a call under test. */
  retryOnce?: boolean;
  /** Where a diagnosis goes; stderr by default. */
  report?: (text: string) => void;
}

export const FIXTURE_TIMEOUT_MS = 5_000;

export interface FixtureRunResult extends RunResult {
  /** How many attempts stalled (0, 1, or 2 when the retry stalled too). */
  stalls: number;
}

const definedEnv = (env: Record<string, string | undefined> | undefined) =>
  env === undefined
    ? undefined
    : (Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined)) as Record<
        string,
        string
      >);

/**
 * One child, no pipes: stdin from a file (or nothing), stdout and stderr to files. The result has
 * spawnRun's shape, including status 127 with the error's message when the child cannot start.
 */
function runOnce(
  command: string,
  args: readonly string[],
  options: { cwd: string; env?: Record<string, string | undefined>; input?: string },
  timeoutMs: number,
): RunResult & { pid: number | null } {
  const dir = mkdtempSync(path.join(tmpdir(), "comforge-child-"));
  const out = path.join(dir, "out");
  const err = path.join(dir, "err");
  try {
    let stdin: "ignore" | ReturnType<typeof Bun.file> = "ignore";
    if (options.input !== undefined) {
      const inFile = path.join(dir, "in");
      writeFileSync(inFile, options.input);
      stdin = Bun.file(inFile);
    }
    let r: ReturnType<typeof Bun.spawnSync>;
    try {
      r = Bun.spawnSync([command, ...args], {
        cwd: options.cwd,
        env: definedEnv(options.env),
        stdin,
        stdout: Bun.file(out),
        stderr: Bun.file(err),
        timeout: timeoutMs,
        killSignal: "SIGKILL",
      });
    } catch (e) {
      return {
        status: 127,
        stdout: "",
        stderr: String((e as Error).message),
        timedOut: false,
        pid: null,
      };
    }
    const timedOut = r.exitedDueToTimeout === true;
    return {
      status: timedOut ? null : r.exitCode,
      stdout: read(out) ?? "",
      stderr: read(err) ?? "",
      timedOut,
      pid: r.pid ?? null,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The runtime's `run` for calls under test: the same pipe-free child as fixture setup, bounded,
 * never retried. A stall is reported with its diagnosis and returned as a timeout, which fails.
 */
export function pipeFreeRun(
  command: string,
  args: readonly string[],
  options: RunOptions,
  report: (text: string) => void = (t) => console.error(t),
): RunResult {
  const timeoutMs = options.timeoutMs ?? UNDER_TEST_TIMEOUT_MS;
  const r = runOnce(command, args, options, timeoutMs);
  if (!r.timedOut) return { status: r.status, stdout: r.stdout, stderr: r.stderr, timedOut: false };
  report(diagnose({ command, args, cwd: options.cwd, timeoutMs, pid: r.pid }));
  return {
    status: null,
    stdout: r.stdout,
    stderr: `${r.stderr}timed out (harness bound); diagnosis on stderr`,
    timedOut: true,
  };
}

/** The bound on a call under test: generous, since a CLI step may run several git commands. */
export const UNDER_TEST_TIMEOUT_MS = 20_000;

/**
 * Run a fixture command without pipes, bounded, and retry it once after a stall when asked.
 * A stall is always reported with its diagnosis; it is never silent.
 */
export function fixtureRun(
  command: string,
  args: readonly string[],
  options: FixtureRunOptions,
): FixtureRunResult {
  const timeoutMs = options.timeoutMs ?? FIXTURE_TIMEOUT_MS;
  const report = options.report ?? ((t: string) => console.error(t));
  const attempts = options.retryOnce === true ? 2 : 1;
  let stalls = 0;
  let last: RunResult = { status: null, stdout: "", stderr: "", timedOut: true };
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const r = runOnce(command, args, options, timeoutMs);
    if (!r.timedOut)
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, timedOut: false, stalls };
    stalls++;
    report(
      `${diagnose({ command, args, cwd: options.cwd, timeoutMs, pid: r.pid })}\n  attempt ${attempt} of ${attempts}${attempt < attempts ? ": retrying once (fixture setup)" : ""}`,
    );
    last = {
      status: null,
      stdout: r.stdout,
      timedOut: true,
      stderr: `${r.stderr}timed out (harness bound, attempt ${attempt} of ${attempts}); diagnosis on stderr`,
    };
  }
  return { ...last, stalls };
}
