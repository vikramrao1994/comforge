/**
 * Builds an engine for a repository's models from its sources, with the one compiler that this version was
 * tried with. It gives back what the owner may register, and registers nothing.
 *
 * It needs the compiler's archive, which it neither looks for nor downloads, and refuses any but the pinned
 * one. The compiler gets an empty environment and a home of its own, and uses the network once, for the
 * model checker that `package.lock` pins by commit and content. The sources are part of a candidate: build
 * them where there are no secrets.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ENGINE } from "./contracts.ts";
import { type ModelPack, readSources, sourceDigest } from "./models.ts";
import { type Registration, RegistrationSchema } from "./settings.ts";

/** The compiler's archives, from its own release page. */
export const COMPILER_ARCHIVES: Readonly<
  Record<string, { readonly name: string; readonly sha256: string }>
> = {
  "darwin-arm64": {
    name: "blood-0.0.25-macos-arm64.tar.gz",
    sha256: "d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566",
  },
  "linux-arm64": {
    name: "blood-0.0.25-linux-arm64.tar.gz",
    sha256: "68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249",
  },
  "linux-x64": {
    name: "blood-0.0.25-linux-x86_64.tar.gz",
    sha256: "0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84",
  },
};
export const COMPILER = `${ENGINE.id} ${ENGINE.compiler} (${ENGINE.commit.slice(0, 12)})`;

export type Built =
  | { readonly ok: true; readonly registration: Registration }
  | { readonly ok: false; readonly problem: string };

/** What a package says of itself, without its comments. */
const spoken = (text: string) => text.replace(/\/\/.*$/gm, "");

/** Only standard input and output, and only the pinned checker: the compiler holds it to both. */
export function packageProblem(manifest: string, lock: string): string | null {
  const caps = [...spoken(manifest).matchAll(/\bcaps\s*:\s*\[([^\]]*)\]/g)].map((m) =>
    m[1]?.trim(),
  );
  if (caps.length !== 1 || !/^\.Stdio\s*,?$/.test(caps[0] ?? ""))
    return "package.blood must ask for caps: [.Stdio] and nothing else";
  const said = spoken(lock.replace(/"https:\/\//g, '"'));
  const all = (key: string) =>
    [...said.matchAll(new RegExp(`\\b${key}\\s*:\\s*"([^"]*)"`, "g"))].map((m) => m[1]);
  if (all("commit").join() !== ENGINE.commit || all("hash").join() !== ENGINE.checker)
    return `package.lock must pin the model checker of ${COMPILER} and nothing else`;
  return null;
}

export function buildModelEngine(o: {
  readonly checkout: string;
  readonly pack: ModelPack;
  /** The compiler's archive. */
  readonly archive: string;
  /** Where the program goes: outside the repository. */
  readonly out: string;
  readonly platform?: string;
}): Built {
  const no = (problem: string): Built => ({ ok: false, problem });
  const platform = o.platform ?? `${process.platform}-${process.arch}`;
  const pinned = COMPILER_ARCHIVES[platform];
  if (!pinned) return no(`there is no pinned compiler for ${platform}`);
  const out = path.resolve(o.out);
  let folder: string;
  try {
    folder = realpathSync(path.dirname(out));
  } catch {
    return no(`the folder of ${out} does not exist`);
  }
  const from = path.relative(realpathSync(o.checkout), folder);
  if (from === "" || !(from === ".." || from.startsWith(`..${path.sep}`) || path.isAbsolute(from)))
    return no("the engine must go outside the repository that it judges");
  let archive: Buffer;
  let sources: ReturnType<typeof readSources>;
  try {
    archive = readFileSync(o.archive);
    sources = readSources(o.checkout, o.pack.engine.source);
  } catch (error) {
    return no((error as Error).message);
  }
  const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  if (digest(archive) !== pinned.sha256)
    return no(`the archive's SHA-256 is ${digest(archive)}, not ${pinned.sha256} (${pinned.name})`);
  const textOf = (name: string) =>
    Buffer.from(sources.find((f) => f.path === name)?.bytes ?? []).toString("utf8");
  const lock = textOf("package.lock");
  const wrong = packageProblem(textOf("package.blood"), lock);
  if (wrong) return no(wrong);

  const tmp = mkdtempSync(path.join(realpathSync(tmpdir()), "comforge-build-"));
  try {
    const at = (...p: string[]) => path.join(tmp, ...p);
    for (const d of ["tool", "home", "engine"]) mkdirSync(at(d), { mode: 0o700 });
    // From the bytes that were digested, not from the files again.
    writeFileSync(at("archive.tar.gz"), archive);
    for (const f of sources) {
      mkdirSync(path.dirname(at("engine", f.path)), { recursive: true });
      writeFileSync(at("engine", f.path), f.bytes);
    }
    const run = (program: string, args: string[], cwd: string) => {
      const r = spawnSync(program, args, {
        cwd,
        env: { HOME: at("home"), TMPDIR: tmp, PATH: `${at("tool")}:/usr/bin:/bin` },
        encoding: "utf8",
        timeout: 600_000,
        maxBuffer: 16 * 1024 * 1024,
      });
      if (r.status === 0) return null;
      const words = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(-2000);
      return `${path.basename(program)} ${args[0]} failed: ${words || (r.error?.message ?? r.signal)}`;
    };
    const failed =
      run("/usr/bin/tar", ["xzf", at("archive.tar.gz"), "-C", at("tool")], tmp) ??
      run(at("tool", "blood"), ["pkg", "fetch"], at("engine")) ??
      (readFileSync(at("engine", "package.lock"), "utf8") === lock
        ? null
        : "package.lock is not what the compiler makes of package.blood") ??
      run(
        at("tool", "blood"),
        ["build", o.pack.engine.main, "--frozen", "-o", at("out")],
        at("engine"),
      );
    if (failed) return no(failed);
    // In one step, so that nobody finds half of it.
    const partial = path.join(folder, `.${path.basename(out)}.${process.pid}`);
    copyFileSync(at("out"), partial);
    chmodSync(partial, 0o755);
    renameSync(partial, out);
    return {
      ok: true,
      registration: RegistrationSchema.parse({
        id: o.pack.engine.id,
        path: out,
        sha256: digest(readFileSync(at("out"))),
        source: sourceDigest(o.pack.engine.main, sources),
        compiler: COMPILER,
        namespaces: [o.pack.namespace],
      }),
    };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
