/**
 * The desktop release's own checks and records. Every claim a release makes (its version, its
 * commit, what is in it, whether it is signed) is computed here from files and from what a
 * verification command reported, never typed in.
 *
 *   bun scripts/release.ts check                         the tag, the versions, the commit, the actor
 *   bun scripts/release.ts collect <target> <signing>    assets, checksums, SBOM, candidate record
 *   bun scripts/release.ts verify <directory>            every asset still matches its checksum
 *   bun scripts/release.ts notes <directory>             the release notes, from the candidate records
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const TAG_PREFIX = "desktop/v";
export const SIGNING = ["signed", "unsigned"] as const;
export type Signing = (typeof SIGNING)[number];
/** Targets a release may contain: the ones CI builds, tests and smoke-tests. */
export const TARGETS: Record<string, { os: string; notarized: boolean; bundles: Record<string, string> }> = {
  // macOS checks a developer signature and a notarization before it opens an application.
  "aarch64-apple-darwin": { os: "macOS (Apple silicon)", notarized: true, bundles: { dmg: ".dmg" } },
  // Linux packages carry no such signature: their integrity is the checksum.
  "x86_64-unknown-linux-gnu": { os: "Linux (x86-64)", notarized: false, bundles: { deb: ".deb", appimage: ".AppImage" } },
};

/** Whether a build is a preview: a target whose system expects a signature, built without one. */
export const isPreview = (target: string, signing: Signing): boolean => TARGETS[target]?.notarized === true && signing !== "signed";

const root = path.join(import.meta.dir, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The three places the application's version is written. They must agree. */
export function versions(files: { manifest: string; cargo: string; tauri: string }): Record<string, string> {
  return {
    "package.json": JSON.parse(files.manifest).version,
    "src-tauri/Cargo.toml": /^\[package\][^[]*?^version = "([^"]+)"/ms.exec(files.cargo)?.[1] ?? "",
    "src-tauri/tauri.conf.json": JSON.parse(files.tauri).version,
  };
}

export interface CheckInput {
  tag: string;
  versions: Record<string, string>;
  onMain: boolean;
  actor: string;
  owner: string;
}

/** Why a tag may not release, or the version it releases. Nothing is released on a doubt. */
export function check(input: CheckInput): { ok: true; version: string } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const version = input.tag.startsWith(TAG_PREFIX) ? input.tag.slice(TAG_PREFIX.length) : "";
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) problems.push(`the tag ${JSON.stringify(input.tag)} is not ${TAG_PREFIX}<major>.<minor>.<patch>`);
  for (const [file, found] of Object.entries(input.versions))
    if (found !== version) problems.push(`${file} says ${found || "nothing"}, the tag says ${version}`);
  if (!input.onMain) problems.push("the tagged commit is not on main: a release is built from a reviewed, merged commit");
  if (!input.owner || input.actor !== input.owner) problems.push(`the tag was pushed by ${input.actor || "an unknown actor"}, not by the repository owner`);
  return problems.length ? { ok: false, problems } : { ok: true, version };
}

export function assetName(version: string, target: string, signing: Signing, extension: string): string {
  // An unsigned macOS build says so in its file name: it can never be mistaken for a signed one.
  return `comforge-dispatcher-${version}-${target}${isPreview(target, signing) ? "-unsigned-preview" : ""}${extension}`;
}

/** Packages of a Cargo.lock, with the checksum the registry recorded for each. */
export function cargoPackages(lock: string): { name: string; version: string; checksum: string | null }[] {
  return lock
    .split("[[package]]")
    .slice(1)
    .map((block) => ({
      name: /^name = "([^"]+)"/m.exec(block)?.[1] ?? "",
      version: /^version = "([^"]+)"/m.exec(block)?.[1] ?? "",
      checksum: /^checksum = "([^"]+)"/m.exec(block)?.[1] ?? null,
    }))
    .filter((p) => p.name);
}

