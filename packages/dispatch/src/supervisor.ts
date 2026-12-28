import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

/**
 * Runs one agent process under the dispatcher's control:
 *
 * - an argument array, never a shell: nothing in it is interpolated or re-parsed;
 * - its own process group (POSIX), so a timeout, a cancellation or the dispatcher's shutdown ends
 *   the agent and everything it started (`SIGTERM` to the group, then `SIGKILL` after a grace);
 * - a minimal environment built by the caller (no inherited credential);
 * - the prompt given only once the process is recorded (`onSpawn`), and stdin closed after it, so
 *   a client waiting for a person gets end-of-file, not a hang. A client that takes its prompt as
 *   an argument has it from the start: for it, only the kill of an unrecorded process protects;
 * - bounded, redacted output: the first and last bytes are kept, secrets are masked before
 *   anything is stored, and only a digest and a short tail leave this module.
 */

export interface ProcessSpec {
  executable: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  stdin?: string;
  timeoutMs: number;
  maxOutputBytes: number;
  graceMs?: number;
  signal?: AbortSignal;
  /** Further values masked in the captured output (the caller's own credentials). */
  redact?: readonly string[];
  /** Called once the process exists, before waiting: the caller records its identity. */
  onSpawn?: (identity: { pid: number; startToken: string | null }) => Promise<void> | void;
}

export interface ProcessResult {
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  cancelled: boolean;
  /** The spawn itself failed (missing executable, permission); nothing ran. */
  spawnError: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  outputDigest: string;
}

/** Masks credentials that may appear in client output. Applied before anything is kept. */
const SECRET_PATTERNS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g,
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** A labelled value: `token: …`, `Authorization: Bearer …`, `api_key=…`. The label stays. */
const LABELLED =
  /(authorization|bearer|token|password|secret|api[_-]?key)(["'\s:=]+)([^\s"',;]{8,})/gi;

export function redact(text: string, extra: readonly string[] = []): string {
  let out = text;
  for (const value of extra) if (value.length >= 8) out = out.split(value).join("[redacted]");
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, "[redacted]");
  return out.replace(LABELLED, (_m, label: string, sep: string) => `${label}${sep}[redacted]`);
}

/** Keeps the first and last half of `max` bytes of a stream. */
class Bounded {
  private head: Buffer[] = [];
  private headBytes = 0;
  private tail: Buffer[] = [];
  private tailBytes = 0;
  truncated = false;
  private readonly max: number;
  constructor(max: number) {
    this.max = max;
  }
  push(chunk: Buffer): void {
    const half = Math.floor(this.max / 2);
    if (this.headBytes < half) {
      const take = chunk.subarray(0, half - this.headBytes);
      this.head.push(take);
      this.headBytes += take.length;
      chunk = chunk.subarray(take.length);
    }
    if (chunk.length === 0) return;
    this.tail.push(chunk);
    this.tailBytes += chunk.length;
    while (this.tailBytes > half && this.tail.length > 0) {
      const first = this.tail[0] as Buffer;
      const excess = this.tailBytes - half;
      this.truncated = true;
      if (first.length <= excess) {
        this.tail.shift();
        this.tailBytes -= first.length;
      } else {
        this.tail[0] = first.subarray(excess);
        this.tailBytes -= excess;
      }
    }
  }
  text(): string {
    const head = Buffer.concat(this.head).toString("utf8");
    const tail = Buffer.concat(this.tail).toString("utf8");
    return this.truncated ? `${head}\n[… output truncated …]\n${tail}` : head + tail;
  }
}

/** The process's start time as the OS reports it: with the pid, its identity across pid reuse. */
export function processStartToken(pid: number): string | null {
  if (process.platform === "win32") return null;
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 5000,
    env: { PATH: "/bin:/usr/bin", LC_ALL: "C" },
  });
  const out = (r.stdout ?? "").trim();
  return r.status === 0 && out.length > 0 ? out : null;
}

