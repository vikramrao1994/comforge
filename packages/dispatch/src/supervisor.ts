import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, constants, readdirSync, readFileSync } from "node:fs";

/**
 * Runs one agent process under the dispatcher's control:
 *
 * - an argument array, never a shell: nothing in it is interpolated or re-parsed;
 * - its own process group (POSIX), so a timeout, a cancellation or the dispatcher's shutdown ends
 *   the agent and everything it started (`SIGTERM` to the group, then `SIGKILL` after a grace);
 * - a minimal environment built by the caller (no inherited credential);
 * - with `onSpawn`, the client itself starts only once its process is recorded: until then the
 *   process is a gate (`GATE`) that knows nothing but to wait for its release, and that ends by
 *   itself when the dispatcher dies, stalls out of its lease or refuses. Pid and start time stay the
 *   same when the gate becomes the client, so what was recorded is what runs;
 * - stdin closed after the prompt, so a client waiting for a person gets end-of-file, not a hang;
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

/** What `ps` says of a start time: null when there is no such process, undefined when it cannot be asked. */
function askStart(pid: number, zone: { TZ?: string }): string | null | undefined {
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 5000,
    env: { PATH: "/bin:/usr/bin", LC_ALL: "C", ...zone },
  });
  const out = (r.stdout ?? "").trim();
  if (r.error || r.status === null) return undefined;
  return r.status === 0 && out.length > 0 ? out : null;
}

/** The fields of `/proc/PID/stat` after the program's name, which may hold anything: state, parent, group, … */
function statOf(pid: number | string): string[] | null | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    return stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  } catch (error) {
    return ["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")
      ? null
      : undefined;
  }
}
/**
 * On Linux the kernel's own count of when it started, within this boot: `ps` works its time out from the
 * clock, which may be corrected, and small images do not have `ps`.
 */
function ticksOf(pid: number): string | null | undefined {
  const stat = statOf(pid);
  if (!stat) return stat;
  try {
    const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
    return `linux:${boot}:${stat[19]}`;
  } catch {
    return undefined;
  }
}

/**
 * The process's start time as the OS reports it: with the pid, its identity across pid reuse. In UTC: the
 * time of day changes when the computer changes its zone, the process does not.
 */
export function processStartToken(pid: number): string | null {
  if (process.platform === "win32") return null;
  if (process.platform === "linux") {
    const ticks = ticksOf(pid);
    if (ticks) return ticks;
  }
  return askStart(pid, { TZ: "UTC" }) ?? null;
}

const answers = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Whether something still works in a process group. One that has ended and was not collected (a zombie) does
 * not: a dispatcher that is a container's first process never collects what its agents leave.
 */
function groupWorks(group: number): boolean {
  if (process.platform === "win32" || !answers(-group)) return false;
  if (process.platform === "linux")
    try {
      return readdirSync("/proc").some((d) => {
        const stat = /^\d+$/.test(d) ? statOf(d) : null;
        return stat != null && Number(stat[2]) === group && !["Z", "X"].includes(stat[0] ?? "");
      });
    } catch {
      return true;
    }
  const r = spawnSync("ps", ["-A", "-o", "pgid=,stat="], {
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: 16 * 1024 * 1024,
    env: { PATH: "/bin:/usr/bin", LC_ALL: "C" },
  });
  if (r.error || r.status !== 0) return true;
  return r.stdout.split("\n").some((l) => {
    const [id, state] = l.trim().split(/\s+/);
    return Number(id) === group && !state?.startsWith("Z");
  });
}

/**
 * Whether a process with this pid and start token still runs (false after pid reuse), or something that
 * it started in its group. What cannot be found out counts as running: nothing is started beside it.
 */
export function processAlive(identity: { pid: number; startToken: string | null }): boolean {
  const { pid, startToken } = identity;
  if (!answers(pid)) return groupWorks(pid);
  if (process.platform === "linux" && ["Z", "X"].includes(statOf(pid)?.[0] ?? ""))
    return groupWorks(pid);
  if (startToken === null) return true;
  if (startToken.startsWith("linux:")) {
    const ticks = ticksOf(pid);
    return ticks === undefined || ticks === startToken;
  }
  const now = askStart(pid, { TZ: "UTC" });
  if (now === undefined || now === startToken) return true;
  // Recorded before dispatch 0.10.0, in the zone of the computer.
  return askStart(pid, {}) === startToken;
}

