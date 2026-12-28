/**
 * Runs a command and looks at the memory of all of its processes together, again and again until it ends: the
 * highest sum of one look, and within the same looks the highest of the first process and of the others.
 * Independent peaks are never added up. A look every few milliseconds can miss a shorter spike.
 */
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

export interface TreeRun {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly elapsedMs: number;
  readonly treeMiB: number;
  readonly hostMiB: number;
  readonly childMiB: number;
  readonly looks: number;
  /** Processes of the command that were still there after it had ended. */
  readonly orphans: number;
}

/** Every process as [pid, parent, resident KiB]. */
function processes(): [number, number, number][] {
  if (process.platform === "linux")
    return readdirSync("/proc").flatMap((d) => {
      if (!/^\d+$/.test(d)) return [];
      try {
        const s = readFileSync(`/proc/${d}/status`, "utf8");
        const of = (name: string) =>
          Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(s)?.[1] ?? 0);
        return [[Number(d), of("PPid"), of("VmRSS")] as [number, number, number]];
      } catch {
        return [];
      }
    });
  const r = spawnSync("/bin/ps", ["-axo", "pid=,ppid=,rss="], { encoding: "utf8", maxBuffer: 1e8 });
  return r.stdout
    .trim()
    .split("\n")
    .map((l) => l.trim().split(/\s+/).map(Number) as [number, number, number]);
}

export async function runTree(command: readonly string[], cwd = process.cwd()): Promise<TreeRun> {
  const at = performance.now();
  const child = spawn(command[0] as string, command.slice(1), {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const root = child.pid as number;
  let stdout = "";
  child.stdout.on("data", (d) => {
    stdout += d;
  });
  let done = false;
  const ended = new Promise<number | null>((resolve) =>
    child.on("close", (code) => {
      done = true;
      resolve(code);
    }),
  );
  const seen = new Set<number>([root]);
  let [tree, host, others, looks] = [0, 0, 0, 0];
  while (!done) {
    const all = processes();
    const mine = new Set([root]);
    for (let more = true; more; ) {
      more = false;
      for (const [pid, parent] of all)
        if (mine.has(parent) && !mine.has(pid)) {
          mine.add(pid);
          more = true;
        }
    }
    let [h, o] = [0, 0];
    for (const [pid, , rss] of all)
      if (pid === root) h = rss;
      else if (mine.has(pid)) {
        o += rss;
        seen.add(pid);
      }
    [tree, host, others, looks] = [
      Math.max(tree, h + o),
      Math.max(host, h),
      Math.max(others, o),
      looks + 1,
    ];
    await Bun.sleep(4);
  }
  const exitCode = await ended;
  const elapsedMs = performance.now() - at;
  const left = processes().filter(([pid]) => pid !== root && seen.has(pid)).length;
  const mib = (kib: number) => kib / 1024;
  return {
    exitCode,
    stdout,
    elapsedMs,
    treeMiB: mib(tree),
    hostMiB: mib(host),
    childMiB: mib(others),
    looks,
    orphans: left,
  };
}
