/**
 * Performance measurements of Comforge Studio (issue #211), on demand, never in CI:
 *
 *   bun scripts/perf.ts engine --state <seeded dir> [--n 30] [--smol]
 *   bun scripts/perf.ts app --state <seeded dir> --base <exe> --head <exe> --out <file.jsonl>
 *       [--launches 10] [--navigation] [--events 30] [--idle 60] [--settle 10] [--quiet]
 *   bun scripts/perf.ts soak --state <seeded dir> --head <exe> --out <file.jsonl> [--minutes 60] [--still]
 *   bun scripts/perf.ts display --state <seeded dir> --base <exe> --head <exe> --out <file.jsonl>
 *       [--launches 5] [--events 15] [--walk 200]    (an unlocked display that stays on)
 *   bun scripts/perf.ts together --state <seeded dir> --builds A=<exe>,B=<exe>,C=<exe> --out <file.jsonl>
 *       [--blocks 5] [--idle 300] [--settle 75]
 *   bun scripts/perf.ts runtime --state <seeded dir> --builds B=<exe>,C=<exe> --out <file.jsonl>
 *       [--n 30] [--rounds 5] [--repository <dir>]
 *
 * `together` (issue #223) leaves several builds idle in the same minutes, without a probe, so that whatever
 * the computer does meanwhile is the same for each. `runtime` gives each build's own bundled runtime and
 * engine the same questions, a round of each in turn, and notes the processor time they took.
 *
 * `engine` times the bridge alone. `app` alternates two packaged builds of the same kind (built
 * with `--features proof`, whose probe notes times and sizes in the page) over the same seeded
 * state, each launch with a home of its own and no network, and writes one JSON line per launch: a
 * run that failed is a line that says so. Method and limits: docs/reports/studio-perf-001.md.
 *
 * Memory is each process's resident size and physical footprint, asked of the system for the
 * application, its descendants and its WebKit processes (see `processes`).
 */
import { dlopen, FFIType, ptr } from "bun:ffi";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = flag(name);
  if (!v) throw new Error(`${name} is required`);
  return v;
};
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** Nearest rank, as the protocol asks. */
const pct = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? null : +(sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)] as number).toFixed(2);
};
const summary = (values: number[]) => ({ n: values.length, p50: pct(values, 50), p95: pct(values, 95), min: pct(values, 0), max: pct(values, 100) });

// ── The processes of one application, and what each uses ─────────────────────────────────────
const system =
  process.platform === "darwin"
    ? dlopen("/usr/lib/libSystem.B.dylib", {
        proc_pid_rusage: { args: [FFIType.i32, FFIType.i32, FFIType.ptr], returns: FFIType.i32 },
        responsibility_get_pid_responsible_for_pid: { args: [FFIType.i32], returns: FFIType.i32 },
      }).symbols
    : null;
/** Mach time units per nanosecond on Apple silicon: 24 MHz. */
const TICK_NS = process.arch === "arm64" ? 125 / 3 : 1;

interface Use {
  role: string;
  rssMiB: number;
  footprintMiB: number | null;
  cpuSeconds: number | null;
}
function usage(pid: number): { rss: number; footprint: number; cpu: number } | null {
  if (!system) return null;
  const buffer = new BigUint64Array(64);
  if (system.proc_pid_rusage(pid, 4, ptr(buffer)) !== 0) return null;
  // rusage_info_v4: a 16-byte id, then user, system, idle wakeups, interrupt wakeups, pageins, wired, resident, footprint.
  const at = (i: number) => Number(buffer[2 + i]);
  return { rss: at(6) / 1048576, footprint: at(7) / 1048576, cpu: ((at(0) + at(1)) * TICK_NS) / 1e9 };
}
const listing = () => spawnSync("ps", ["-axo", "pid=,ppid=,rss=,command="], { encoding: "utf8" }).stdout.split("\n");
const webkits = () =>
  new Set(
    listing()
      .filter((l) => l.includes("com.apple.WebKit."))
      .map((l) => Number.parseInt(l, 10)),
  );
/**
 * `earlier`: the WebKit processes that ran before the application started. The system names who is
 * responsible for one; for an application started from a terminal that is the terminal's own, so
 * a process counts when it came after the start and answers to the same one as the application.
 */
