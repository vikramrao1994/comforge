/**
 * The recovery proof (issue #214): the packaged application over a record that blanked its window,
 * then with faults put in from outside. macOS only, on demand, never in CI.
 *
 *   bun scripts/recovery-proof.ts <app executable> --out <dir> [--only name,name] [--before]
 *       bun scripts/recovery-proof.ts <app executable> --out <dir> --only soak --minutes 14
 *
 * The application is this tree built with `--features proof` (src-tauri/src/proof.rs) and an
 * identifier of its own. Real: the bundle, its window and policy, WebKit and its processes, the
 * bridge, the bundled engine and dispatcher. Not real: the queue (engine/test/seedRefused.ts), and
 * that the window counts as looked at although it takes nobody's focus. Each scenario has its own
 * application, home, configuration and state, so three run at the same time; no network is needed
 * and the process tree is denied it. `--before` runs only what an older build can: the record.
 */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const exe = realpathSync(String(process.argv[2]));
const out = path.resolve(flag("--out") ?? "recovery-proof");
const only = flag("--only")?.split(",");
const before = process.argv.includes("--before");
const contents = path.dirname(path.dirname(exe));
const NO_NETWORK = ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network-outbound (remote ip))"];
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

interface Seen {
  shell: boolean;
  fallback: boolean;
  text: number;
  /** The page's own view of itself: a frame drawn since the last look, and whether it is hidden. */
  frames: number;
  hidden: boolean;
  strip: string | null;
  h1: string | null;
}
const SEEN =
  "({ shell: !!document.querySelector('.shell .rail'), fallback: !!document.querySelector('[data-window-fallback]'), text: document.body.innerText.trim().length, frames: (window.__frames ??= 0, requestAnimationFrame(() => (window.__frames += 1)), window.__frames), hidden: document.hidden, strip: document.querySelector('.strip')?.innerText ?? null, h1: document.querySelector('h1')?.textContent ?? null })";

class Studio {
  readonly root = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-recovery-")));
  readonly dir = path.join(this.root, "proof");
  readonly seed: { configFile: string; stateDirectory: string; refused: string };
  readonly env: Record<string, string>;
  child: ChildProcess | null = null;
  private n = 0;

