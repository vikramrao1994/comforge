/**
 * Update rehearsal: the real update path between two packaged builds, with a throwaway key.
 *
 *   bun scripts/update-rehearsal.ts [--out <file>] [--keep] [--from <apps/desktop of another tree>]
 *
 * With `--from`, the installed application is built from another source tree (an earlier
 * release's `apps/desktop`, as `git archive` exports it, with its dependencies installed) at its
 * own version, and the update offered is this tree at its own version: the real path from a
 * released version to this candidate. Without it, this tree is installed and the next patch
 * version is offered.
 *
 * The application's `--update-check` and `--update-install` run inside a task on Tauri's runtime,
 * the window's own execution context (where 0.1.3's check aborted): the rehearsal exercises that.
 *
 * It builds the current version and the next patch version as packaged applications, each
 * carrying a key pair made for this run, serves an update feed on this machine, and drives the
 * installed copy through `--update-check` and `--update-install` (the same check, verification
 * and installation the window uses). It then reports, case by case, what happened:
 *
 *   nothing newer · an older version offered · an update offered · a changed archive ·
 *   an archive signed with another key · a newer version number paired with an older signature ·
 *   a feed that is not a feed · no feed at all · a feed that names no release yet ·
 *   the dispatcher's profile lock held · the installation · the same version asked again
 *
 * After every case that must change nothing, the installed copy is still the old version with an
 * intact signature. After the installation it is the new version, its signature verifies, and the
 * profile's files are byte for byte what they were.
 *
 * Everything it makes is for the rehearsal only: the keys, the feed, the address (this machine,
 * plain HTTP, allowed by a test-only configuration overlay) and the next version number exist in a
 * temporary directory and are deleted afterwards. Nothing is published, nothing is pushed, and the
 * three version files it edits for the second build are restored, also when it fails. It proves
 * the mechanism; it says nothing about the owner's real key or the public feed. macOS (Apple
 * silicon) only; about ten minutes.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.join(import.meta.dir, "..");
const TARGET = "aarch64-apple-darwin";
if (process.platform !== "darwin" || process.arch !== "arm64") throw new Error("the update rehearsal runs on macOS (Apple silicon)");
const outFlag = process.argv.indexOf("--out");
const out = outFlag > 0 ? path.resolve(String(process.argv[outFlag + 1])) : null;
const keep = process.argv.includes("--keep");
const fromFlag = process.argv.indexOf("--from");
const from = fromFlag > 0 ? path.resolve(String(process.argv[fromFlag + 1])) : null;

// The real path: the application refuses to resolve its own executable through a symbolic link,
// and the system's temporary directory is reached through one.
const work = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-update-rehearsal-")));
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
const sh = (command: string, args: string[], env: Record<string, string> = {}, cwd = root) => {
  const r = spawnSync(command, args, { cwd, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${command} ${args.slice(0, 4).join(" ")} failed:\n${(r.stderr || r.stdout).split("\n").slice(-25).join("\n")}`);
  return r.stdout;
};

// The three version files a build reads; the second build needs the next version in them.
const VERSION_FILES = ["package.json", "src-tauri/Cargo.toml", "src-tauri/tauri.conf.json", "src-tauri/Cargo.lock"];
const saved = Object.fromEntries(VERSION_FILES.map((f) => [f, readFileSync(path.join(root, f), "utf8")]));
const restore = () => {
  for (const [f, text] of Object.entries(saved)) writeFileSync(path.join(root, f), text);
};
const own = JSON.parse(saved["package.json"] as string).version as string;
// Installed and offered: an earlier tree's version and this tree's, or this tree's and the next.
const current = from ? (JSON.parse(readFileSync(path.join(from, "package.json"), "utf8")).version as string) : own;
const [major, minor, patch] = current.split(".").map(Number) as [number, number, number];
const next = from ? own : `${major}.${minor}.${patch + 1}`;
// Newer than the offered version, whatever the distance between installed and offered (from
// 0.1.3, patch + 2 is the candidate itself, whose own signature is a genuine offer).
const later = (([a, b, c]) => `${a}.${b}.${(c ?? 0) + 1}`)(next.split(".").map(Number));
const older = `${major}.${minor}.${Math.max(0, patch - 1)}`;

/** A key pair for this run only: the private half never leaves the temporary directory. */
const key = (name: string) => {
  const file = path.join(work, name);
  sh("bunx", ["tauri", "signer", "generate", "--ci", "--password", "", "--write-keys", file]);
  return { private: readFileSync(file, "utf8").trim(), public: readFileSync(`${file}.pub`, "utf8").trim() };
};