function processes(app: number, earlier: ReadonlySet<number>): Map<number, Use> {
  const responsible = (pid: number) => system?.responsibility_get_pid_responsible_for_pid(pid);
  const rows = listing()
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m) => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]) / 1024, command: String(m[4]) }));
  const mine = new Set([app]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (mine.has(r.ppid) && !mine.has(r.pid)) grew = Boolean(mine.add(r.pid));
  }
  const out = new Map<number, Use>();
  for (const r of rows) {
    const web = /com\.apple\.WebKit\.(\w+)/.exec(r.command)?.[1];
    if (web && !mine.has(r.pid) && (earlier.has(r.pid) || ![app, responsible(app)].includes(responsible(r.pid)))) continue;
    if (!web && !mine.has(r.pid)) continue;
    const u = usage(r.pid);
    const role = web ? `webkit-${web.toLowerCase()}` : r.pid === app ? "host" : r.command.includes("engine/main.ts serve") ? "engine" : "other";
    out.set(r.pid, { role, rssMiB: +(u?.rss ?? r.rss).toFixed(1), footprintMiB: u ? +u.footprint.toFixed(1) : null, cpuSeconds: u ? +u.cpu.toFixed(3) : null });
  }
  return out;
}

// ── The engine alone ─────────────────────────────────────────────────────────────────────────
async function engine() {
  const config = path.join(realpathSync(need("--state")), "dispatch.json");
  const n = Number(flag("--n") ?? 30);
  const began = performance.now();
  const main = path.join(import.meta.dir, "../engine/main.ts");
  const child = spawn(process.execPath, ["--no-env-file", ...(process.argv.includes("--smol") ? ["--smol"] : []), main, "serve"], {
    env: { HOME: path.dirname(config), PATH: process.env.PATH, COMFORGE_DESKTOP_CONFIG: config },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting: ((line: string) => void)[] = [];
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let i = buffer.indexOf("\n"); i >= 0; i = buffer.indexOf("\n")) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 1);
      waiting.shift()?.(line);
    }
  });
  const line = () => new Promise<string>((done) => waiting.push(done));
  await line();
  const helloMs = Math.round(performance.now() - began);
  let id = 0;
  const ask = async (method: string, params: object = {}) => {
    const t = performance.now();
    const next = line();
    child.stdin.write(`${JSON.stringify({ id: `p${++id}`, method, params })}\n`);
    const text = await next;
    const ms = performance.now() - t;
    const answer = JSON.parse(text);
    if (!answer.ok) throw new Error(`${method}: ${text.slice(0, 300)}`);
    return { ms, bytes: text.length, result: answer.result };
  };
  const first = await ask("status");
  let since: string | undefined;
  let backfillMs = 0;
  let read = 0;
  for (let more = true; more && read < 1000; ) {
    const page = await ask("events", { limit: 200, ...(since ? { since } : {}) });
    since = page.result.nextCursor ?? since;
    read += page.result.events.length;
    backfillMs += page.ms;
    more = page.result.more;
  }
  const status: number[] = [];
  const events: number[] = [];
  let differed = 0;
  let previous = JSON.stringify(first.result);
  for (let i = 0; i < n; i += 1) {
    const s = await ask("status");
    status.push(s.ms);
    const now = JSON.stringify(s.result);
    if (now !== previous) differed += 1;
    previous = now;
    events.push((await ask("events", { limit: 200, ...(since ? { since } : {}) })).ms);
  }
  const busy = usage(child.pid as number);
  await sleep(5000);
  const settled = usage(child.pid as number);
  const mib = (v?: number) => (v === undefined ? null : Math.round(v));
  console.log(
    JSON.stringify({
      helloMs,
      firstStatusMs: Math.round(first.ms),
      statusBytes: first.bytes,
      backfill: { events: read, ms: Math.round(backfillMs) },
      status: summary(status),
      events: summary(events),
      unchangedStatusThatDiffered: `${differed}/${n}`,
      rssMiB: { afterReads: mib(busy?.rss), settled: mib(settled?.rss) },
      footprintMiB: { afterReads: mib(busy?.footprint), settled: mib(settled?.footprint) },
    }),
  );
  child.kill();
}

