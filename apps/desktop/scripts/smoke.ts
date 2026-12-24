/**
 * Packaged-app smoke test: runs the built application, not the sources.
 *
 *   bun scripts/smoke.ts <path to the app executable> [--root <bundle root>] [--launch]
 *
 * 1. `--self-check`: the bundled engine verifies and answers the pinned-version handshake.
 * 2. A copy with one changed, one added and one removed engine file each refuses to start it.
 *    On macOS the bundle's code signature must verify strictly and its resources must be sealed.
 * 3. With `--launch` (needs a display): the application starts with an empty profile, its
 *    window loads and calls the native side (which is what starts the engine process), nothing
 *    listens on a network port, and closing it leaves no process behind. Startup time and idle
 *    memory and CPU are measured and printed; they are measurements of this run, not claims.
 */
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseCodesign } from "./release.ts";
import { entitlementProblems, jitWorks, RUNTIME, signedCode } from "./signing.ts";

const executable = process.argv[2];
if (!executable) throw new Error("usage: bun scripts/smoke.ts <app executable> [--launch]");
const launch = process.argv.includes("--launch");
const exe = realpathSync(executable);
const results: Record<string, unknown> = { executable: path.basename(exe), platform: `${process.platform}-${process.arch}` };
const fail = (what: string): never => {
  process.stdout.write(`${JSON.stringify({ ...results, ok: false, failed: what }, null, 2)}\n`);
  process.exit(1);
};

const selfCheck = (binary: string, home: string) => {
  const r = spawnSync(binary, ["--self-check"], { encoding: "utf8", env: { HOME: home, PATH: "/usr/bin:/bin" }, timeout: 60_000 });
  let report: Record<string, unknown> = {};
  try {
    report = JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "{}");
  } catch {
    // An unparseable answer is a failed check.
  }
  return { status: r.status, report };
};

const home = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-desktop-smoke-")));
const manifest = JSON.parse(readFileSync(path.join(import.meta.dir, "..", "package.json"), "utf8"));

// 1. The bundled engine is the pinned one and verifies.
const first = selfCheck(exe, home);
const engine = first.report.engine as { versions?: Record<string, string> } | undefined;
results.selfCheck = { status: first.status, verification: first.report.verification, signing: first.report.signing, versions: engine?.versions };
if (first.status !== 0 || first.report.verification !== "verified") fail("self-check");
if (engine?.versions?.cli !== manifest.dependencies["@comforge/cli"] || engine?.versions?.dispatch !== manifest.dependencies["@comforge/dispatch"])
  fail("the bundled engine is not the pinned release");

// 2. A tampered engine is refused. The bundle root is the nearest ancestor that holds it.
const rootFlag = process.argv.indexOf("--root");
const bundleRoot =
  rootFlag > 0 ? realpathSync(String(process.argv[rootFlag + 1])) : exe.includes(".app/") ? exe.slice(0, exe.indexOf(".app/") + 4) : path.dirname(exe);
const relative = path.relative(bundleRoot, exe);
// On macOS the bundle's signature must be intact and its resources sealed: a bundle without a
// seal is what macOS on Apple silicon refuses as "damaged" (0.1.0 shipped that way). This checks
// the seal, not who signed: a candidate is signed ad hoc, and nothing here is notarized.
if (process.platform === "darwin" && bundleRoot.endsWith(".app")) {
  const strict = spawnSync("codesign", ["--verify", "--deep", "--strict", "--verbose=2", bundleRoot], { encoding: "utf8" });
  const described = spawnSync("codesign", ["-dv", "--verbose=2", bundleRoot], { encoding: "utf8" });
  const signature = parseCodesign(`${described.stdout}${described.stderr}`);
  results.signature = { verifies: strict.status === 0, kind: signature.kind, sealedFiles: signature.sealedFiles, infoPlistBound: signature.infoPlistBound };
  if (strict.status !== 0) fail(`the bundle's signature does not verify: ${strict.stderr.trim().split("\n").at(-1)}`);
  if (signature.sealedFiles === 0 || !signature.infoPlistBound) fail("the bundle is not sealed");
  // Issue #223: the runtime may compile, and nothing else in the bundle was given anything.
  const code = signedCode(bundleRoot);
  results.code = code;
  const scope = entitlementProblems(code);
  if (scope.length > 0) fail(scope.join("; "));
  results.jit = jitWorks(path.join(bundleRoot, RUNTIME));
  if (!results.jit) fail("the bundled runtime does not compile JavaScript: its JIT is off");
  // A bundle changed after its seal is refused, wherever the change is.
  const altered: Record<string, (app: string) => void> = {
    "runtime signed again without its entitlement": (app) =>
      void spawnSync("codesign", ["--force", "-s", "-", "--options", "runtime", path.join(app, RUNTIME)]),
    "runtime replaced": (app) => writeFileSync(path.join(app, RUNTIME), "#!/bin/sh\n"),
    "Info.plist changed": (app) => appendFileSync(path.join(app, "Contents/Info.plist"), "\n<!-- changed -->\n"),
  };
  const broken: Record<string, boolean> = {};
  for (const [name, change] of Object.entries(altered)) {
    const copy = path.join(home, "altered.app");
    cpSync(bundleRoot, copy, { recursive: true, verbatimSymlinks: true });
    change(copy);
    broken[name] = spawnSync("codesign", ["--verify", "--deep", "--strict", copy]).status !== 0;
    rmSync(copy, { recursive: true, force: true });
    if (!broken[name]) fail(`a bundle still verifies after: ${name}`);
  }
  results.sealBrokenBy = broken;
}
const engineDir = (root: string) => {
  const found = spawnSync("find", [root, "-name", "integrity.json", "-path", "*engine*"], { encoding: "utf8" }).stdout.trim().split("\n")[0];
  if (!found) fail("no bundled engine found beside the executable");
  return path.dirname(found as string);
};
const tamper: Record<string, (dir: string) => void> = {
  changed: (dir) => appendFileSync(path.join(dir, "engine", "routes.ts"), "\n// changed\n"),
  added: (dir) => writeFileSync(path.join(dir, "node_modules", "extra.js"), "export {};\n"),
  removed: (dir) => rmSync(path.join(dir, "engine", "watch.ts")),
};
const refused: Record<string, unknown> = {};
for (const [name, change] of Object.entries(tamper)) {
  const copy = path.join(home, `tampered-${name}${bundleRoot.endsWith(".app") ? ".app" : ""}`);
  cpSync(bundleRoot, copy, { recursive: true, verbatimSymlinks: true });
  change(engineDir(copy));
  const r = selfCheck(path.join(copy, relative), home);
  refused[name] = { status: r.status, verification: r.report.verification };
  if (r.status === 0 || r.report.verification !== "refused") {
    results.tamper = refused;
    fail(`a ${name} engine file was not refused`);
  }
  rmSync(copy, { recursive: true, force: true });
}
results.tamper = refused;

