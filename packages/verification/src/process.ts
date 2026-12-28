/**
 * Runs the engine once: no shell, no arguments, an empty environment, a private folder as its place,
 * and bounds on time, input, output and memory. What it prints is untrusted text.
 *
 * The network, the files and other programs are taken away by the system where it has a way
 * (`containment.ts`). Elsewhere only the compiler's promise stands: it refuses a program that reaches for a
 * capability that its manifest does not list. The report says which it was.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Containment, contained } from "./containment.ts";
import type { Limits, Reason } from "./contracts.ts";

export interface Run {
  /** Null when the engine ended by itself with status 0. */
  readonly stopped: Extract<
    Reason,
    | "timeout"
    | "memory-limit"
    | "output-limit"
    | "input-limit"
    | "cancelled"
    | "engine-missing"
    | "engine-changed"
    | "engine-crashed"
  > | null;
  readonly detail: string;
  readonly stdout: string;
}

/** How often its memory is looked at; most runs end before the first look. */
const LOOK_MS = 250;

/** The resident memory of all processes in the engine's group: it, and whatever it may have started. */
function groupMiB(group: number): number | null {
  let kib = 0;
  if (process.platform === "linux") {
    for (const d of readdirSync("/proc")) {
      if (!/^\d+$/.test(d)) continue;
      try {
        // The name of a program may hold anything, so the fields are read after its last bracket.
        const stat = readFileSync(`/proc/${d}/stat`, "utf8");
        if (Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]) !== group) continue;
        const rss = /^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${d}/status`, "utf8"))?.[1];
        kib += Number(rss ?? 0);
      } catch {
        // It ended meanwhile.
      }
    }
    return kib > 0 ? kib / 1024 : null;
  }
  const r = spawnSync("/bin/ps", ["-axo", "pgid=,rss="], {
    encoding: "utf8",
    timeout: 2000,
    maxBuffer: 16 * 1024 * 1024,
    env: {},
  });
  for (const line of (r.stdout ?? "").split("\n")) {
    const [pgid, rss] = line.trim().split(/\s+/).map(Number);
    if (pgid === group) kib += rss ?? 0;
  }
  return kib > 0 ? kib / 1024 : null;
}

export async function runEngine(
  engine: { readonly path: string; readonly sha256: string },
  input: string,
  limits: Limits,
  signal?: AbortSignal,
  how: Containment = "none",
): Promise<Run> {
  const none = (stopped: Run["stopped"], detail: string): Run => ({ stopped, detail, stdout: "" });
  if (Buffer.byteLength(input) > limits.maxInputBytes)
    return none("input-limit", `the input is over ${limits.maxInputBytes} bytes`);
  if (signal?.aborted) return none("cancelled", "cancelled before it started");
  let bytes: Buffer;
  try {
    bytes = readFileSync(engine.path);
  } catch {
    return none("engine-missing", "the configured engine cannot be read");
  }
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== engine.sha256)
    return none("engine-changed", `the engine's SHA-256 is ${actual}, not the configured one`);

  let file: string;
  try {
    file = staged(actual, bytes);
  } catch {
    return none("engine-crashed", "no private folder to run it from could be made");
  }
  return supervise(contained(how, file), path.dirname(file), input, limits, signal);
}

const stages = new Map<string, string>();

/** Engines that run now, by process group: ended with this process, however it is told to end. */
const running = new Set<number>();
const PREFIX = "comforge-engine-";
function endAll(): void {
  for (const group of running) endGroup(group);
  running.clear();
  removeStages();
}
function endGroup(group: number): void {
  try {
    process.kill(-group, "SIGKILL");
  } catch {
    // Nothing of it is left.
  }
}
/** Copies of processes that were killed outright and could not tidy up: this user's own only. */
function sweep(): void {
  for (const name of readdirSync(tmpdir())) {
    const pid = Number(new RegExp(`^${PREFIX}(\\d+)-`).exec(name)?.[1]);
    if (!pid || pid === process.pid) continue;
    const folder = path.join(tmpdir(), name);
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") continue;
      try {
        const s = lstatSync(folder);
        if (s.isDirectory() && s.uid === process.getuid?.())
          rmSync(folder, { recursive: true, force: true });
      } catch {
        // Another process was faster.
      }
    }
  }
}