const port = 20_000 + Math.floor(Math.random() * 20_000);
const bundleOf = (dir: string) => path.join(dir, "src-tauri", "target", TARGET, "release", "bundle", "macos");
const bundle = bundleOf(root);
const build = (signing: { private: string; public: string }, dir = root) => {
  const overlay = path.join(work, "overlay.json");
  writeFileSync(
    overlay,
    JSON.stringify({
      bundle: { createUpdaterArtifacts: true },
      // Test only: this machine, over plain HTTP. The committed configuration allows neither.
      plugins: {
        updater: {
          pubkey: signing.public,
          endpoints: [`http://127.0.0.1:${port}/feed.json`],
          dangerousInsecureTransportProtocol: true,
          requireSignedVersion: true,
        },
      },
    }),
  );
  // A bundle left by an earlier build (another name, another version, another key) must never
  // be taken for this one: the folder holds only what this build makes.
  rmSync(bundleOf(dir), { recursive: true, force: true });
  sh("bun", ["run", "engine:build", "--", "--target", TARGET], {}, dir);
  sh(
    "bunx",
    ["tauri", "build", "--target", TARGET, "--bundles", "app", "--config", overlay],
    { CI: "true", COMFORGE_DESKTOP_SIGNING: "adhoc", TAURI_SIGNING_PRIVATE_KEY: signing.private, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "" },
    dir,
  );
};

interface Report {
  ok: boolean;
  status: string;
  current: string;
  available: { version: string } | null;
  problem: { code: string; message: string } | null;
}
const results: Record<string, unknown> = {
  installed: current,
  offered: next,
  installedFrom: from ? "another tree" : "this tree",
  target: TARGET,
  cases: [] as unknown[],
};
let failed = false;
let server: ReturnType<typeof Bun.serve> | null = null;
let holder: ReturnType<typeof spawn> | null = null;

