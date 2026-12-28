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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

function residentMiB(pid: number): number | null {
  if (process.platform === "linux")
    try {
      // With bubblewrap the engine is a child of the process that was started: all of them count.
      const kib = /^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
      const children = readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").split(" ");
      const theirs = children.filter(Boolean).map((c) => residentMiB(Number(c)) ?? 0);
      return Number(kib ?? 0) / 1024 + theirs.reduce((a, b) => a + b, 0) || null;
    } catch {
      return null;
    }
  const r = spawnSync("/bin/ps", ["-o", "rss=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 2000,
    env: {},
  });
  const kib = Number((r.stdout ?? "").trim());
  return r.status === 0 && kib > 0 ? kib / 1024 : null;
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

/**
 * The bytes that were checked are the bytes that run: a copy, in a folder that only this user has,
 * checked again before each run and gone when this process ends. One copy for all runs, because a
 * system may inspect every new program before it starts, which takes longer than most answers.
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
  } else if (stages.size === 0) process.once("exit", removeStages);
  const file = path.join(mkdtempSync(path.join(tmpdir(), "comforge-engine-")), "engine");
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
      try {
        // The whole group: nothing that it might have started is left.
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(
      () => stop("timeout", `no answer within ${limits.timeoutMs} ms`),
      limits.timeoutMs,
    );
    const looking = setInterval(() => {
      const mib = child.pid ? residentMiB(child.pid) : null;
      if (mib !== null && mib > limits.maxMemoryMiB)
        stop("memory-limit", `it used ${Math.round(mib)} MiB of ${limits.maxMemoryMiB}`);
    }, LOOK_MS);
    const abort = () => stop("cancelled", "cancelled");
    signal?.addEventListener("abort", abort, { once: true });
    const end = (run: Run) => {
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
    child.on("close", (code, sig) => {
      if (stopped) return end({ stopped, detail, stdout: "" });
      if (code !== 0)
        return end({
          stopped: "engine-crashed",
          detail: `it ended with ${sig ?? `status ${code}`}`,
          stdout: "",
        });
      end({ stopped: null, detail: "", stdout: Buffer.concat(chunks).toString("utf8") });
    });
    child.stdin.end(input);
  });
}