  constructor(readonly name: string) {
    mkdirSync(path.join(this.root, "queue"), { mode: 0o700 });
    mkdirSync(this.dir);
    writeFileSync(path.join(this.dir, "obey"), "");
    const seeded = spawnSync("bun", [path.join(import.meta.dir, "../engine/test/seedRefused.ts"), path.join(this.root, "queue")], { encoding: "utf8" });
    if (seeded.status !== 0) throw new Error(`not seeded: ${seeded.stderr}`);
    this.seed = JSON.parse(seeded.stdout);
    // The configured checkout is a Git repository, as a real one is.
    spawnSync("git", ["init", "-q", path.join(this.root, "queue/widgets")]);
    const home = path.join(this.root, "home");
    mkdirSync(home);
    // No notification: a job one names would be opened when the window comes in front.
    const id = spawnSync("defaults", ["read", path.join(contents, "Info.plist"), "CFBundleIdentifier"], { encoding: "utf8" }).stdout.trim();
    const profile = path.join(home, "Library/Application Support", id);
    mkdirSync(profile, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(profile, "preferences.json"), JSON.stringify({ notifyApproval: false, notifyBlocked: false, notifyQuestion: false }));
    this.env = {
      HOME: home,
      USER: process.env.USER ?? "",
      PATH: "/usr/bin:/bin",
      TMPDIR: this.root,
      LANG: "en_US.UTF-8",
      XDG_STATE_HOME: path.join(this.root, "xdg"),
      COMFORGE_DESKTOP_CONFIG: this.seed.configFile,
      COMFORGE_STUDIO_PROOF: this.dir,
    };
  }
  start() {
    this.n = 0;
    for (const f of readdirSync(this.dir)) if (/^(ask|answer)-/.test(f)) rmSync(path.join(this.dir, f));
    this.child = spawn(NO_NETWORK[0] as string, [...NO_NETWORK.slice(1), exe], { env: this.env, stdio: "ignore" });
  }
  /**
   * Starts it with a page that draws. Sometimes the system calls a window opened behind others
   * hidden from its first moment; such a page rests, as it should, and shows nothing about a failure.
   */
  async open(): Promise<number | null> {
    for (let i = 0; i < 5; i += 1) {
      this.start();
      const ms = await this.until((x) => x.shell, 20_000);
      await sleep(400);
      if (!((await this.seen()) as Seen).hidden) return ms;
      await this.stop();
    }
    throw new Error("every window opened hidden");
  }
  async ask<T>(what: string, value = "", limit = 15_000): Promise<T | "late"> {
    this.n += 1;
    const n = this.n;
    writeFileSync(path.join(this.dir, "ask.part"), JSON.stringify({ do: what, value }));
    renameSync(path.join(this.dir, "ask.part"), path.join(this.dir, `ask-${n}.json`));
    const file = path.join(this.dir, `answer-${n}.json`);
    for (const end = Date.now() + limit; Date.now() < end; await sleep(25)) if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")).answer as T;
    return "late";
  }
  page = <T>(js: string) => this.ask<T>("page", js);
  seen = () => this.page<Seen>(SEEN);
  /** Milliseconds until `ok`, or null after `limit`. */
  async until(ok: (s: Seen) => boolean, limit: number): Promise<number | null> {
    const from = Date.now();
    while (Date.now() - from < limit) {
      const s = await this.seen();
      if (s && typeof s === "object" && ok(s)) return Date.now() - from;
      await sleep(100);
    }
    return null;
  }
  async snapshot(name: string) {
    const file = path.join(this.dir, name);
    await this.ask("snapshot", name);
    if (existsSync(`${file}.tiff`))
      spawnSync("sips", ["-s", "format", "png", `${file}.tiff`, "--out", path.join(out, `${before ? "before-" : ""}${name}.png`)]);
  }
  /** Processes of this application's own tree, by command name. */
  processes(match: RegExp): number[] {
    const rows = spawnSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" })
      .stdout.split("\n")
      .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
      .filter((m) => m !== null);
    const mine = new Set([this.child?.pid]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [, pid, ppid] of rows) if (mine.has(Number(ppid)) && !mine.has(Number(pid))) grew = Boolean(mine.add(Number(pid)));
    }
    return rows.filter(([, pid, , command]) => mine.has(Number(pid)) && match.test(String(command))).map(([, pid]) => Number(pid));
  }
  log(): { event: string; error: string | null; where: string | null; route: string | null }[] {
    const file = spawnSync("find", [this.env.HOME as string, "-name", "window-health.json"], { encoding: "utf8" }).stdout.trim();
    return file ? JSON.parse(readFileSync(file, "utf8")).entries : [];
  }
  inView = () => writeFileSync(path.join(this.dir, "in-view"), "");
  async stop() {
    await this.ask("quit", "", 1500);
    for (const end = Date.now() + 5000; this.child?.exitCode === null && Date.now() < end; ) await sleep(50);
    this.child?.kill("SIGKILL");
  }
  clean() {
    const left = spawnSync("pgrep", ["-f", this.root], { encoding: "utf8" }).stdout.trim();
    const files = readdirSync(this.root).filter((n) => n.startsWith("comforge-studio-files-"));
    rmSync(this.root, { recursive: true, force: true });
    return { processesLeft: left ? left.split("\n").length : 0, privateFilesLeft: files.length };
  }
}

const drawnShell = (s: Seen) => s.shell && s.text > 40;
/** What the dispatcher has on record, as text: recovery must not change a byte of it. */
const journal = (s: Studio) =>
  spawnSync("sh", ["-c", `cd "$1" && find . -type f ! -name '*heartbeat*' ! -name '*.lock' | sort | xargs shasum`, "sh", s.seed.stateDirectory], {
    encoding: "utf8",
  }).stdout;