try {
  const owner = key("release-key");
  const stranger = key("other-key");

  // The installed application: this tree's version, or the earlier tree's.
  build(owner, from ?? root);
  // The bundle's name follows the product name (0.1.4: "Comforge Dispatcher", 0.1.5: "Comforge
  // Studio"); the installed copy keeps the name it was installed under, as a real one does.
  const builtName = readdirSync(bundleOf(from ?? root)).find((f) => f.endsWith(".app"));
  if (!builtName) throw new Error("the build made no application bundle");
  const installed = path.join(work, "Applications", builtName);
  mkdirSync(path.dirname(installed), { recursive: true });
  cpSync(path.join(bundleOf(from ?? root), builtName), installed, { recursive: true, verbatimSymlinks: true });
  const exe = path.join(installed, "Contents", "MacOS", "comforge-desktop");

  // The update: this tree at its own version (with --from), or the next patch version, built
  // the same way, with its signed archive.
  if (!from) {
    writeFileSync(path.join(root, "package.json"), (saved["package.json"] as string).replace(`"version": "${current}"`, `"version": "${next}"`));
    writeFileSync(
      path.join(root, "src-tauri/tauri.conf.json"),
      (saved["src-tauri/tauri.conf.json"] as string).replace(`"version": "${current}"`, `"version": "${next}"`),
    );
    writeFileSync(
      path.join(root, "src-tauri/Cargo.toml"),
      (saved["src-tauri/Cargo.toml"] as string).replace(`name = "comforge-desktop"\nversion = "${current}"`, `name = "comforge-desktop"\nversion = "${next}"`),
    );
    sh("cargo", ["update", "--offline", "--package", "comforge-desktop"], {}, path.join(root, "src-tauri"));
  }
  build(owner);
  const archiveName = readdirSync(bundle).find((f) => f.endsWith(".app.tar.gz"));
  if (!archiveName) throw new Error("the build made no update archive");
  const served = path.join(work, "served");
  mkdirSync(served);
  const archive = path.join(served, "update.app.tar.gz");
  cpSync(path.join(bundle, archiveName), archive);
  const signature = readFileSync(path.join(bundle, `${archiveName}.sig`), "utf8").trim();
  restore();

  // The same archive with one byte appended, cut off halfway, and signed by somebody else.
  const changed = path.join(served, "changed.app.tar.gz");
  writeFileSync(changed, Buffer.concat([readFileSync(archive), Buffer.from([0])]));
  const partial = path.join(served, "partial.app.tar.gz");
  writeFileSync(partial, readFileSync(archive).subarray(0, Math.floor(readFileSync(archive).byteLength / 2)));
  const foreign = path.join(served, "foreign.app.tar.gz");
  cpSync(archive, foreign);
  sh("bunx", ["tauri", "signer", "sign", "--private-key", stranger.private, "--password", "", "--app-version", next, foreign]);
  const foreignSignature = readFileSync(`${foreign}.sig`, "utf8").trim();

  let feed: { status: number; body: string } = { status: 404, body: "" };
  server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch(request) {
      const name = new URL(request.url).pathname.slice(1);
      if (name === "feed.json") return new Response(feed.body, { status: feed.status, headers: { "content-type": "application/json" } });
      const file = path.join(served, path.basename(name));
      return existsSync(file) ? new Response(Bun.file(file)) : new Response("not found", { status: 404 });
    },
  });
  const offer = (version: string, file: string, sig: string) => ({
    status: 200,
    body: JSON.stringify({
      version,
      notes: "Rehearsal notes.",
      pub_date: "2026-12-20T10:00:00Z",
      platforms: { "darwin-aarch64": { signature: sig, url: `http://127.0.0.1:${port}/${file}` } },
    }),
  });

  // A profile with files an update must not touch.
  const home = path.join(work, "home");
  const profile = path.join(home, "Library", "Application Support", "dev.comforge.dispatcher");
  mkdirSync(profile, { recursive: true });
  mkdirSync(path.join(home, ".config", "comforge"), { recursive: true });
  writeFileSync(path.join(profile, "preferences.json"), `${JSON.stringify({ closeBehavior: "tray", updateCheck: true, updateInstall: false })}\n`);
  writeFileSync(path.join(home, ".config", "comforge", "dispatch.json"), `${JSON.stringify({ schema: "comforge-dispatch-config/v1", enabled: false })}\n`);
  const kept = [path.join(profile, "preferences.json"), path.join(home, ".config", "comforge", "dispatch.json")];
  const keptBefore = kept.map(sha256);

  // The application is started without blocking this process: the feed it asks is served here.
  const application = async (flag: string) => {
    const child = Bun.spawn([exe, flag], { env: { HOME: home, PATH: "/usr/bin:/bin" }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    return { exit: await child.exited, stdout, stderr };
  };
  const ask = async (flag: "--update-check" | "--update-install"): Promise<{ exit: number | null; report: Report }> => {
    const r = await application(flag);
    try {
      return { exit: r.exit, report: JSON.parse(r.stdout.trim().split("\n").at(-1) ?? "{}") as Report };
    } catch {
      throw new Error(`${flag} printed no report:\n${r.stdout}\n${r.stderr}`);
    }
  };
  const state = async () => {
    const report = JSON.parse((await application("--self-check")).stdout.trim().split("\n").at(-1) ?? "{}") as {
      desktop?: string;
      verification?: string;
      ok?: boolean;
    };
    const signed = spawnSync("codesign", ["--verify", "--deep", "--strict", installed], { encoding: "utf8" }).status === 0;
    return { version: report.desktop, engine: report.verification, selfCheck: report.ok === true, signatureVerifies: signed };
  };
  const untouched = { version: current, engine: "verified", selfCheck: true, signatureVerifies: true };
  let said: string | null = null;
  const note = (name: string, expected: Record<string, unknown>, got: Record<string, unknown>) => {
    const ok = JSON.stringify(expected) === JSON.stringify(got);
    if (!ok) failed = true;
    // What the application said about a refusal, in its own words.
    (results.cases as unknown[]).push({ case: name, ok, ...(ok ? { result: got } : { expected, got }), ...(said ? { said } : {}) });
    console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
    said = null;
  };
  const outcome = async (pending: Promise<{ exit: number | null; report: Report }>) => {
    const r = await pending;
    said = r.report.problem?.message ?? null;
    return {
      exit: r.exit,
      status: r.report.status,
      available: r.report.available?.version ?? null,
      problem: r.report.problem?.code ?? null,
      application: await state(),
    };
  };
  const refused = (problem: string, status = "failed", available: string | null = null) => ({ exit: 1, status, available, problem, application: untouched });

  feed = offer(current, "update.app.tar.gz", signature);
  note(
    "the feed offers this version: nothing to do",
    { exit: 0, status: "current", available: null, problem: null, application: untouched },
    await outcome(ask("--update-install")),
  );

  feed = offer(older, "update.app.tar.gz", signature);
  note(
    "the feed offers an older version: never a downgrade",
    { exit: 0, status: "current", available: null, problem: null, application: untouched },
    await outcome(ask("--update-install")),
  );

  feed = offer(next, "update.app.tar.gz", signature);
  note(
    "an update is offered: a check reports it and installs nothing",
    { exit: 0, status: "available", available: next, problem: null, application: untouched },
    await outcome(ask("--update-check")),
  );

  feed = offer(next, "changed.app.tar.gz", signature);
  note("the archive was changed after signing: refused", refused("update-signature", "failed", next), await outcome(ask("--update-install")));

  feed = offer(next, "partial.app.tar.gz", signature);
  note("the download was cut off halfway: refused, nothing changes", refused("update-signature", "failed", next), await outcome(ask("--update-install")));

  feed = offer(next, "foreign.app.tar.gz", foreignSignature);
  note("the archive is signed with another key: refused", refused("update-signature", "failed", next), await outcome(ask("--update-install")));

  feed = offer(later, "update.app.tar.gz", signature);
  note(
    "a newer version number paired with another version's signature: refused",
    refused("update-signature", "failed", later),
    await outcome(ask("--update-install")),
  );

  feed = { status: 200, body: "<html>not a feed</html>" };
  note("the feed is not a feed: nothing changes", refused("update-unreachable"), await outcome(ask("--update-install")));

  feed = { status: 503, body: "" };
  note("the feed is unavailable: nothing changes", refused("update-unreachable"), await outcome(ask("--update-install")));

  // Before any release record carries a feed, the website serves this: a version nothing is older than.
  feed = { status: 200, body: JSON.stringify({ version: "0.0.0", notes: "", pub_date: "2026-12-20T10:00:00Z", platforms: {} }) };
  note(
    "the feed names no release yet: nothing to do, and not an error",
    { exit: 0, status: "current", available: null, problem: null, application: untouched },
    await outcome(ask("--update-check")),
  );

  // The dispatcher's profile lock, held by another process as a running dispatcher holds it.
  feed = offer(next, "update.app.tar.gz", signature);
  holder = spawn(
    "/usr/bin/python3",
    [
      "-c",
      "import fcntl,sys,time\nf=open(sys.argv[1],'a+')\nfcntl.flock(f,fcntl.LOCK_EX)\nprint('held',flush=True)\ntime.sleep(900)",
      path.join(profile, "profile.lock"),
    ],
    {
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  await new Promise((resolve) => holder?.stdout?.once("data", resolve));
  note(
    "the dispatcher is running on this profile: deferred, nothing changes",
    refused("update-deferred", "available", next),
    await outcome(ask("--update-install")),
  );
  holder.kill("SIGKILL");
  await new Promise((resolve) => holder?.once("exit", resolve));
  holder = null;

  // After the failures above, the same request with a good feed succeeds: a retry needs nothing else.
  const installedNow = { version: next, engine: "verified", selfCheck: true, signatureVerifies: true };
  note(
    "the update installs: the new version, an intact signature, a verified engine",
    { exit: 0, status: "installed", available: next, problem: null, application: installedNow },
    await outcome(ask("--update-install")),
  );
  // The product's name may have changed (0.1.5: Comforge Studio): the update replaces the bundle
  // where it is, keeps its identifier, and leaves no second application beside it.
  const plist = (key: string) =>
    spawnSync("/usr/bin/defaults", ["read", path.join(installed, "Contents", "Info.plist"), key], { encoding: "utf8" }).stdout.trim();
  note(
    "the update replaces the bundle in place: same path and identifier, the new name, no second application",
    {
      path: builtName,
      identifier: "dev.comforge.dispatcher",
      applications: 1,
      name: JSON.parse(readFileSync(path.join(root, "src-tauri", "tauri.conf.json"), "utf8")).productName,
    },
    {
      path: path.basename(installed),
      identifier: plist("CFBundleIdentifier"),
      applications: readdirSync(path.dirname(installed)).filter((f) => f.endsWith(".app")).length,
      name: plist("CFBundleName"),
    },
  );
  note(
    "the profile's files are byte for byte what they were",
    { unchanged: true },
    { unchanged: JSON.stringify(kept.map(sha256)) === JSON.stringify(keptBefore) },
  );
  note(
    "asked again, the new version has nothing to do",
    { exit: 0, status: "current", available: null, problem: null, application: installedNow },
    await outcome(ask("--update-install")),
  );

  results.archive = { bytes: readFileSync(archive).byteLength, sha256: sha256(archive) };
  results.note =
    "Throwaway keys, a feed on this machine over plain HTTP and a next version number made for this run. Nothing was published; this says nothing about the released key or the public feed.";
} catch (error) {
  failed = true;
  results.error = error instanceof Error ? error.message : String(error);
  console.error(results.error);
} finally {
  restore();
  holder?.kill("SIGKILL");
  server?.stop(true);
  if (!keep) rmSync(work, { recursive: true, force: true });
}
results.ok = !failed;
const text = `${JSON.stringify(results, null, 2)}\n`;
if (out) writeFileSync(out, text);
process.stdout.write(text);
process.exit(failed ? 1 : 0);