export interface Candidate {
  schema: "comforge-desktop-candidate/v1";
  version: string;
  commit: string;
  target: string;
  signing: Signing;
  engine: { runtime: string; packages: Record<string, string>; integrity: string };
  assets: { name: string; sha256: string; bytes: number }[];
}

export function notes(candidates: readonly Candidate[]): string {
  const first = candidates[0];
  if (!first) throw new Error("no candidate record");
  const unsigned = candidates.filter((c) => isPreview(c.target, c.signing));
  const signed = candidates.filter((c) => c.signing === "signed");
  const lines = [
    `Comforge Dispatcher Desktop ${first.version}, built from commit \`${first.commit}\`.`,
    "",
    unsigned.length === 0 && signed.length > 0
      ? "The macOS build is signed and notarized; both were verified before it was published."
      : unsigned.length === 0
        ? "This release has no macOS build."
        : `**Unsigned preview.** ${unsigned.map((c) => TARGETS[c.target]?.os ?? c.target).join(" and ")}: not signed and not notarized. The operating system will warn before it opens an unsigned application; that warning is correct. Verify the checksum below before you install.`,
    "",
    `Bundled engine: ${Object.entries(first.engine.packages)
      .filter(([name]) => name.startsWith("@comforge/"))
      .map(([name, version]) => `\`${name}\` ${version}`)
      .join(", ")}, run by ${first.engine.runtime}. The application verifies this engine against the digest built into it and refuses any other.`,
    "",
    "| File | Platform | Signing | SHA-256 |",
    "|---|---|---|---|",
    ...candidates.flatMap((c) =>
      c.assets.map(
        (a) =>
          `| \`${a.name}\` | ${TARGETS[c.target]?.os ?? c.target} | ${c.signing === "signed" ? "signed, notarized" : TARGETS[c.target]?.notarized ? "unsigned" : "not signed (verify the checksum)"} | \`${a.sha256}\` |`,
      ),
    ),
    "",
    "Linux packages carry no code signature: verify them by the checksum above.",
    "Windows is not supported: the dispatcher itself refuses it. macOS on Intel is not built or tested.",
    "Install, upgrade, uninstall and rollback: `docs/guides/dispatcher-desktop.md`. Each target's software bill of materials (`sbom-<target>.json`) is attached. No build provenance attestation is made yet: verify by checksum.",
  ];
  return `${lines.join("\n")}\n`;
}

function git(args: string[]): { ok: boolean; out: string } {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return { ok: r.status === 0, out: r.stdout.trim() };
}