// ── The packaged application ─────────────────────────────────────────────────────────────────
class Studio {
  readonly root = realpathSync(mkdtempSync(path.join(tmpdir(), "studio-perf-")));
  readonly dir = path.join(this.root, "proof");
  readonly child: ChildProcess;
  readonly began: number;
  readonly earlier = webkits();
  private n = 0;
  /** `probed`: with the page's probe and the commands; without, the application exactly as it runs. */
  constructor(exe: string, config: string, probed = true, seconds = 900) {
    mkdirSync(this.dir);
    writeFileSync(path.join(this.dir, "obey"), String(seconds));
    writeFileSync(path.join(this.dir, "probe"), "");
    const home = path.join(this.root, "home");
    const id = spawnSync("defaults", ["read", path.join(path.dirname(path.dirname(exe)), "Info.plist"), "CFBundleIdentifier"], {
      encoding: "utf8",
    }).stdout.trim();
    const profile = path.join(home, "Library/Application Support", id);
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    // No notification leaves a measurement, and no update check runs in it.
    const quiet = { notifyApproval: false, notifyBlocked: false, notifyQuestion: false, updateCheck: false };
    writeFileSync(path.join(profile, "preferences.json"), JSON.stringify(quiet));
    const env = {
      HOME: home,
      USER: process.env.USER ?? "",
      PATH: "/usr/bin:/bin",
      TMPDIR: this.root,
      LANG: "en_US.UTF-8",
      XDG_STATE_HOME: path.join(this.root, "xdg"),
      COMFORGE_DESKTOP_CONFIG: config,
      ...(probed ? { COMFORGE_STUDIO_PROOF: this.dir } : {}),
    };
    this.began = Date.now();
    this.child = spawn("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)(deny network-outbound (remote ip))", exe], { env, stdio: "ignore" });
  }
  async ask<T>(what: string, value = "", limit = 20_000): Promise<T> {
    this.n += 1;
    const answer = path.join(this.dir, `answer-${this.n}.json`);
    writeFileSync(path.join(this.dir, "ask.part"), JSON.stringify({ do: what, value }));
    renameSync(path.join(this.dir, "ask.part"), path.join(this.dir, `ask-${this.n}.json`));
    for (const end = Date.now() + limit; Date.now() < end; ) {
      if (existsSync(answer)) {
        const value = JSON.parse(readFileSync(answer, "utf8")).answer;
        return (typeof value === "string" && /^[[{]/.test(value) ? JSON.parse(value) : value) as T;
      }
      await sleep(20);
    }
    throw new Error(`no answer to ${what}`);
  }
  page<T>(expression: string) {
    return this.ask<T>("page", `JSON.stringify(${expression})`);
  }
  async until(expression: string, limit = 30_000) {
    for (const end = Date.now() + limit; Date.now() < end; await sleep(50)) if ((await this.page<unknown>(`(${expression}) ? [1] : null`)) !== "null") return;
    throw new Error(`never: ${expression}`);
  }
  async quit() {
    const mine = [...processes(this.child.pid as number, this.earlier).keys()];
    const gone = new Promise((done) => this.child.once("exit", done));
    await this.ask("quit", "", 500).catch(() => null);
    await Promise.race([gone, sleep(5000).then(() => this.child.kill("SIGKILL"))]);
    await sleep(500);
    const left = mine.filter(
      (p) =>
        spawnSync("ps", ["-o", "pid=", "-p", String(p)])
          .stdout.toString()
          .trim() !== "",
    );
    rmSync(this.root, { recursive: true, force: true });
    return left.length;
  }
}

interface Probe {
  origin: number;
  marks: Record<string, number>;
  calls: { command: string; at: number; ms: number | null; bytes: number | null }[];
  mutations: number;
  hidden: boolean;
}
const PROBE = "({ origin: __probe.origin, marks: __probe.marks, calls: __probe.calls, mutations: __probe.mutations, hidden: document.hidden })";

/** What the processes held at the end, and the CPU they used between the two looks, by role. */
function spent(before: Map<number, Use>, after: Map<number, Use>, seconds: number) {
  const byRole: Record<string, { rssMiB: number; footprintMiB: number; cpuPercent: number; processes: number }> = {};
  for (const [p, u] of after) {
    const r = byRole[u.role] ?? { rssMiB: 0, footprintMiB: 0, cpuPercent: 0, processes: 0 };
    byRole[u.role] = r;
    r.processes += 1;
    r.rssMiB = +(r.rssMiB + u.rssMiB).toFixed(1);
    r.footprintMiB = +(r.footprintMiB + (u.footprintMiB ?? 0)).toFixed(1);
    r.cpuPercent = +(r.cpuPercent + (((u.cpuSeconds ?? 0) - (before.get(p)?.cpuSeconds ?? 0)) / seconds) * 100).toFixed(3);
  }
  const total = (k: "rssMiB" | "footprintMiB" | "cpuPercent") =>
    +Object.values(byRole)
      .reduce((s, r) => s + r[k], 0)
      .toFixed(2);
  return { rssMiB: total("rssMiB"), footprintMiB: total("footprintMiB"), cpuPercentOfOneCore: total("cpuPercent"), byRole };
}

/** A copy of the seeded state for one launch: its writes are not the next one's fixture. */
function copied(seeded: string) {
  const state = realpathSync(mkdtempSync(path.join(tmpdir(), "studio-perf-state-")));
  cpSync(seeded, state, { recursive: true });
  const config = JSON.parse(readFileSync(path.join(state, "dispatch.json"), "utf8"));
  config.stateDirectory = path.join(state, "state");
  writeFileSync(path.join(state, "dispatch.json"), JSON.stringify(config), { mode: 0o600 });
  return { state, config };
}

/** The dispatcher's side: another process changes one job, and says when each change was durable. */
async function writer(directory: string) {
  const child = spawn(process.execPath, ["--no-env-file", path.join(import.meta.dir, "../engine/test/perf-record.ts"), directory], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => {
    const { value, done } = await lines.next();
    if (done) throw new Error("the record's writer ended");
    return JSON.parse(value) as { job: string; at: number };
  };
  const { job } = await next();
  const write = async (state: "blocked" | "failed") => {
    child.stdin.write(`${state}\n`);
    return (await next()).at;
  };
  return { job, write, end: () => child.kill() };
}

/** Quiet use of the application without a probe, driver or command: only looked at from outside. */
async function quiet(exe: string, seeded: string, options: { idle: number; settle: number }) {
  const { state } = copied(seeded);
  const studio = new Studio(exe, path.join(state, "dispatch.json"), false);
  const pid = studio.child.pid as number;
  try {
    await sleep(options.settle * 1000);
    const before = processes(pid, studio.earlier);
    const t = Date.now();
    await sleep(options.idle * 1000);
    const seconds = (Date.now() - t) / 1000;
    return { ok: before.size > 1, quiet: { seconds: Math.round(seconds), ...spent(before, processes(pid, studio.earlier), seconds) } };
  } finally {
    studio.child.kill("SIGTERM");
    await sleep(1500);
    rmSync(studio.root, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }
}

async function launch(exe: string, seeded: string, options: { navigation: boolean; events: number; idle: number; settle: number }) {
  const { state, config } = copied(seeded);
  const studio = new Studio(exe, path.join(state, "dispatch.json"));
  try {
    await studio.until("__probe.marks.data");
    const first = await studio.page<Probe>(PROBE);
    const since = (at?: number) => (at === undefined ? null : Math.round(at - studio.began));
    const native = existsSync(path.join(studio.dir, "marks")) ? readFileSync(path.join(studio.dir, "marks"), "utf8").trim().split("\n") : [];
    const row: Record<string, unknown> = {
      startup: {
        ...Object.fromEntries(native.map((l) => [l.split(" ")[0], since(Number(l.split(" ")[1]))])),
        page: since(first.origin),
        ...Object.fromEntries(["shell", "heading", "data"].map((m) => [m, since(first.marks[m])])),
      },
      startupCalls: first.calls.slice(0, 8).map((c) => ({ command: c.command, at: since(c.at), ms: c.ms === null ? null : Math.round(c.ms), bytes: c.bytes })),
      hidden: first.hidden,
    };
    // Navigation: a first visit to each screen, then the screens again.
    const go = async (label: string) => {
      await studio.ask("run", `window.__went = null; __probe.navigate(${JSON.stringify(label)}).then((ms) => (window.__went = ms))`);
      await studio.until("window.__went !== null");
      return (await studio.page<number[]>("[window.__went]"))[0] as number;
    };
    if (options.navigation) {
      const labels = ["Executions", "Workflows", "Settings", "Overview"];
      row.navigationFirst = [];
      for (const l of labels) (row.navigationFirst as number[]).push(+(await go(l)).toFixed(1));
      const again: number[] = [];
      for (let i = 0; i < 30; i += 1) again.push(await go(labels[i % labels.length] as string));
      row.navigation = { ...summary(again), samples: again.map((v) => +v.toFixed(1)) };
    }
    if (options.events > 0) {
      // One durable commit at a time, by the dispatcher's own store in another process than the
      // application's, to the change of that job's row in the document.
      await go("Executions");
      const record = await writer(config.stateDirectory);
      await studio.ask("run", `__probe.watch = [${JSON.stringify(record.job)}]; document.body.toggleAttribute("data-probe")`);
      const seen: number[] = [];
      let missed = 0;
      let firstCalls: unknown[] = [];
      for (let i = 0; i < options.events; i += 1) {
        await sleep(300 + ((i * 977) % 4000));
        const before = (await studio.page<unknown[]>("__probe.rows")).length;
        const committed = await record.write(i % 2 === 0 ? "failed" : "blocked");
        const end = committed + 15_000;
        let rows: { at: number }[] = [];
        while (Date.now() < end && rows.length <= before) {
          await sleep(100);
          rows = await studio.page<{ at: number }[]>("__probe.rows");
        }
        // What the page asked for around the first change: it comes soon after the start.
        if (i === 0) {
          const calls = (await studio.page<Probe>(PROBE)).calls;
          firstCalls = calls
            .filter((c) => c.at > committed - 1500)
            .map((c) => ({ command: c.command, at: Math.round(c.at - committed), ms: Math.round(c.ms ?? -1) }));
        }
        if (rows.length > before) seen.push((rows[before] as { at: number }).at - committed);
        else missed += 1;
      }
      record.end();
      row.firstEventCalls = firstCalls;
      row.eventToDocument = { ...summary(seen), missed, samples: seen.map((v) => Math.round(v)) };
    }
    if (options.idle > 0) {
      await sleep(options.settle * 1000);
      const pid = studio.child.pid as number;
      const a = await studio.page<Probe>(PROBE);
      const before = processes(pid, studio.earlier);
      const t = Date.now();
      await sleep(options.idle * 1000);
      const seconds = (Date.now() - t) / 1000;
      const after = processes(pid, studio.earlier);
      const b = await studio.page<Probe>(PROBE);
      row.idle = {
        seconds: Math.round(seconds),
        calls: b.calls.slice(a.calls.length).reduce<Record<string, number>>((n, c) => Object.assign(n, { [c.command]: (n[c.command] ?? 0) + 1 }), {}),
        callsPerMinute: +(((b.calls.length - a.calls.length) / seconds) * 60).toFixed(1),
        mutations: b.mutations - a.mutations,
        ...spent(before, after, seconds),
      };
    }
    row.processesLeft = await studio.quit();
    return { ok: true, ...row };
  } catch (error) {
    await studio.quit().catch(() => studio.child.kill("SIGKILL"));
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
}

/**
 * One build in use for a long time: a change every few seconds, a burst of 49 every tenth minute (an
 * odd number: it ends in another state than it began with), a
 * walk through the screens, and every minute what its processes hold. The rests between
 * are the same each minute, so two minutes compare. `--still` leaves the walk out: while the display
 * is off, images of screens pile up in the page of every build, which says nothing of use.
 */
async function soak() {
  const { state, config } = copied(realpathSync(need("--state")));
  const out = path.resolve(need("--out"));
  const minutes = Number(flag("--minutes") ?? 60);
  const studio = new Studio(realpathSync(need("--head")), path.join(state, "dispatch.json"), true, minutes * 60 + 600);
  const pid = studio.child.pid as number;
  const record = await writer(config.stateDirectory);
  let commits = 0;
  try {
    await studio.until("__probe.marks.data");
    // Its own web processes, as of now: another build may be soaking beside this one.
    const own = new Set(processes(pid, studio.earlier).keys());
    await studio.ask("run", `__probe.watch = [${JSON.stringify(record.job)}]`);
    const commit = async () => {
      commits += 1;
      const next = commits % 2 === 0 ? "blocked" : "failed";
      await record.write(next);
      return next;
    };
    for (let minute = 1; minute <= minutes; minute += 1) {
      const end = Date.now() + 60_000;
      for (const label of process.argv.includes("--still") ? [] : ["Workflows", "Settings", "Repositories", "Executions"])
        await studio.ask("run", `__probe.navigate(${JSON.stringify(label)})`).then(() => sleep(400));
      let burstMs: number | null = null;
      if (minute % 10 === 0) {
        for (let i = 0; i < 49; i += 1) await commit();
        const last = Date.now();
        await sleep(3000);
        const rows = await studio.page<{ at: number }[]>("__probe.rows");
        burstMs = Math.round((rows.at(-1)?.at ?? Number.NaN) - last);
      }
      while (Date.now() < end - 15_000) {
        await commit();
        await sleep(5000);
      }
      // The last commit is on the screen: nothing was lost on the way.
      const last = await commit();
      await sleep(2000);
      const shown = await studio.page<string[]>(`[document.querySelector('[data-job="${record.job}"]')?.textContent ?? ""]`);
      const held = new Map([...processes(pid, studio.earlier)].filter(([p, u]) => own.has(p) || !u.role.startsWith("webkit")));
      const files = spawnSync("lsof", ["-p", String(pid)], { encoding: "utf8" }).stdout.split("\n").length - 2;
      const engines = [...held.values()].filter((u) => u.role === "engine").length;
      const row = { minute, commits, last, shown: shown[0]?.slice(0, 200), burstMs, engines, hostFiles: files, ...spent(held, held, 1) };
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      await sleep(Math.max(0, end - Date.now()));
    }
  } finally {
    record.end();
    const left = await studio.quit();
    appendFileSync(out, `${JSON.stringify({ ended: true, processesLeft: left })}\n`);
    rmSync(state, { recursive: true, force: true });
  }
}

async function app() {
  const builds = { base: realpathSync(need("--base")), head: realpathSync(need("--head")) };
  const seeded = realpathSync(need("--state"));
  const out = path.resolve(need("--out"));
  const launches = Number(flag("--launches") ?? 10);
  const options = {
    navigation: process.argv.includes("--navigation"),
    events: Number(flag("--events") ?? 0),
    idle: Number(flag("--idle") ?? 0),
    settle: Number(flag("--settle") ?? 10),
  };
  mkdirSync(path.dirname(out), { recursive: true });
  // One launch of each is thrown away: the first after a build or copy is not a warm launch.
  for (const exe of Object.values(builds)) await launch(exe, seeded, { navigation: false, events: 0, idle: 0, settle: 0 });
  for (let i = 0; i < launches; i += 1)
    for (const which of i % 2 === 0 ? (["base", "head"] as const) : (["head", "base"] as const)) {
      const load = loadavg()[0]?.toFixed(2);
      const row = {
        build: which,
        run: i,
        fixture: path.basename(seeded),
        at: new Date().toISOString(),
        load,
        cpu: cpus()[0]?.model,
        ...(process.argv.includes("--quiet") ? await quiet(builds[which], seeded, options) : await launch(builds[which], seeded, options)),
      };
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      console.log(JSON.stringify(row));
    }
}

/** What the page notes on a display that is on. Painted: the second frame after the change was in the
 * document, so the frame that showed it had been handed over; never early, up to one frame late. */
const ON_SCREEN = `(() => {
  if (window.__d) return;
  const painted = (done) => requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now())));
  const frames = (ms, each) => new Promise((done) => {
    const at = [], end = performance.now() + ms;
    const frame = () => { at.push(performance.now()); each?.(at.length); performance.now() < end ? requestAnimationFrame(frame) : done(at.slice(1).map((t, i) => t - at[i])); };
    requestAnimationFrame(frame);
  });
  const d = (window.__d = { result: null, rows: [] });
  const rest = (ms) => new Promise((r) => setTimeout(r, ms));
  const labels = ["Executions", "Workflows", "Settings", "Overview"];
  d.go = async (label) => { const t = performance.now(); await __probe.navigate(label); return new Promise((r) => painted((at) => r(at - t))); };
  d.walk = async (n, pause) => { const ms = []; for (let i = 0; i < n; i += 1) { ms.push(await d.go(labels[i % 4])); await rest(pause); } return ms; };
  d.moving = async () => { let on = true; const walk = (async () => { while (on) { await d.walk(4, 250); } })(); const f = await frames(5000); on = false; await walk; return f; };
  d.scroll = async () => {
    const all = [document.scrollingElement, ...document.querySelectorAll("*")].filter((e) => e.scrollHeight - e.clientHeight > 100 && (e === document.scrollingElement || /auto|scroll/.test(getComputedStyle(e).overflowY)));
    const e = all.sort((a, b) => b.scrollHeight - b.clientHeight - (a.scrollHeight - a.clientHeight))[0];
    if (!e) return { room: 0, frames: [] };
    const room = e.scrollHeight - e.clientHeight;
    return { room, frames: await frames(5000, (n) => { const at = (n * 24) % (2 * room); e.scrollTop = at < room ? at : 2 * room - at; }) };
  };
  d.watch = (id) => { const read = () => document.querySelector('[data-job="' + id + '"]')?.textContent ?? null; let text = read(); new MutationObserver(() => { const now = read(); if (now !== text) painted((at) => d.rows.push(performance.timeOrigin + at)); text = now; }).observe(document, { subtree: true, childList: true, characterData: true }); };
  d.frames = frames;
  d.start = (p) => { d.result = null; p.then((v) => (d.result = [v]), (e) => (d.result = [{ failed: String(e) }])); };
})()`;

/** Paint, frames and the memory of changing screens. Needs an unlocked display that is on. */
async function display() {
  const builds = { base: realpathSync(need("--base")), head: realpathSync(need("--head")) };
  const seeded = realpathSync(need("--state"));
  const out = path.resolve(need("--out"));
  const walks = Number(flag("--walk") ?? 0);
  const changes = Number(flag("--events") ?? 0);
  for (let i = 0; i < Number(flag("--launches") ?? 5); i += 1)
    for (const which of i % 2 === 0 ? (["base", "head"] as const) : (["head", "base"] as const)) {
      const { state, config } = copied(seeded);
      const studio = new Studio(builds[which], path.join(state, "dispatch.json"));
      const row: Record<string, unknown> = {
        build: which,
        run: i,
        fixture: path.basename(seeded),
        at: new Date().toISOString(),
        load: loadavg()[0]?.toFixed(2),
      };
      try {
        await studio.until("__probe.marks.data");
        const paint = await studio.page<number[]>(
          "performance.getEntriesByType('paint').filter((e) => e.name === 'first-contentful-paint').map((e) => performance.timeOrigin + e.startTime)",
        );
        row.firstPaintMs = Array.isArray(paint) && paint[0] ? Math.round(paint[0] - studio.began) : null;
        await sleep(2500); // the driver has asked for drawing by then
        await studio.ask("run", ON_SCREEN);
        const get = async <T>(call: string, limit = 60_000) => {
          await studio.ask("run", `__d.start(${call})`);
          await studio.until("__d.result", limit);
          return (await studio.page<T[]>("__d.result"))[0] as T;
        };
        const intervals = (v: number[]) => ({ ...summary(v), over33: v.filter((x) => x > 33.4).length, over50: v.filter((x) => x > 50).length });
        const still = await get<number[]>("__d.frames(1000)");
        row.stillFrames = intervals(still);
        if (still.length < 30) throw new Error(`the display draws ${still.length} frames a second: nothing here would be a paint`);
        await get("__d.walk(4, 200)");
        const clicks = await get<number[]>("__d.walk(40, 150)");
        row.clickToPaint = { ...summary(clicks), samples: clicks.map((v) => +v.toFixed(1)) };
        row.framesWhileNavigating = intervals(await get<number[]>("__d.moving()"));
        await get("__d.go('Executions')");
        const scrolled = await get<{ room: number; frames: number[] }>("__d.scroll()");
        row.framesWhileScrolling = { room: scrolled.room, ...intervals(scrolled.frames) };
        if (changes > 0) {
          await get("__d.go('Overview')"); // back to the top of the list
          await get("__d.go('Executions')");
          const record = await writer(config.stateDirectory);
          await studio.ask("run", `__d.watch(${JSON.stringify(record.job)})`);
          const seen: number[] = [];
          for (let c = 0; c < changes; c += 1) {
            await sleep(300 + ((c * 977) % 4000));
            const had = (await studio.page<number[]>("__d.rows")).length;
            const at = await record.write(c % 2 === 0 ? "failed" : "blocked");
            let rows: number[] = [];
            for (const end = at + 15_000; Date.now() < end && rows.length <= had; await sleep(100)) rows = await studio.page<number[]>("__d.rows");
            if (rows.length > had) seen.push((rows[had] as number) - at);
          }
          record.end();
          row.changeToPaint = { ...summary(seen), missed: changes - seen.length, samples: seen.map((v) => Math.round(v)) };
        }
        if (walks > 0) {
          await get("__d.go('Overview')"); // a walk ends here, and starts with another screen
          const pid = studio.child.pid as number;
          const held = () => {
            const now = processes(pid, studio.earlier);
            const s = spent(now, now, 1);
            return { footprintMiB: s.footprintMiB, byRole: Object.fromEntries(Object.entries(s.byRole).map(([r, u]) => [r, u.footprintMiB])) };
          };
          const memory = [{ walked: 0, ...held() }];
          for (let w = 40; w <= walks; w += 40) {
            await get("__d.walk(40, 150)");
            memory.push({ walked: w, ...held() });
          }
          await sleep(30_000);
          row.memory = { steps: memory, afterRest: held() };
        }
        row.ok = true;
      } catch (error) {
        row.ok = false;
        row.error = error instanceof Error ? error.message : String(error);
      }
      row.processesLeft = await studio.quit().catch(() => null);
      rmSync(state, { recursive: true, force: true });
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      console.log(JSON.stringify(row));
    }
}

const named = (): [string, string][] =>
  need("--builds")
    .split(",")
    .map((b) => [b.slice(0, b.indexOf("=")), realpathSync(b.slice(b.indexOf("=") + 1))]);

/** Several builds idle at once. A build's web processes are those that came with its own start. */
async function together() {
  const builds = named();
  const seeded = realpathSync(need("--state"));
  const out = path.resolve(need("--out"));
  const idle = Number(flag("--idle") ?? 300);
  const settle = Number(flag("--settle") ?? 75);
  for (let block = 0; block < Number(flag("--blocks") ?? 5); block += 1) {
    // Another one starts first in each block.
    const order = builds.map((_, i) => builds[(i + block) % builds.length] as [string, string]);
    const running: { name: string; studio: Studio; state: string; own: Set<number> }[] = [];
    try {
      for (const [name, exe] of order) {
        const { state } = copied(seeded);
        const studio = new Studio(exe, path.join(state, "dispatch.json"), false);
        await sleep(6000);
        running.push({ name, studio, state, own: new Set(processes(studio.child.pid as number, studio.earlier).keys()) });
      }
      await sleep(settle * 1000);
      // An engine that rests or starts meanwhile is the build's own child; another build's web process is not.
      const look = (r: (typeof running)[number]) =>
        new Map([...processes(r.studio.child.pid as number, r.studio.earlier)].filter(([p, u]) => r.own.has(p) || !u.role.startsWith("webkit")));
      const before = running.map(look);
      const load = loadavg()[0]?.toFixed(2);
      const began = Date.now();
      await sleep(idle * 1000);
      const seconds = (Date.now() - began) / 1000;
      const after = running.map(look);
      running.forEach((r, i) => {
        const [a, b] = [before[i] as Map<number, Use>, after[i] as Map<number, Use>];
        const row = {
          build: r.name,
          block,
          startedAs: i + 1,
          at: new Date(began).toISOString(),
          load,
          ok: [...b.values()].some((u) => u.role === "webkit-webcontent"),
          seconds: Math.round(seconds),
          ...spent(a, b, seconds),
        };
        appendFileSync(out, `${JSON.stringify(row)}\n`);
        console.log(row.build, block, row.ok, row.cpuPercentOfOneCore, row.rssMiB);
      });
    } finally {
      for (const r of running) r.studio.child.kill("SIGTERM");
      await sleep(2000);
      for (const r of running) for (const d of [r.studio.root, r.state]) rmSync(d, { recursive: true, force: true });
    }
  }
}

/** One engine process of a build as packaged, asked over its own protocol. */
async function served(exe: string, home: string, config: string) {
  const contents = path.dirname(path.dirname(exe));
  const began = performance.now();
  const child = spawn(path.join(contents, "MacOS/comforge-runtime"), ["--no-env-file", path.join(contents, "Resources/engine/engine/main.ts"), "serve"], {
    env: { HOME: home, XDG_STATE_HOME: path.join(home, "xdg"), PATH: process.env.PATH, COMFORGE_DESKTOP_CONFIG: config },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  await lines.next();
  const helloMs = performance.now() - began;
  let id = 0;
  const cpu = () => usage(child.pid as number)?.cpu ?? 0;
  const ask = async <T = Record<string, unknown>>(method: string, params: object = {}) => {
    const [t, c] = [performance.now(), cpu()];
    child.stdin.write(`${JSON.stringify({ id: `r${++id}`, method, params })}\n`);
    const answer = JSON.parse(String((await lines.next()).value));
    if (!answer.ok) throw new Error(`${method}: ${JSON.stringify(answer.error).slice(0, 300)}`);
    return { ms: performance.now() - t, cpuMs: (cpu() - c) * 1000, result: answer.result as T };
  };
  return { helloMs, startCpuMs: cpu() * 1000, ask, usage: () => usage(child.pid as number), end: () => child.kill() };
}

async function runtime() {
  const builds = named();
  const out = path.resolve(need("--out"));
  const n = Number(flag("--n") ?? 30);
  const repository = flag("--repository");
  for (let round = 0; round < Number(flag("--rounds") ?? 5); round += 1)
    for (const [name, exe] of round % 2 === 0 ? builds : [...builds].reverse()) {
      const { state } = copied(realpathSync(need("--state")));
      const engine = await served(exe, state, path.join(state, "dispatch.json"));
      const row: Record<string, unknown> = {
        build: name,
        round,
        at: new Date().toISOString(),
        load: loadavg()[0]?.toFixed(2),
        helloMs: +engine.helloMs.toFixed(1),
        startCpuMs: +engine.startCpuMs.toFixed(1),
      };
      try {
        const many = async (method: string, params: object) => {
          const [ms, cpuMs]: [number[], number[]] = [[], []];
          for (let i = 0; i < n; i += 1) {
            const a = await engine.ask(method, params);
            ms.push(+a.ms.toFixed(2));
            cpuMs.push(+a.cpuMs.toFixed(2));
          }
          return { ...summary(ms), cpuMs: summary(cpuMs), samples: ms };
        };
        row.status = await many("status", {});
        row.events = await many("events", { limit: 200 });
        if (repository) {
          const checkout = realpathSync(repository);
          const once = (a: { ms: number; cpuMs: number }) => ({ ms: Math.round(a.ms), cpuMs: Math.round(a.cpuMs) });
          row.doctor = once(await engine.ask("repositoryDoctor", { checkout, offline: true }));
          // A state directory of its own in each round: nothing of an earlier audit is reused.
          const scopes = ["documentation", "architecture", "validation", "security", "agent-readiness", "maintainability", "performance"];
          const plan = await engine.ask<{ plan: { id: string; files: number } }>("auditPlan", { checkout, scopes, mode: "quick" });
          row.auditPlan = { ...once(plan), files: plan.result.plan.files };
          row.audit = once(await engine.ask("auditRun", { checkout, planId: plan.result.plan.id }));
          row.architecture = once(await engine.ask("architecturePlan", { checkout }));
          row.peak = engine.usage();
        }
        row.ok = true;
      } catch (error) {
        row.ok = false;
        row.error = error instanceof Error ? error.message : String(error);
      }
      engine.end();
      rmSync(state, { recursive: true, force: true });
      appendFileSync(out, `${JSON.stringify(row)}\n`);
      console.log(name, round, row.ok, row.helloMs, JSON.stringify(row.audit ?? null), row.error ?? "");
    }
}

const mode = process.argv[2];
if (mode === "engine") await engine();
else if (mode === "app") await app();
else if (mode === "soak") await soak();
else if (mode === "display") await display();
else if (mode === "together") await together();
else if (mode === "runtime") await runtime();
else throw new Error("usage: perf.ts <engine|app|soak|display|together|runtime> …");