// 3. A real launch with an empty profile.
if (launch) {
  const children = (pid: number) =>
    spawnSync("pgrep", ["-P", String(pid), "-l"], { encoding: "utf8" })
      .stdout.trim()
      .split("\n")
      .filter(Boolean);
  const sample = (pid: number) => {
    const out = spawnSync("ps", ["-o", "rss=,%cpu=", "-p", String(pid)], { encoding: "utf8" })
      .stdout.trim()
      .split(/\s+/);
    return { rssMiB: Math.round((Number(out[0]) / 1024) * 10) / 10, cpuPercent: Number(out[1]) };
  };
  // The display session passes through as it is (xvfb-run authenticates X with XAUTHORITY; without
  // it GTK cannot open the display and the application aborts); everything else is a clean profile.
  const session = Object.fromEntries(
    ["DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k] as string]),
  );
  const output = path.join(home, "application.log");
  const log = openSync(output, "w");
  const started = Date.now();
  const app = spawn(exe, [], {
    env: {
      ...session,
      HOME: home,
      PATH: "/usr/bin:/bin",
      XDG_CONFIG_HOME: path.join(home, "config"),
      XDG_STATE_HOME: path.join(home, "state"),
    },
    stdio: ["ignore", log, log],
  });
  // The application's own output, shown only when the launch fails.
  const tail = () => readFileSync(output, "utf8").split("\n").slice(-25).join("\n");
  const pid = app.pid as number;
  let engineStartedMs: number | null = null;
  let runtime: string | undefined;
  while (Date.now() - started < 30_000) {
    await Bun.sleep(100);
    // The process table shortens a command name to 15 characters.
    runtime = children(pid).find((c) => c.includes("comforge-runtim"));
    if (runtime) {
      engineStartedMs = Date.now() - started;
      break;
    }
  }
  if (engineStartedMs === null) {
    const exited = app.exitCode !== null || app.signalCode !== null;
    app.kill("SIGKILL");
    results.applicationOutput = tail();
    fail(`the window did not load and call the native side within 30 s (no engine process${exited ? "; the application exited" : ""})`);
  }
  await Bun.sleep(6000);
  const enginePid = Number((runtime as string).split(" ")[0]);
  const idle = { application: sample(pid), engine: sample(enginePid) };
  // No inbound port: neither the application nor its engine listens on anything.
  const listening = spawnSync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-a", "-p", `${pid},${enginePid}`], { encoding: "utf8" }).stdout.trim();
  // No runtime (watch) child exists until the person starts one.
  const watching = spawnSync("pgrep", ["-f", "engine/main.ts watch"], { encoding: "utf8" })
    .stdout.trim()
    .split("\n")
    .filter(Boolean)
    .filter((p) => children(pid).some((c) => c.startsWith(`${p} `)));
  app.kill("SIGTERM");
  await new Promise((resolve) => app.once("exit", resolve));
  await Bun.sleep(1500);
  const leftover = spawnSync("ps", ["-o", "pid=", "-p", String(enginePid)], { encoding: "utf8" }).stdout.trim();
  results.launch = {
    engineStartedMs,
    idle,
    listeningPorts: listening === "" ? 0 : listening.split("\n").length - 1,
    runtimeStartedByItself: watching.length > 0,
    engineLeftAfterQuit: leftover !== "",
  };
  if (listening !== "") fail("a process of the application listens on a network port");
  if (watching.length > 0) fail("the runtime started without the person starting it");
  if (leftover !== "") fail("the engine process outlived the application");
}
rmSync(home, { recursive: true, force: true });
process.stdout.write(`${JSON.stringify({ ...results, ok: true }, null, 2)}\n`);
