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
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
  /** False when it ended before a process was made. */
  readonly started?: false;
  /** How long the process lived. */
  readonly elapsedMs?: number;
  /** The most memory that was seen of it and all it started; null when it ended before the first look. */
  readonly peakMiB?: number | null;
}

/** How often its memory is looked at; most runs end before the first look. */
const LOOK_MS = 250;

/** Every process as [pid, parent, group, resident KiB]. */
function processes(): [number, number, number, number][] {
  if (process.platform === "linux")
    return readdirSync("/proc").flatMap((d) => {
      if (!/^\d+$/.test(d)) return [];
      try {
        // The name of a program may hold anything, so the fields are read after its last bracket.
        const stat = readFileSync(`/proc/${d}/stat`, "utf8");
        const [, parent, group] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
        const rss = /^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${d}/status`, "utf8"))?.[1];
        return [[Number(d), Number(parent), Number(group), Number(rss ?? 0)]];
      } catch {
        return [];
      }
    });
  const r = spawnSync("/bin/ps", ["-axo", "pid=,ppid=,pgid=,rss="], {
    encoding: "utf8",
    timeout: 2000,
    maxBuffer: 16 * 1024 * 1024,
    env: {},
  });
  return (r.stdout ?? "")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.trim().split(/\s+/).map(Number) as [number, number, number, number]);
}

/** The resident memory of the engine, its group and all that descends from them. */
function treeMiB(root: number): number | null {
  const all = processes();
  const mine = new Set(all.flatMap(([pid, , group]) => (group === root ? [pid] : [])).concat(root));
  for (let before = 0; before !== mine.size; ) {
    before = mine.size;
    for (const [pid, parent] of all) if (mine.has(parent)) mine.add(pid);
  }
  const kib = all.reduce((sum, [pid, , , rss]) => (mine.has(pid) ? sum + rss : sum), 0);
  return kib > 0 ? kib / 1024 : null;
}

export async function runEngine(
  engine: { readonly path: string; readonly sha256: string },
  input: string,
  limits: Limits,
  signal?: AbortSignal,
  how: Containment = "none",
): Promise<Run> {
  const none = (stopped: Run["stopped"], detail: string): Run => ({
    stopped,
    detail,
    stdout: "",
    started: false,
  });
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
/**
 * The folder of this user's copies. One of its own, because a temporary folder may hold any number of
 * things, and looking for old copies among them takes longer than an answer. Null when what stands there is
 * not a private folder of this user: then a copy goes elsewhere, and nothing is tidied.
 */
function shelf(): string | null {
  const uid = process.getuid?.();
  const folder = path.join(tmpdir(), `${PREFIX}copies-${uid ?? "own"}`);
  try {
    mkdirSync(folder, { mode: 0o700 });
  } catch {
    // It is there already, or cannot be made: looked at below.
  }
  try {
    const s = lstatSync(folder);
    return s.isDirectory() && s.uid === uid && (s.mode & 0o077) === 0 ? folder : null;
  } catch {
    return null;
  }
}
/** Removes the copies of processes that were killed outright and could not do it. */
function sweep(folder: string): void {
  for (const name of readdirSync(folder)) {
    const pid = Number(/^(\d+)-/.exec(name)?.[1]);
    if (!pid || pid === process.pid) continue;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH")
        rmSync(path.join(folder, name), { recursive: true, force: true });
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
  }
  const own = shelf();
  if (own && stages.size === 0) sweep(own);
  const file = path.join(
    mkdtempSync(own ? path.join(own, `${process.pid}-`) : path.join(tmpdir(), PREFIX)),
    "engine",
  );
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
    const began = performance.now();
    let peakMiB: number | null = null;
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
      const mib = child.pid ? treeMiB(child.pid) : null;
      if (mib !== null) peakMiB = Math.max(peakMiB ?? 0, mib);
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
      resolve({ ...run, elapsedMs: performance.now() - began, peakMiB });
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