const scenarios: Record<string, (s: Studio) => Promise<Record<string, unknown>>> = {
  /** The failure itself: the record, a status that changes with time, nobody touching anything. */
  async record(s) {
    const first = await s.open();
    const looks: Seen[] = [];
    for (let i = 0; i < 6; i += 1) {
      await sleep(4000);
      looks.push((await s.seen()) as Seen);
    }
    await s.snapshot("record");
    const frames = looks.map((l) => l.frames);
    const drawing = frames.every((f, i) => i === 0 || f > (frames[i - 1] as number));
    return {
      firstShellMs: first,
      looks,
      drawing,
      blank: looks.some((l) => l.text === 0),
      ok: drawing && looks.every((l) => drawnShell(l)) && looks.at(-1)?.h1 === "Overview",
    };
  },
  /** The page's process ended from outside, four times, with a dispatcher running beside it. */
  async renderer(s) {
    await s.open();
    await s.until(drawnShell, 20_000);
    const engine = path.join(contents, "Resources/engine/engine/main.ts");
    const dispatcher = spawn(NO_NETWORK[0] as string, [...NO_NETWORK.slice(1), path.join(contents, "MacOS/comforge-runtime"), engine, "watch", "--attended"], {
      env: s.env,
      stdio: ["pipe", "ignore", "ignore"],
    });
    await sleep(6000);
    const state = await s.page<string>("document.querySelector('.strip')?.innerText ?? ''");
    await s.page("[...document.querySelectorAll('nav.rail button')].find((b) => b.innerText.includes('Executions')).click(), true");
    const engines = s.processes(/main\.ts serve/);
    const was = journal(s);
    const recovered: { killed: number; next: number; ms: number | null; h1: string | null }[] = [];
    for (let i = 0; i < 3; i += 1) {
      const pid = (await s.ask<number>("process")) as number;
      if (pid > 1) process.kill(pid, "SIGKILL");
      await sleep(30);
      const ms = await s.until(drawnShell, 25_000);
      const after = (await s.seen()) as Seen;
      recovered.push({ killed: pid, next: (await s.ask<number>("process")) as number, ms, h1: after.h1 });
    }
    await s.snapshot("renderer-recovered");
    await sleep(4500);
    const same = JSON.stringify(s.processes(/main\.ts serve/)) === JSON.stringify(engines);
    const dispatcherAlive = dispatcher.pid !== undefined && alive(dispatcher.pid) && dispatcher.exitCode === null;
    const recordUnchanged = journal(s) === was;
    const fourth = (await s.ask<number>("process")) as number;
    if (fourth > 1) process.kill(fourth, "SIGKILL");
    await sleep(3000);
    const asked = s.log().filter((e) => e.event === "asked").length;
    dispatcher.stdin?.end();
    dispatcher.kill("SIGTERM");
    return {
      strip: state,
      recovered,
      enginesUntouched: same,
      dispatcherAlive,
      recordUnchanged,
      askedAfterThree: asked,
      ok: recovered.every((r) => r.ms !== null && r.next !== r.killed && r.h1 === "Executions") && same && dispatcherAlive && recordUnchanged && asked === 1,
    };
  },
  /** The page stops answering: an endless loop. Then a page that answers and shows nothing. */
  async unresponsive(s) {
    await s.open();
    await s.until(drawnShell, 20_000);
    s.inView();
    const pid = await s.ask<number>("process");
    await s.ask("run", "setTimeout(() => { for (;;) {} }, 0)");
    const ms = await s.until(drawnShell, 75_000);
    const next = await s.ask<number>("process");
    return { ms, pid, next, log: s.log().map((e) => e.event), ok: ms !== null };
  },
  async empty(s) {
    await s.open();
    await s.until(drawnShell, 20_000);
    s.inView();
    await s.page("document.body.replaceChildren(), true");
    const blank = (await s.seen()) as Seen;
    const ms = await s.until(drawnShell, 45_000);
    return { blankFirst: blank.text === 0, ms, log: s.log().map((e) => e.event), ok: blank.text === 0 && ms !== null };
  },
  /** The shell cannot draw: the fallback, its details, and drawing again. */
  async drawing(s) {
    await s.open();
    await s.until(drawnShell, 20_000);
    s.inView();
    await s.page("(window.__filter = Array.prototype.filter, Array.prototype.filter = () => { throw new TypeError('a private word'); }, true)");
    const ms = await s.until((x) => x.fallback, 20_000);
    await s.snapshot("fallback");
    const details = String(await s.page("document.querySelector('[data-window-fallback] pre')?.textContent ?? ''"));
    await sleep(11_000);
    const calm = (await s.seen()) as Seen;
    await s.page(
      "(Array.prototype.filter = window.__filter, [...document.querySelectorAll('[data-window-fallback] button')].find((b) => b.textContent === 'Try again').click(), true)",
    );
    const again = await s.until(drawnShell, 15_000);
    const log = s.log();
    return {
      fallbackMs: ms,
      staysUntilChosen: calm.fallback,
      detailsHoldNoWords: details.includes('"TypeError"') && !details.includes("private word"),
      drawnAgainMs: again,
      log,
      ok:
        ms !== null &&
        calm.fallback &&
        details.includes('"TypeError"') &&
        !details.includes("private word") &&
        again !== null &&
        log.some((e) => e.event === "error"),
    };
  },
  /** The engine processes end, then stop answering. */
  async engine(s) {
    await s.open();
    await s.until(drawnShell, 20_000);
    for (const pid of s.processes(/main\.ts serve/)) process.kill(pid, "SIGKILL");
    await sleep(9000);
    const ended = {
      seen: (await s.seen()) as Seen,
      strip: await s.page<string>("document.querySelector('.strip').innerText"),
      engines: s.processes(/main\.ts serve/).length,
    };
    const held = s.processes(/main\.ts serve/);
    for (const pid of held) process.kill(pid, "SIGSTOP");
    await sleep(24_000);
    const stopped = { seen: (await s.seen()) as Seen, strip: await s.page<string>("document.querySelector('.strip').innerText") };
    await s.snapshot("engine-silent");
    for (const pid of held) if (alive(pid)) process.kill(pid, "SIGCONT");
    await sleep(9000);
    const back = { seen: (await s.seen()) as Seen, strip: await s.page<string>("document.querySelector('.strip').innerText") };
    return {
      ended,
      stopped,
      back,
      ok: [ended.seen, stopped.seen, back.seen].every(drawnShell) && /Out of date/.test(stopped.strip) && !/Out of date/.test(back.strip),
    };
  },
  /** What a sleep does to the processes, without putting the computer to sleep: all stopped, then on. */
  async suspended(s) {
    await s.open();
    await s.until(drawnShell, 20_000);
    s.inView();
    const page = (await s.ask<number>("process")) as number;
    const all = [...s.processes(/./), page].filter((p) => p > 1);
    for (const p of all) process.kill(p, "SIGSTOP");
    await sleep(38_000);
    for (const p of all) process.kill(p, "SIGCONT");
    const ms = await s.until(drawnShell, 15_000);
    await sleep(6000);
    const seen = (await s.seen()) as Seen;
    const same = (await s.ask<number>("process")) === page;
    await s.ask("front", "no");
    await sleep(2000);
    await s.ask("snapshot", "minimised");
    return { stoppedMs: 38_000, drawnMs: ms, samePage: same, log: s.log(), ok: ms !== null && drawnShell(seen) && same && s.log().length === 0 };
  },
  /** Opened and closed again and again over the same profile and record. */
  async launches(s) {
    const samples: { shellMs: number | null; blank: boolean }[] = [];
    for (let i = 0; i < 8; i += 1) {
      const from = Date.now();
      s.start();
      const ms = await s.until(drawnShell, 20_000);
      await sleep(1500);
      const seen = (await s.seen()) as Seen;
      samples.push({ shellMs: ms === null ? null : Date.now() - from - 1500, blank: !drawnShell(seen) });
      await s.stop();
    }
    return { launches: samples.length, samples, ok: samples.every((x) => x.shellMs !== null && !x.blank) };
  },
};