function collect(target: string, signing: Signing): Candidate {
  const spec = TARGETS[target];
  if (!spec) throw new Error(`not a release target: ${target}`);
  const version = JSON.parse(read("package.json")).version as string;
  const out = path.join(root, "release-assets");
  mkdirSync(out, { recursive: true });
  const assets: Candidate["assets"] = [];
  for (const [bundle, extension] of Object.entries(spec.bundles)) {
    const dir = path.join(root, "src-tauri", "target", target, "release", "bundle", bundle);
    const found = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(extension)) : [];
    if (found.length !== 1) throw new Error(`expected one ${extension} in ${dir}, found ${found.length}`);
    const name = assetName(version, target, signing, extension);
    copyFileSync(path.join(dir, found[0] as string), path.join(out, name));
    const file = path.join(out, name);
    assets.push({ name, sha256: sha256(file), bytes: readFileSync(file).byteLength });
  }
  const integrityFile = path.join(root, "src-tauri", "resources", "engine", "integrity.json");
  const integrity = JSON.parse(readFileSync(integrityFile, "utf8"));
  const candidate: Candidate = {
    schema: "comforge-desktop-candidate/v1",
    version,
    commit: git(["rev-parse", "HEAD"]).out,
    target,
    signing,
    engine: { runtime: integrity.runtime, packages: integrity.packages, integrity: sha256(integrityFile) },
    assets,
  };
  const sbom = {
    schema: "comforge-desktop-sbom/v1",
    application: { name: "comforge-desktop", version, commit: candidate.commit, target },
    runtime: integrity.runtime,
    npm: Object.keys(integrity.files as Record<string, string>)
      .filter((f) => /^node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(f))
      .map((f) => {
        const manifest = JSON.parse(readFileSync(path.join(root, "src-tauri", "resources", "engine", f), "utf8"));
        return { name: manifest.name as string, version: manifest.version as string, license: (manifest.license as string | undefined) ?? null };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
    cargo: cargoPackages(read("src-tauri/Cargo.lock")),
  };
  writeFileSync(path.join(out, `sbom-${target}.json`), `${JSON.stringify(sbom, null, 1)}\n`);
  writeFileSync(path.join(out, `candidate-${target}.json`), `${JSON.stringify(candidate, null, 2)}\n`);
  writeFileSync(path.join(out, `SHA256SUMS-${target}.txt`), `${assets.map((a) => `${a.sha256}  ${a.name}`).join("\n")}\n`);
  return candidate;
}

function candidatesIn(dir: string): Candidate[] {
  return readdirSync(dir)
    .filter((f) => /^candidate-.+\.json$/.test(f))
    .sort()
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")) as Candidate);
}

/** Every asset a candidate names is there and is the bytes it recorded; one release, one commit. */
export function verify(dir: string): string[] {
  const problems: string[] = [];
  const candidates = candidatesIn(dir);
  if (candidates.length === 0) problems.push("no candidate record");
  for (const c of candidates)
    for (const asset of c.assets) {
      const file = path.join(dir, asset.name);
      if (!existsSync(file)) problems.push(`${asset.name} is missing`);
      else if (sha256(file) !== asset.sha256) problems.push(`${asset.name} does not match its recorded checksum`);
      if (asset.name.includes("unsigned") !== isPreview(c.target, c.signing)) problems.push(`${asset.name} is named against its signing state (${c.signing})`);
    }
  if (new Set(candidates.map((c) => `${c.version}@${c.commit}@${c.engine.integrity.length > 0}`)).size > 1)
    problems.push("the candidates are not one version of one commit");
  if (new Set(candidates.map((c) => JSON.stringify(c.engine.packages))).size > 1) problems.push("the candidates bundle different engine versions");
  return problems;
}

if (import.meta.main) {
  const [command, a, b] = process.argv.slice(2);
  if (command === "check") {
    const tag = process.env.GITHUB_REF_NAME ?? "";
    const result = check({
      tag,
      versions: versions({ manifest: read("package.json"), cargo: read("src-tauri/Cargo.toml"), tauri: read("src-tauri/tauri.conf.json") }),
      onMain: git(["merge-base", "--is-ancestor", "HEAD", "origin/main"]).ok,
      actor: process.env.GITHUB_ACTOR ?? "",
      owner: process.env.GITHUB_REPOSITORY_OWNER ?? "",
    });
    process.stdout.write(`${JSON.stringify({ tag, ...result }, null, 2)}\n`);
    if (!result.ok) process.exit(1);
    if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, `version=${result.version}\n`, { flag: "a" });
  } else if (command === "collect" && a && (SIGNING as readonly string[]).includes(b ?? "")) {
    process.stdout.write(`${JSON.stringify(collect(a, b as Signing), null, 2)}\n`);
  } else if (command === "verify" && a) {
    const problems = verify(a);
    process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, problems }, null, 2)}\n`);
    if (problems.length) process.exit(1);
  } else if (command === "notes" && a) {
    process.stdout.write(notes(candidatesIn(a)));
  } else {
    process.stderr.write("usage: release.ts check | collect <target> <signed|unsigned> | verify <dir> | notes <dir>\n");
    process.exit(2);
  }
}