/**
 * A copy, in a folder that only this user has, checked again before each run and gone when this process
 * ends. It protects against an engine that was replaced or updated, not against a hostile process of the
 * same user, which could change the copy between the check and the start, or the settings themselves. One
 * copy for all runs, because a system may inspect every new program before it starts, which takes longer
 * than most answers.
 */
function staged(digest: string, bytes: Buffer): string {
  const before = stages.get(digest);
  if (before) {
    try {
      if (createHash("sha256").update(readFileSync(before)).digest("hex") === digest) return before;
    } catch {
      // Something removed it: made anew below.
    }
    rmSync(path.dirname(before), { recursive: true, force: true });
  } else if (stages.size === 0) {
    process.once("exit", endAll);
    sweep();
  }
  const file = path.join(mkdtempSync(path.join(tmpdir(), `${PREFIX}${process.pid}-`)), "engine");
  writeFileSync(file, bytes, { mode: 0o500 });
  stages.set(digest, file);
  return file;
}

/** Removes every private copy; a later run makes a new one. */
export function removeStages(): void {
  for (const file of stages.values()) rmSync(path.dirname(file), { recursive: true, force: true });
  stages.clear();
}

function supervise(
  [program, args]: readonly [string, readonly string[]],
  cwd: string,
  input: string,
  limits: Limits,
  signal: AbortSignal | undefined,
): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(program, [...args], {
      cwd,
      env: {},
      detached: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let stopped: Run["stopped"] = null;
    let detail = "";
    const stop = (why: Run["stopped"], words: string) => {
      if (stopped) return;
      stopped = why;
      detail = words;
      // The whole group. Contained, it can start nothing; otherwise a child that made a session of its own
      // is out of reach, and the answer does not wait for it.
      if (child.pid) endGroup(child.pid);
    };
    if (child.pid) running.add(child.pid);
    const timer = setTimeout(
      () => stop("timeout", `no answer within ${limits.timeoutMs} ms`),
      limits.timeoutMs,
    );
    const looking = setInterval(() => {
      const mib = child.pid ? groupMiB(child.pid) : null;
      if (mib !== null && mib > limits.maxMemoryMiB)
        stop("memory-limit", `it used ${Math.round(mib)} MiB of ${limits.maxMemoryMiB}`);
    }, LOOK_MS);
    const abort = () => stop("cancelled", "cancelled");
    signal?.addEventListener("abort", abort, { once: true });
    let ended = false;
    const end = (run: Run) => {
      if (ended) return;
      ended = true;
      if (child.pid) running.delete(child.pid);
      clearTimeout(timer);
      clearInterval(looking);
      signal?.removeEventListener("abort", abort);
      resolve(run);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limits.maxOutputBytes)
        stop("output-limit", `it wrote over ${limits.maxOutputBytes} bytes`);
      else chunks.push(chunk);
    });
    // An engine that ends without reading all of its input is judged by how it ends.
    child.stdin.on("error", () => {});
    child.on("error", () =>
      end({
        stopped: stopped ?? "engine-crashed",
        detail: detail || "it could not be started",
        stdout: "",
      }),
    );
    const finish = (code: number | null, sig: string | null) => {
      if (stopped) return end({ stopped, detail, stdout: "" });
      if (code !== 0)
        return end({
          stopped: "engine-crashed",
          detail: `it ended with ${sig ?? `status ${code}`}`,
          stdout: "",
        });
      end({ stopped: null, detail: "", stdout: Buffer.concat(chunks).toString("utf8") });
    };
    child.on("close", finish);
    child.on("exit", (code, sig) => {
      // What it left behind ends with it, and somebody who holds its output open is not waited for.
      if (child.pid) endGroup(child.pid);
      setTimeout(() => {
        child.stdout.destroy();
        finish(code, sig);
      }, 500).unref();
    });
    child.stdin.end(input);
  });
}