/** Left open for `--minutes` (at most 14: the driver leaves after 15), on request only: what is drawn and the memory it holds, every 15 s. */
const soak = async (s: Studio) => {
  const minutes = Number(flag("--minutes") ?? 14);
  await s.open();
  await s.until(drawnShell, 20_000);
  s.inView();
  const page = (await s.ask<number>("process")) as number;
  const rss = (pids: number[]) =>
    Math.round(
      spawnSync("ps", ["-o", "rss=", "-p", pids.join(",")], { encoding: "utf8" })
        .stdout.split("\n")
        .reduce((n, l) => n + Number(l), 0) / 1024,
    );
  const samples: { atSeconds: number; drawn: boolean; hidden: boolean; pageMB: number; applicationMB: number; enginesMB: number }[] = [];
  const from = Date.now();
  while (Date.now() - from < minutes * 60_000) {
    const seen = (await s.seen()) as Seen;
    samples.push({
      atSeconds: Math.round((Date.now() - from) / 1000),
      drawn: drawnShell(seen),
      hidden: seen.hidden,
      pageMB: rss([page]),
      applicationMB: rss(s.processes(/comforge-desktop$/)),
      enginesMB: rss(s.processes(/main\.ts serve/)),
    });
    await sleep(15_000);
  }
  const same = (await s.ask<number>("process")) === page;
  return { minutes, samePage: same, log: s.log(), samples, ok: same && samples.every((x) => x.drawn) && s.log().length === 0 };
};
if (only?.includes("soak")) scenarios.soak = soak;

mkdirSync(out, { recursive: true });
const names = Object.keys(scenarios).filter((n) => (before ? n === "record" : (only?.includes(n) ?? true)));
// Three at a time: with nine at once WebKit drew no frames, and what was seen meant nothing.
const results: Record<string, unknown>[] = [];
const waiting = [...names];
const lane = async () => {
  for (let name = waiting.shift(); name; name = waiting.shift()) {
    const s = new Studio(name);
    const from = Date.now();
    let result: Record<string, unknown>;
    try {
      result = await (scenarios[name] as (s: Studio) => Promise<Record<string, unknown>>)(s);
    } catch (error) {
      result = { ok: false, threw: String(error) };
    }
    await s.stop();
    await sleep(500);
    results.push({ name, seconds: Math.round((Date.now() - from) / 1000), ...result, ...s.clean() });
  }
};
await Promise.all([lane(), lane(), lane()]);
const report = {
  schema: "comforge-recovery-proof/v1",
  at: new Date().toISOString(),
  build: before ? "before" : "this tree",
  platform: `${process.platform}-${process.arch}`,
  os: spawnSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).stdout.trim(),
  results,
};
writeFileSync(path.join(out, before ? "before.json" : `recovery${only ? `-${only.join("-")}` : ""}.json`), `${JSON.stringify(report, null, 1)}\n`);
for (const r of results) process.stdout.write(`${(r as { ok?: boolean }).ok ? "ok  " : "FAIL"} ${r.name} ${JSON.stringify(r).slice(0, 1500)}\n`);
