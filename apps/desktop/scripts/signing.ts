/**
 * The code signature of the bundled JavaScript runtime on macOS (issue #223, PERF-1), and the check
 * that nothing else in the bundle was given what it was given.
 *
 * Bun compiles JavaScript to machine code only if its own signature carries `allow-jit` under the
 * hardened runtime. Tauri has one entitlements setting for every executable it signs, so using it
 * would give the application itself the same exception. The runtime is therefore signed here, before
 * the bundle is made, and Tauri places it as a file: it seals it and never signs it again
 * (`bundle.macOS.files`, src-tauri/tauri.macos.conf.json).
 *
 * The one entitlement is an exception to the hardened runtime: this process may map memory it both
 * writes and executes, through MAP_JIT. Unsigned executable memory, library validation, page
 * protection and DYLD variables stay as the system enforces them.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const RUNTIME = "Contents/MacOS/comforge-runtime";
export const JIT = "com.apple.security.cs.allow-jit";
/** Who signs the published Bun: the runtime is taken from there or not at all. */
export const BUN_TEAM = "7FRXF46ZSN";

/** What one Mach-O file of the bundle is signed with. */
export interface SignedCode {
  /** Relative to the bundle, `/`-separated. */
  path: string;
  entitlements: Record<string, unknown>;
  hardenedRuntime: boolean;
  team: string | null;
  /** The hash of what is signed: two files with one are the same code. */
  cdhash?: string;
}

/** `home`: another home directory, for the keychain list that belongs to it. */
const run = (command: string, args: string[], home?: string) => {
  const r = spawnSync(command, args, { encoding: "utf8", timeout: 120_000, ...(home ? { env: { ...process.env, HOME: home } } : {}) });
  return { ok: r.status === 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};
function must(what: string, command: string, args: string[], home?: string) {
  const r = run(command, args, home);
  // The arguments are not repeated: one of them can be a password.
  if (!r.ok) throw new Error(`${what}: ${r.stderr.trim().split("\n").slice(-3).join("\n")}`);
  return r.stdout;
}

/** Everything wrong with the signed code of a bundle, or nothing. Pure: tested as a table. */
export function entitlementProblems(code: readonly SignedCode[]): string[] {
  const problems: string[] = [];
  const runtime = code.find((c) => c.path === RUNTIME);
  if (!runtime) problems.push(`the bundle has no ${RUNTIME}`);
  for (const c of code) {
    const held = Object.keys(c.entitlements).sort();
    if (!c.hardenedRuntime) problems.push(`${c.path} is not signed with the hardened runtime`);
    if (runtime && c.team !== runtime.team) problems.push(`${c.path} is signed by another team than the runtime`);
    if (c !== runtime) {
      if (held.length > 0) problems.push(`${c.path} has entitlements it must not have: ${held.join(", ")}`);
      continue;
    }
    if (c.entitlements[JIT] !== true) problems.push(`${c.path} has no ${JIT}`);
    const extra = held.filter((k) => k !== JIT);
    if (extra.length > 0) problems.push(`${c.path} has entitlements it must not have: ${extra.join(", ")}`);
  }
  return problems;
}

/** Mach-O, thin or universal, in either byte order. */
const MAGIC = new Set(["feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe", "bebafeca", "cafebabf", "bfbafeca"]);
export function isMachO(file: string): boolean {
  const head = Buffer.alloc(4);
  const fd = openSync(file, "r");
  try {
    return readSync(fd, head, 0, 4, 0) === 4 && MAGIC.has(head.toString("hex"));
  } finally {
    closeSync(fd);
  }
}

export function entitlementsOf(file: string): Record<string, unknown> {
  const xml = must(`the entitlements of ${path.basename(file)} could not be read`, "codesign", ["-d", "--entitlements", "-", "--xml", file]);
  // Nothing is printed for code that has none.
  if (xml.trim() === "") return {};
  const r = spawnSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: xml, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`the entitlements of ${path.basename(file)} are not a property list`);
  return JSON.parse(r.stdout) as Record<string, unknown>;
}

function described(file: string): Pick<SignedCode, "hardenedRuntime" | "team" | "cdhash"> {
  const text = run("codesign", ["-dv", "--verbose=4", file]).stderr;
  const team = /^TeamIdentifier=(.+)$/m.exec(text)?.[1]?.trim();
  return {
    hardenedRuntime: (/flags=0x[0-9a-f]+\(([^)]*)\)/.exec(text)?.[1] ?? "").split(",").includes("runtime"),
    team: team && team !== "not set" ? team : null,
    cdhash: /^CDHash=([0-9a-f]+)$/m.exec(text)?.[1] ?? "",
  };
}

/** Every Mach-O file of a bundle with its signature: found by content, not by a list of names. */
export function signedCode(app: string): SignedCode[] {
  const found: SignedCode[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const stat = lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile() && stat.size >= 4 && isMachO(full))
        found.push({ path: path.relative(app, full).split(path.sep).join("/"), entitlements: entitlementsOf(full), ...described(full) });
    }
  };
  walk(app);
  return found;
}

/**
 * Whether the runtime really compiles: `bun:ffi` makes a callback only with the JIT. The
 * entitlement alone would say what is allowed, not what happens. False is always a fault. True proves the
 * entitlement only where macOS enforces it: a hosted runner may not (seen in CI), so a release rests on
 * `entitlementProblems`, and this comes on top.
 */