/** Whether a process with this pid and start token still runs (false after pid reuse). */
export function processAlive(identity: { pid: number; startToken: string | null }): boolean {
  try {
    process.kill(identity.pid, 0);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
  if (identity.startToken === null) return true;
  return processStartToken(identity.pid) === identity.startToken;
}

/**
 * Ends a process group: TERM, then KILL after the grace. Never throws. Returns a function that
 * cancels the pending KILL (called once the group has exited, so a reused pid is never hit).
 */
export function terminateGroup(pid: number, graceMs = 10_000): () => void {
  const kill = (signal: NodeJS.Signals) => {
    try {
      if (process.platform === "win32") process.kill(pid, signal);
      else process.kill(-pid, signal);
    } catch {
      // Already gone.
    }
  };
  kill("SIGTERM");
  const timer = setTimeout(() => kill("SIGKILL"), graceMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}

export function runSupervised(spec: ProcessSpec): Promise<ProcessResult> {
  const stdout = new Bounded(spec.maxOutputBytes);
  const stderr = new Bounded(Math.max(4096, Math.floor(spec.maxOutputBytes / 4)));
  const secrets = [
    ...Object.entries(spec.env)
      .filter(([name]) => /TOKEN|SECRET|KEY|PASSWORD/i.test(name))
      .map(([, v]) => v),
    ...(spec.redact ?? []),
  ];
  return new Promise((resolve) => {
    let child: ChildProcess;
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let cancelKill: (() => void) | null = null;
    let drainTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (code: number | null, signal: string | null, spawnError: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (drainTimer) clearTimeout(drainTimer);
      cancelKill?.();
      spec.signal?.removeEventListener("abort", onAbort);
      const out = redact(stdout.text(), secrets);
      const err = redact(stderr.text(), secrets);
      resolve({
        code,
        signal,
        timedOut,
        cancelled,
        spawnError,
        stdout: out,
        stderr: err,
        truncated: stdout.truncated || stderr.truncated,
        outputDigest: createHash("sha256").update(out).update("\0").update(err).digest("hex"),
      });
    };
    try {
      child = spawn(spec.executable, [...spec.args], {
        cwd: spec.cwd,
        env: { ...spec.env },
        shell: false,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      finish(null, null, error instanceof Error ? error.message : String(error));
      return;
    }
    const stop = () => {
      if (child.pid !== undefined && !cancelKill)
        cancelKill = terminateGroup(child.pid, spec.graceMs ?? 10_000);
    };
    const onAbort = () => {
      cancelled = true;
      stop();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, spec.timeoutMs);
    timer.unref?.();
    if (spec.signal?.aborted) onAbort();
    else spec.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (c: Buffer) => stdout.push(c));
    child.stderr?.on("data", (c: Buffer) => stderr.push(c));
    // A spawn failure is an error before any process existed; after one, it is that run's failure.
    child.on("error", (error) =>
      finish(null, null, child.pid === undefined ? error.message : null),
    );
    child.on("close", (code, signal) => finish(code, signal, null));
    // A descendant that left the group may hold the output open: after the agent itself exits,
    // the streams get a bounded time to drain, then the run settles anyway.
    child.on("exit", (code, signal) => {
      drainTimer = setTimeout(() => {
        if (child.pid !== undefined) terminateGroup(child.pid, 1000);
        finish(code, signal, null);
      }, 5000);
      drainTimer.unref?.();
    });
    child.stdin?.on("error", () => {});
    // A run that was ended meanwhile gets end-of-file, never its task.
    const give = () => child.stdin?.end(cancelled || timedOut || settled ? "" : (spec.stdin ?? ""));
    const { onSpawn } = spec;
    if (child.pid === undefined || !onSpawn) give();
    else {
      const pid = child.pid;
      const identity = { pid, startToken: processStartToken(pid) };
      // The input is the agent's task: it gets it only once its identity is recorded. One that cannot
      // be recorded (the lease is gone) has nothing to finish, so it is ended without a grace.
      Promise.resolve()
        .then(() => onSpawn(identity))
        .then(give, () => {
          cancelled = true;
          cancelKill?.();
          cancelKill = terminateGroup(pid, 0);
        });
    }
  });
}
