/**
 * The packaged proof (issue #208 R2): real files of a real issue and pull request, opened, moved
 * between, cancelled and saved in the packaged application's own window.
 *
 *   bun scripts/packaged-proof.ts <app executable> --repository <owner/name> --checkout <dir>
 *       --issue N --pr N --out <dir> --journey <file.js> [--offline | --signed-out]
 *
 * The application is this tree built with `--features proof` and an identifier of its own, so it
 * has its own profile and never meets an installed Studio. What is real: the bundle, its window
 * and policy, the bridge, the bundled engine and published CLI, the owner's existing `gh` sign-in
 * (read only) and GitHub. What is not: the queue's one job is seeded here, a script presses the
 * buttons, and the save dialog's answer is a folder of the run.
 *
 * Every saved file's SHA-256 is computed here, by another program than the one that saved it.
 * Memory is sampled for the application and for each engine process. `--offline` denies the
 * process tree the network (macOS sandbox); `--signed-out` gives it a home with no `gh` sign-in.
 * macOS only; on demand, never in CI.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createDispatchStore } from "@comforge/dispatch";

const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = flag(name);
  if (!v) throw new Error(`${name} is required`);
  return v;
};
const exe = realpathSync(String(process.argv[2]));
const repository = need("--repository");
const issue = Number(need("--issue"));
const pr = Number(need("--pr"));
const out = path.resolve(need("--out"));
const offline = process.argv.includes("--offline");
const signedOut = process.argv.includes("--signed-out");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
copyFileSync(need("--journey"), path.join(out, "journey.js"));
const root = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-studio-proof-")));
chmodSync(root, 0o700);
const repositoryId = Number(spawnSync("gh", ["api", `repos/${repository}`, "--jq", ".id"], { encoding: "utf8" }).stdout);
if (!repositoryId) throw new Error("the repository could not be read with gh");
const stateDirectory = path.join(root, "state");
const config = {
  schema: "comforge-dispatch-config/v1",
  enabled: false,
  stateDirectory,
  sources: [{ kind: "github-poll", repositories: ["proof"], pollIntervalSeconds: 3600, bootstrap: "record" }],
  repositories: { proof: { repository, repositoryId, checkout: realpathSync(need("--checkout")) } },
  agents: { default: "claude-code", allowed: ["claude-code"] },
};
const configFile = path.join(root, "dispatch.json");
writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
const store = createDispatchStore({ directory: stateDirectory, clock: () => Date.now() });
const candidate = { source: "github-poll", repository, repositoryId, kind: "initial", issue, ticket: `WIDGET-${issue}`, specDigest: "0".repeat(64) };
const { job } = (await store.record(candidate as never, { state: "awaiting_authorization", priority: 0 } as never)) as unknown as {
  job: { operationId: string; ledgerKey?: string };
};
const [recorded] = await store.list();
if (!recorded) throw new Error(`the queue record was not seeded: ${JSON.stringify(job)}`);
await store.update((recorded as unknown as { id?: string; operationId: string }).id ?? recorded.operationId, (j) => ({
  ...j,
  state: "completed",
  reason: null,
  pullRequest: pr,
  agent: "claude-code",
}));

const home = signedOut ? path.join(root, "home") : (process.env.HOME as string);
mkdirSync(home, { recursive: true });
const env = {
  HOME: home,
  USER: process.env.USER ?? "",
  PATH: process.env.PATH ?? "",
  TMPDIR: process.env.TMPDIR ?? "/tmp",
  LANG: "en_US.UTF-8",
  XDG_STATE_HOME: path.join(root, "xdg"),
  COMFORGE_DESKTOP_CONFIG: configFile,
  COMFORGE_STUDIO_PROOF: out,
};
const command = offline ? ["/usr/bin/sandbox-exec", "-p", "(version 1)(allow default)(deny network-outbound (remote ip))", exe] : [exe];
const child = spawn(command[0] as string, command.slice(1), { env, stdio: "ignore" });

// Resident memory, sampled: the application, and the engine processes it starts (one per lane,
// one per transfer), found as its descendants.
const peak = { application: 0, engines: {} as Record<string, number> };
const sample = setInterval(() => {
  const rows = spawnSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], { encoding: "utf8" })
    .stdout.split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m) => m !== null);
  const mine = new Set([child.pid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [, pid, ppid] of rows) if (mine.has(Number(ppid)) && !mine.has(Number(pid))) grew = Boolean(mine.add(Number(pid)));
  }
  for (const [, pid, , rss, comm] of rows) {
    if (!mine.has(Number(pid))) continue;
    if (/comforge-runtime/.test(String(comm))) peak.engines[String(pid)] = Math.max(peak.engines[String(pid)] ?? 0, Number(rss));
    else if (/comforge-desktop/.test(String(comm))) peak.application = Math.max(peak.application, Number(rss));
  }
}, 200);
const exit = await new Promise<number | null>((done) => {
  const late = setTimeout(() => child.kill(), 480_000);
  child.on("exit", (code) => {
    clearTimeout(late);
    done(code);
  });
});
clearInterval(sample);

const journey = existsSync(path.join(out, "journey.json")) ? JSON.parse(readFileSync(path.join(out, "journey.json"), "utf8") || "null") : null;
const saved = existsSync(path.join(out, "saved"))
  ? readdirSync(path.join(out, "saved")).map((name) => {
      const bytes = readFileSync(path.join(out, "saved", name));
      return { name, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    })
  : [];
const left = readdirSync(process.env.TMPDIR ?? "/tmp").filter((n) => n.startsWith(`comforge-studio-files-${child.pid}-`));
const mb = (kb: number) => Math.round(kb / 1024);
const report = {
  schema: "comforge-packaged-proof/v1",
  at: new Date().toISOString(),
  platform: `${process.platform}-${process.arch}`,
  os: spawnSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).stdout.trim(),
  mode: offline ? "offline" : signedOut ? "signed-out" : "online",
  repository,
  issue,
  pullRequest: pr,
  seeded: "the queue's one job; a script presses the buttons; the save dialog is answered with a folder of the run",
  exit,
  journey,
  saved,
  peakMemoryMB: {
    application: mb(peak.application),
    engines: Object.values(peak.engines)
      .map(mb)
      .sort((a, b) => b - a),
  },
  privateFilesLeft: left.length,
};
writeFileSync(path.join(out, "report.json"), `${JSON.stringify(report, null, 1)}\n`);
rmSync(root, { recursive: true, force: true });
process.stdout.write(
  `${JSON.stringify({ exit, done: journey?.done, failed: journey?.failed, steps: journey?.steps?.length, saved: saved.length, peak: report.peakMemoryMB, left: left.length })}\n`,
);