export function jitWorks(runtime: string): boolean {
  const code = 'const { JSCallback } = require("bun:ffi"); new JSCallback(() => 1, { returns: "i32", args: [] }).close(); console.log("jit");';
  const r = spawnSync(runtime, ["--no-env-file", "-e", code], {
    encoding: "utf8",
    timeout: 30_000,
    cwd: tmpdir(),
    env: { HOME: tmpdir(), PATH: "/usr/bin:/bin" },
  });
  return r.status === 0 && r.stdout.trim() === "jit";
}

/**
 * A keychain for this signature only, from the owner's certificate, as Tauri makes one for the rest
 * of the bundle. codesign finds a key only through the search list of its home directory, so both have
 * a home of their own here: the list of the account that builds is never changed.
 */
function withCertificate<T>(certificate: string, password: string, use: (keychain: string, identity: string, home: string) => T): T {
  const home = mkdtempSync(path.join(tmpdir(), "comforge-runtime-signing-"));
  const keychain = path.join(home, "signing.keychain-db");
  const secret = crypto.randomUUID();
  const security = (what: string, args: string[]) => must(what, "security", args, home);
  try {
    mkdirSync(path.join(home, "Library", "Preferences"), { recursive: true });
    const file = path.join(home, "certificate.p12");
    writeFileSync(file, Buffer.from(certificate, "base64"), { mode: 0o600 });
    security("the signing keychain could not be made", ["create-keychain", "-p", secret, keychain]);
    security("the signing keychain could not be opened", ["unlock-keychain", "-p", secret, keychain]);
    security("the certificate could not be imported", ["import", file, "-f", "pkcs12", "-P", password, "-T", "/usr/bin/codesign", "-k", keychain]);
    // In the keychain now: the file is not needed again.
    rmSync(file);
    security("the signing key could not be released to codesign", [
      "set-key-partition-list",
      "-S",
      "apple-tool:,apple:,codesign:",
      "-s",
      "-k",
      secret,
      keychain,
    ]);
    security("the signing keychain could not be listed", ["list-keychains", "-d", "user", "-s", keychain]);
    const listed = security("the certificate could not be read", ["find-identity", "-p", "codesigning", keychain]);
    const identities = new Set([...listed.matchAll(/^\s*\d+\) ([0-9A-F]{40}) "/gm)].map((m) => m[1] as string));
    if (identities.size !== 1) throw new Error(`the certificate holds ${identities.size} signing identities; one is needed`);
    return use(keychain, [...identities][0] as string, home);
  } finally {
    run("security", ["delete-keychain", keychain], home);
    rmSync(home, { recursive: true, force: true });
  }
}

export interface RuntimeSigning {
  /** The runtime as it was published and staged. */
  source: string;
  /** Where the signed copy goes: what the bundle takes. */
  target: string;
  entitlements: string;
  /** The owner's certificate, or null for the ad-hoc signature of a preview. */
  certificate: { data: string; password: string } | null;
  /** Apple's timestamp, which a notarization needs and the network gives. Off in tests only. */
  timestamp?: boolean;
}

/**
 * Signs a copy of the published runtime and refuses to hand it on unless it is exactly what was
 * meant. There is no way back to another signature: a failure here stops the build.
 */
export function signRuntime(o: RuntimeSigning): SignedCode & { source: string } {
  must("the staged runtime's own signature does not verify", "codesign", ["--verify", "--strict", o.source]);
  // The certificate Apple gave the publisher, not the team's name in the signature: anyone can write that.
  const publisher = `=anchor apple generic and certificate leaf[subject.OU] = "${BUN_TEAM}"`;
  must(`the staged runtime is not signed by Bun's publisher (${BUN_TEAM})`, "codesign", ["--verify", "--strict", "-R", publisher, o.source]);
  const source = createHash("sha256").update(readFileSync(o.source)).digest("hex");
  const wanted = JSON.parse(must("the entitlements file is not a property list", "plutil", ["-convert", "json", "-o", "-", o.entitlements])) as Record<
    string,
    unknown
  >;
  if (JSON.stringify(wanted) !== JSON.stringify({ [JIT]: true })) throw new Error(`the runtime's entitlements are exactly ${JIT}, nothing else`);
  rmSync(o.target, { force: true });
  copyFileSync(o.source, o.target);
  try {
    const sign = (identity: string, extra: string[], home?: string) =>
      must(
        "the runtime could not be signed",
        "codesign",
        ["--force", "--sign", identity, "--options", "runtime", "--entitlements", o.entitlements, ...extra, o.target],
        home,
      );
    const timestamp = o.timestamp === false ? "--timestamp=none" : "--timestamp";
    if (o.certificate)
      withCertificate(o.certificate.data, o.certificate.password, (keychain, identity, home) => sign(identity, [timestamp, "--keychain", keychain], home));
    else sign("-", []);
    must("the signed runtime does not verify", "codesign", ["--verify", "--strict", o.target]);
    const signed: SignedCode = { path: RUNTIME, entitlements: entitlementsOf(o.target), ...described(o.target) };
    const problems = entitlementProblems([signed]);
    if (problems.length > 0) throw new Error(problems.join("; "));
    if (o.certificate && !signed.team) throw new Error("the runtime was signed with a certificate that names no team");
    if (!jitWorks(o.target)) throw new Error("the signed runtime does not compile JavaScript: its JIT is off");
    return { ...signed, source };
  } catch (error) {
    // Nothing half right is left for the bundler to pick up.
    rmSync(o.target, { force: true });
    throw error;
  }
}