/**
 * Ends a process group: TERM, then KILL after the grace. Never throws. Returns a function that
 * cancels the pending KILL (called once the group has exited, so a reused pid is never hit). `hold` keeps
 * this process until then: a command that ends right after would never send the KILL.
 */
export function terminateGroup(pid: number, graceMs = 10_000, hold = false): () => void {
  const kill = (signal: NodeJS.Signals) => {
    try {
      if (process.platform === "win32") process.kill(pid, signal);
      else process.kill(-pid, signal);
    } catch {
      // Already gone.
    }
  };
  kill("SIGTERM");
  if (hold) {
    const until = Date.now() + graceMs;
    const looking = setInterval(() => {
      const gone = process.platform === "win32" ? !answers(pid) : !groupWorks(pid);
      if (!gone && Date.now() >= until) kill("SIGKILL");
      if (gone || Date.now() >= until) clearInterval(looking);
    }, 100);
    return () => clearInterval(looking);
  }
  const timer = setTimeout(() => kill("SIGKILL"), graceMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}

/**
 * The gate: reads one line, and becomes the client only if it is the release made for this launch.
 * End-of-file (the dispatcher is gone, or refused) or anything else ends it with nothing started. `read`
 * takes one byte at a time from a pipe, so what follows the line is left for the client as its input.
 * The client and its arguments are positional: nothing of them is parsed by the shell. The gate's own
 * name holds the release, and a shell puts its name before what it says itself: so a client that the system
 * refuses to start is told from one that ends with the same status.
 */
const GATE = 'IFS= read -r go && [ "$go" = "$1" ] || exit 97; shift; exec "$@"';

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
    let child: ChildProcess | undefined;
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let cancelKill: (() => void) | null = null;
    let drainTimer: ReturnType<typeof setTimeout> | null = null;
    const gated = spec.onSpawn !== undefined && process.platform !== "win32";
    const release = randomBytes(16).toString("hex");
    const finish = (code: number | null, signal: string | null, spawnError: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (drainTimer) clearTimeout(drainTimer);
      cancelKill?.();
      spec.signal?.removeEventListener("abort", onAbort);
      const out = redact(stdout.text(), secrets);
      const said = stderr.text();
      const refused = gated && code !== 0 && said.startsWith(`gate-${release}: `);
      const err = redact(said.replaceAll(`gate-${release}: `, ""), secrets);
      const result = {
        code,
        signal,
        timedOut,
        cancelled,
        spawnError: refused ? err.trim().slice(-300) || "it could not be started" : spawnError,
        stdout: out,
        stderr: err,
        truncated: stdout.truncated || stderr.truncated,
        outputDigest: createHash("sha256").update(out).update("\0").update(err).digest("hex"),
      };
      // Whatever it started in its group ends with it, before anybody looks at the checkout.
      const group = child?.pid;
      if (group === undefined || !groupWorks(group)) return resolve(result);
      terminateGroup(group, 1000, true);
      const from = Date.now();
      const looking = setInterval(() => {
        if (groupWorks(group) && Date.now() - from < 3000) return;
        clearInterval(looking);
        resolve(result);
      }, 50);
    };
    const stop = () => {
      if (child?.pid !== undefined && !cancelKill)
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
    // Behind the gate a missing client would only be seen after the release: it is looked for here.
    try {
      if (gated) accessSync(spec.executable, constants.X_OK);
      const [file, args] = gated
        ? ["/bin/sh", ["-c", GATE, `gate-${release}`, release, spec.executable, ...spec.args]]
        : [spec.executable, [...spec.args]];
      child = spawn(file, args, {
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
    // A run that was ended meanwhile gets end-of-file: its gate never opens.
    const give = () =>
      child.stdin?.end(
        cancelled || timedOut || settled ? "" : `${gated ? `${release}\n` : ""}${spec.stdin ?? ""}`,
      );
    const { onSpawn } = spec;
    if (child.pid === undefined || !onSpawn) give();
    else {
      const pid = child.pid;
      const identity = { pid, startToken: processStartToken(pid) };
      // The release follows the record, which is written under the lease. One that cannot be recorded
      // (the lease is gone) was never the client: its gate gets end-of-file, and is ended.
      Promise.resolve()
        .then(() => onSpawn(identity))
        .then(give, () => {
          // It ended by itself meanwhile: its number may be somebody else's by now.
          if (settled) return;
          cancelled = true;
          give();
          cancelKill?.();
          cancelKill = terminateGroup(pid, 0);
        });
    }
  });
}
