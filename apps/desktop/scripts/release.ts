/**
 * The desktop release's own checks and records. Every claim a release makes (its version, its
 * commit, what is in it, how it is signed, what its update feed says) is computed here from files
 * and from what a verification command reported, never typed in.
 *
 *   bun scripts/release.ts plan                          whether this commit releases, and which version
 *   bun scripts/release.ts collect <target> <signing>    assets, checksums, SBOM, candidate record
 *   bun scripts/release.ts inspect <target> <signing>    the distributed disk image, as a person installs it
 *   bun scripts/release.ts verify <directory>            every asset still matches its record
 *   bun scripts/release.ts notes <directory>             the release notes, from the records
 *   bun scripts/release.ts channel <directory>           stable or preview, and why (the release policy)
 *   bun scripts/release.ts record <directory>            the release record, with the update feed
 *   bun scripts/release.ts publication <directory> <existing.json>   what to upload to a draft, or why not
 *   bun scripts/release.ts confirm <directory>           after publication: the tag and the public downloads
 *
 * A release starts from a release intent (`release.json` beside this directory): the commit on
 * main that changes the intent releases the version it names, once CI passed for exactly that
 * commit. No other commit releases anything, and a version is released once (`plan`). The plan
 * runs only for a push to main or a retry by hand, so the code that decides is always code that
 * was reviewed and merged; it waits for the commit's CI gate before it says yes.
 *
 * Signing has three states, and a build is called only what was verified of it. `signed`: a
 * Developer ID signature and a notarization, both verified. `adhoc`: no identity; the bundle is
 * signed ad hoc so that its seal is intact (macOS on Apple silicon refuses a bundle without one as
 * damaged), and it is not notarized, so macOS still asks before it opens it. `unsigned`: no
 * signature at all (Linux packages).
 *
 * Updates are a second, separate trust: the update archive is signed with the owner's updater key,
 * and an installed application accepts only an archive that verifies against the public key built
 * into it. That key is not Apple's and says nothing about Apple's checks.
 *
 * The release policy, in one place (`channel`): each target has a support level and a signing
 * expectation. An asset's name and the notes say both, per platform. The release as a whole is a
 * pre-release ("preview") when a supported target whose system expects a signature was built
 * without a notarized one, or when it holds no supported target at all; otherwise it is stable. A
 * preview target (Linux, until its support is verified in use) never makes a release a preview by
 * itself, and is never presented as supported: its files and its row in the notes say "preview".
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { entitlementProblems, jitWorks, type SignedCode, signedCode } from "./signing.ts";

export const TAG_PREFIX = "desktop/v";
export const SIGNING = ["signed", "adhoc", "unsigned"] as const;
export type Signing = (typeof SIGNING)[number];
/** The marker `tauri.conf.json` holds until the owner commits the update verification key. */
export const UPDATER_KEY_MARKER = "COMFORGE-UPDATER-KEY-NOT-PROVISIONED";
/** The one feed installed applications ask. The website serves it from the committed record. */
export const FEED_URL = "https://comforge.dev/desktop/updates/preview.json";
/** Targets a release may contain: the ones CI builds, tests and smoke-tests. */
export const TARGETS: Record<
  string,
  {
    os: string;
    notarized: boolean;
    support: "supported" | "preview";
    bundles: Record<string, string>;
    update: { platform: string; bundle: string; extension: string } | null;
  }
> = {
  // macOS checks a developer signature and a notarization before it opens an application. The
  // application updates itself there, from an archive of the same signed bundle.
  "aarch64-apple-darwin": {
    os: "macOS (Apple silicon)",
    notarized: true,
    support: "supported",
    bundles: { dmg: ".dmg" },
    update: { platform: "darwin-aarch64", bundle: "macos", extension: ".app.tar.gz" },
  },
  // Linux packages carry no such signature: their integrity is the checksum. Built and
  // smoke-tested in CI under a virtual display; a preview until its support is verified in use.
  // A system package is updated by installing the newer package: no update entry.
  "x86_64-unknown-linux-gnu": { os: "Linux (x86-64)", notarized: false, support: "preview", bundles: { deb: ".deb", appimage: ".AppImage" }, update: null },
};

/** Whether a build is a preview: a target whose system expects a signature, built without a notarized one. */
export const isPreview = (target: string, signing: Signing): boolean => TARGETS[target]?.notarized === true && signing !== "signed";
/** The signing states a target's build may carry: no signature exists for Linux packages, and macOS gets at least a seal. */
export const signingAllowed = (target: string, signing: Signing): boolean => (TARGETS[target]?.notarized ? signing !== "unsigned" : signing === "unsigned");

const root = path.join(import.meta.dir, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** The places the application's version is written. They must agree. */
export function versions(files: { manifest: string; cargo: string; tauri: string; lock?: string }): Record<string, string> {
  const found: Record<string, string> = {
    "package.json": JSON.parse(files.manifest).version,
    "src-tauri/Cargo.toml": /^\[package\][^[]*?^version = "([^"]+)"/ms.exec(files.cargo)?.[1] ?? "",
    "src-tauri/tauri.conf.json": JSON.parse(files.tauri).version,
  };
  if (files.lock !== undefined) found["src-tauri/Cargo.lock"] = /^name = "comforge-desktop"\nversion = "([^"]+)"/m.exec(files.lock)?.[1] ?? "";
  return found;
}

/** The update verification key in a Tauri configuration, or why it is not one. */
export function updaterKey(tauri: string): { ok: true; key: string } | { ok: false; problem: string } {
  const updater = (JSON.parse(tauri) as { plugins?: { updater?: { pubkey?: unknown; endpoints?: unknown; requireSignedVersion?: unknown } } }).plugins?.updater;
  const key = updater?.pubkey;
  if (typeof key !== "string" || key === "" || key === UPDATER_KEY_MARKER)
    return {
      ok: false,
      problem:
        "the update verification key is not provisioned: the owner generates the key pair and commits the public key (docs/guides/dispatcher-desktop.md#release)",
    };
  const text = /^[A-Za-z0-9+/=]+$/.test(key) ? Buffer.from(key, "base64").toString("utf8") : "";
  if (!/^untrusted comment: minisign public key[^\n]*\n[A-Za-z0-9+/=]{40,}\s*$/.test(text))
    return { ok: false, problem: "the update verification key is not a minisign public key" };
  if (JSON.stringify(updater?.endpoints) !== JSON.stringify([FEED_URL])) return { ok: false, problem: `the update feed is not exactly ${FEED_URL}` };
  if (updater?.requireSignedVersion !== true)
    return { ok: false, problem: "requireSignedVersion is off: an update could be paired with another version's signature" };
  return { ok: true, key };
}

export interface Intent {
  schema: "comforge-desktop-release-intent/v1";
  version: string;
  /** One sentence for the release notes and the update prompt. */
  summary: string;
  /** What changed, one line each, for people who use the application. */
  changes: string[];
}

export function parseIntent(text: string | null): { ok: true; intent: Intent } | { ok: false; problem: string } {
  if (text === null) return { ok: false, problem: "there is no release intent (apps/desktop/release.json)" };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, problem: "the release intent is not JSON" };
  }
  const i = value as Partial<Intent>;
  if (i === null || typeof i !== "object" || i.schema !== "comforge-desktop-release-intent/v1")
    return { ok: false, problem: "the release intent has another schema" };
  if (typeof i.version !== "string" || !/^\d+\.\d+\.\d+$/.test(i.version))
    return { ok: false, problem: "the release intent's version is not <major>.<minor>.<patch>" };
  if (typeof i.summary !== "string" || i.summary.trim().length < 10 || i.summary.length > 300 || /[\r\n]/.test(i.summary))
    return { ok: false, problem: "the release intent needs a one-line summary" };
  if (
    !Array.isArray(i.changes) ||
    i.changes.length === 0 ||
    !i.changes.every((c) => typeof c === "string" && c.trim().length > 0 && c.length <= 300 && !/[\r\n]/.test(c))
  )
    return { ok: false, problem: "the release intent needs its changes, one line each" };
  if (Object.keys(i).some((k) => !["schema", "version", "summary", "changes"].includes(k)))
    return { ok: false, problem: "the release intent has a field this version does not know" };
  return { ok: true, intent: i as Intent };
}

/** Whether a changelog has a section for a version: `## <version>` on its own line. */
export const changelogHas = (changelog: string, version: string): boolean => changelog.split("\n").some((line) => line.trim() === `## ${version}`);

export interface PlanInput {
  /** `push` (a push to main that changed the intent) or `workflow_dispatch` (a retry by hand). */
  event: string;
  /** For `push`: the ref that was pushed. Only `refs/heads/main` releases. */
  ref: string;
  repository: string;
  /** The repository that releases. A fork or a copy releases nothing. */
  home: string;
  /** The commit to release: the one CI validated, or the one a retry names. */
  sha: string;
  /** What is checked out. */
  head: string;
  onMain: boolean;
  /**
   * The commit's `CI gate` check, read from GitHub: `success`, the conclusion it ended with
   * instead, or `pending` when it had not finished within the time the plan waits.
   */
  ciGate: string;
  intent: string | null;
  /** The first-parent commit of main that last changed the release intent. */
  intentCommit: string;
  versions: Record<string, string>;
  changelog: string;
  tauri: string;
  /** The version's tag, if it exists, and the commit it names. */
  tag: { commit: string } | null;
  /** Whether a published release exists for the tag. */
  published: boolean;
}

export type Plan =
  | { release: true; version: string; tag: string; sha: string }
  /** Nothing to do, and nothing is wrong. */
  | { release: false; reason: string }
  /** Something is wrong: the run fails and nothing is released. */
  | { release: false; problems: string[] };

/**
 * Whether a commit releases, and which version. Nothing is released on a doubt: a fork, another
 * branch or event, a CI gate that failed, was cancelled or did not finish, a commit that does not
 * carry the intent, a version that exists, a missing update key and disagreeing version fields
 * all end here.
 */
export function plan(input: PlanInput): Plan {
  const SHA = /^[0-9a-f]{40}$/;
  if (input.repository !== input.home) return { release: false, reason: `${input.repository || "this repository"} is not the repository that releases` };
  if (input.event !== "push" && input.event !== "workflow_dispatch") return { release: false, reason: `event ${input.event || "(none)"} never releases` };
  if (input.event === "push" && input.ref !== "refs/heads/main")
    return { release: false, reason: `a push to ${input.ref || "(no ref)"} never releases: only main does` };
  const parsed = parseIntent(input.intent);
  if (!parsed.ok) return input.event === "workflow_dispatch" ? { release: false, problems: [parsed.problem] } : { release: false, reason: parsed.problem };
  const { version } = parsed.intent;
  const tag = `${TAG_PREFIX}${version}`;
  if (!SHA.test(input.sha) || input.sha !== input.head) return { release: false, problems: ["the checkout is not the commit to release"] };
  // One intent, one commit: a later commit on main, or a retry that names another, releases nothing.
  if (input.intentCommit !== input.sha) {
    const reason = `this commit does not carry the release intent for ${version} (commit ${input.intentCommit.slice(0, 12) || "unknown"} does)`;
    return input.event === "workflow_dispatch"
      ? { release: false, problems: [`${reason}: a retry releases the intent's own commit`] }
      : { release: false, reason };
  }
  const problems: string[] = [];
  if (!input.onMain) problems.push("the commit is not on main: a release is built from a reviewed, merged commit");
  if (input.ciGate !== "success")
    problems.push(
      input.ciGate === "pending"
        ? "the commit's CI gate had not finished in time: when it has passed, run the workflow by hand with this commit"
        : `the commit's CI gate ended ${input.ciGate || "without a conclusion"}: nothing is released from a commit CI did not pass`,
    );
  for (const [file, found] of Object.entries(input.versions))
    if (found !== version) problems.push(`${file} says ${found || "nothing"}, the release intent says ${version}`);
  if (!changelogHas(input.changelog, version)) problems.push(`CHANGELOG.md has no section for ${version}`);
  const key = updaterKey(input.tauri);
  if (!key.ok) problems.push(key.problem);
  if (input.tag && input.tag.commit !== input.sha)
    problems.push(`${tag} already exists at commit ${input.tag.commit.slice(0, 12)}: a version is released once, from one commit`);
  if (problems.length) return { release: false, problems };
  if (input.tag && input.published) return { release: false, reason: `${tag} is already released from this commit` };
  return { release: true, version, tag, sha: input.sha };
}

/** What a file's name says about its signing and its platform's support. */
export function assetSuffix(target: string, signing: Signing): string {
  // A macOS build that is not notarized says so in its file name, and says which kind it is: it
  // can never be mistaken for a signed one. A preview target says so too: a file never looks more
  // supported than its platform is.
  if (isPreview(target, signing)) return signing === "adhoc" ? "-adhoc-preview" : "-unsigned-preview";
  return TARGETS[target]?.support === "preview" ? "-preview" : "";
}

export function assetName(version: string, target: string, signing: Signing, extension: string): string {
  return `comforge-dispatcher-${version}-${target}${assetSuffix(target, signing)}${extension}`;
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

interface Asset {
  name: string;
  sha256: string;
  bytes: number;
}

export interface Candidate {
  schema: "comforge-desktop-candidate/v1";
  version: string;
  commit: string;
  target: string;
  signing: Signing;
  engine: { runtime: string; packages: Record<string, string>; integrity: string };
  assets: Asset[];
  /** The signed update archive of this target's bundle, where the application updates itself. */
  update?: Asset & { signature: string };
}

/** What `codesign -dv --verbose=2` said about a bundle. */
export interface CodeSignature {
  identifier: string;
  kind: "adhoc" | "developer-id" | "other";
  team: string | null;
  /** The bundle's resources are sealed: without a seal Apple silicon calls the bundle damaged. */
  sealedFiles: number;
  infoPlistBound: boolean;
  hardenedRuntime: boolean;
}

export function parseCodesign(text: string): CodeSignature {
  const field = (name: string) => new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1]?.trim() ?? "";
  const authority = field("Authority");
  const team = field("TeamIdentifier");
  const flags = (/flags=0x[0-9a-f]+\(([^)]*)\)/.exec(text)?.[1] ?? "").split(",");
  return {
    identifier: field("Identifier"),
    kind: field("Signature") === "adhoc" || flags.includes("adhoc") ? "adhoc" : authority.startsWith("Developer ID Application:") ? "developer-id" : "other",
    team: team && team !== "not set" ? team : null,
    sealedFiles: Number(/^Sealed Resources version=\d+ rules=\d+ files=(\d+)$/m.exec(text)?.[1] ?? 0),
    infoPlistBound: /^Info\.plist entries=\d+$/m.test(text),
    hardenedRuntime: flags.includes("runtime"),
  };
}

/** Why a bundle's signature is not what its label says, or nothing. */
export function signatureProblems(signature: CodeSignature, signing: Signing, identifier: string): string[] {
  const problems: string[] = [];
  if (signature.identifier !== identifier) problems.push(`the bundle identifies as ${signature.identifier || "nothing"}, not ${identifier}`);
  if (signature.sealedFiles === 0) problems.push("the bundle's resources are not sealed: macOS would call it damaged");
  if (!signature.infoPlistBound) problems.push("the bundle's Info.plist is not bound to its signature");
  const expected = signing === "signed" ? "developer-id" : "adhoc";
  if (signature.kind !== expected) problems.push(`the build is labelled ${signing} but its signature is ${signature.kind}`);
  if (signing === "signed" && !signature.team) problems.push("a signed build names no team");
  return problems;
}

export interface InstallCheck {
  schema: "comforge-desktop-install-check/v1";
  target: string;
  signing: Signing;
  image: Asset;
  application: CodeSignature;
  runtime: CodeSignature;
  /** Every signed file of the bundle with its entitlements: the runtime's JIT and nothing else (issue #223). */
  code: SignedCode[];
  /** The installed runtime compiled JavaScript when it was asked to. */
  jit: boolean;
  /** The packaged application's own report, run from the copy taken out of the image. */
  selfCheck: { desktop: string; signing: string; verification: string; ok: boolean };
  /** The update archive unpacked: the same bundle, with the same intact signature. */
  updateArchive: { name: string; application: CodeSignature; code: SignedCode[] } | null;
}

/** What one platform's files are, in the notes' words. */
export function platformLabel(target: string, signing: Signing): string {
  const t = TARGETS[target];
  const signed =
    signing === "signed"
      ? "signed and notarized"
      : signing === "adhoc"
        ? "ad-hoc signed, not notarized (macOS asks before it opens it)"
        : t?.notarized
          ? "unsigned (the system warns before opening it)"
          : "no code signature (verify the checksum)";
  return `${t?.support === "preview" ? "preview" : "supported"}; ${signed}`;
}

/** The release policy: stable, or a pre-release with the reasons. */
export function channel(candidates: readonly Candidate[]): { channel: "stable" | "preview"; reasons: string[] } {
  const reasons: string[] = [];
  const supported = candidates.filter((c) => TARGETS[c.target]?.support === "supported");
  if (supported.length === 0) reasons.push("it holds no supported platform");
  for (const c of supported) if (isPreview(c.target, c.signing)) reasons.push(`${TARGETS[c.target]?.os ?? c.target} is not signed and notarized`);
  return { channel: reasons.length ? "preview" : "stable", reasons };
}

export function notes(candidates: readonly Candidate[], intent?: Intent): string {
  const first = candidates[0];
  if (!first) throw new Error("no candidate record");
  const unsigned = candidates.filter((c) => isPreview(c.target, c.signing));
  const signed = candidates.filter((c) => c.signing === "signed");
  const updating = candidates.filter((c) => c.update);
  const lines = [
    `Comforge Studio ${first.version} (formerly Comforge Dispatcher Desktop), built from commit \`${first.commit}\`.`,
    "",
    ...(intent ? [intent.summary, "", ...intent.changes.map((c) => `- ${c}`), ""] : []),
    unsigned.length === 0 && signed.length > 0
      ? "The macOS build is signed and notarized; both were verified before it was published."
      : unsigned.length === 0
        ? "This release has no macOS build."
        : unsigned.every((c) => c.signing === "adhoc")
          ? `**Developer preview, not notarized.** ${unsigned.map((c) => TARGETS[c.target]?.os ?? c.target).join(" and ")}: signed ad hoc, with no Apple Developer ID and no notarization, so Apple has not checked this build. macOS asks before it opens it the first time; that prompt is correct. Verify the checksum below first. A matching checksum shows the file is the one published here; it is not Apple's verdict on it. If macOS says the application is damaged, or warns of malware, do not open it: download it again, and report it if the checksum still matches.`
          : `**Unsigned preview.** ${unsigned.map((c) => TARGETS[c.target]?.os ?? c.target).join(" and ")}: not signed and not notarized. The operating system will warn before it opens an unsigned application; that warning is correct. Verify the checksum below before you install.`,
    "",
    `Bundled engine: ${Object.entries(first.engine.packages)
      .filter(([name]) => name.startsWith("@comforge/"))
      .map(([name, version]) => `\`${name}\` ${version}`)
      .join(", ")}, run by ${first.engine.runtime}. The application verifies this engine against the digest built into it and refuses any other.`,
    "",
    (() => {
      const c = channel(candidates);
      return c.channel === "stable"
        ? "**Release channel: stable.** Every supported platform's build is signed where its system expects a signature."
        : `**Release channel: preview** (a pre-release): ${c.reasons.join("; ")}.`;
    })(),
    "",
    "| File | Platform | Support and signing | SHA-256 |",
    "|---|---|---|---|",
    ...candidates.flatMap((c) =>
      c.assets.map((a) => `| \`${a.name}\` | ${TARGETS[c.target]?.os ?? c.target} | ${platformLabel(c.target, c.signing)} | \`${a.sha256}\` |`),
    ),
    "",
    ...(updating.length
      ? [
          `Updates: from this version on, the application on ${updating.map((c) => TARGETS[c.target]?.os ?? c.target).join(" and ")} checks for a newer version and installs it only if the update archive (\`.app.tar.gz\`, with its \`.sig\`) verifies against the key built into the application. That key is the project's own and is separate from Apple's code signing. A version older than this one has no updater: install this one by hand once.`,
          "",
        ]
      : []),
    "Linux packages carry no code signature: verify them by the checksum above. Linux is a preview platform: built, tested and smoke-tested in CI, not yet verified in use. It updates by installing the newer package.",
    "Windows is not supported: the dispatcher itself refuses it. macOS on Intel is not built or tested.",
    "Install, verify, update, uninstall and rollback: `docs/guides/dispatcher-desktop.md`. Each target's software bill of materials (`sbom-<target>.json`) is attached. No build provenance attestation is made yet: verify by checksum.",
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
  if (!signingAllowed(target, signing)) throw new Error(`${target} cannot be ${signing}`);
  const version = JSON.parse(read("package.json")).version as string;
  const out = path.join(root, "release-assets");
  mkdirSync(out, { recursive: true });
  const bundle = (kind: string) => path.join(root, "src-tauri", "target", target, "release", "bundle", kind);
  const one = (dir: string, extension: string) => {
    const found = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(extension)) : [];
    if (found.length !== 1) throw new Error(`expected one ${extension} in ${dir}, found ${found.length}`);
    return path.join(dir, found[0] as string);
  };
  const stage = (from: string, name: string): Asset => {
    const file = path.join(out, name);
    copyFileSync(from, file);
    return { name, sha256: sha256(file), bytes: readFileSync(file).byteLength };
  };
  const assets: Asset[] = [];
  for (const [kind, extension] of Object.entries(spec.bundles))
    assets.push(stage(one(bundle(kind), extension), assetName(version, target, signing, extension)));
  // The update archive and its signature, where this target updates itself. A release build
  // without them is not a release: an installed application could never move past it.
  let update: Candidate["update"];
  if (spec.update) {
    const archive = one(bundle(spec.update.bundle), spec.update.extension);
    const staged = stage(archive, assetName(version, target, signing, spec.update.extension));
    const signature = readFileSync(`${archive}.sig`, "utf8").trim();
    writeFileSync(path.join(out, `${staged.name}.sig`), `${signature}\n`);
    update = { ...staged, signature };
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
    ...(update ? { update } : {}),
  };
  const sbom = {
    schema: "comforge-desktop-sbom/v1",
    application: { name: "comforge-desktop", version, commit: candidate.commit, target },
    runtime: integrity.runtime,
    // The published runtime's own bytes, before this build signed its copy (macOS) or as shipped (Linux).
    runtimeSha256: sha256(path.join(root, "src-tauri", "binaries", `comforge-runtime-${target}`)),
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
  writeFileSync(path.join(out, `SHA256SUMS-${target}.txt`), `${[...assets, ...(update ? [update] : [])].map((a) => `${a.sha256}  ${a.name}`).join("\n")}\n`);
  return candidate;
}

const run = (command: string, args: string[], options: { env?: Record<string, string> } = {}) => {
  const r = spawnSync(command, args, { encoding: "utf8", env: options.env ?? process.env, timeout: 180_000 });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

/**
 * The distributed disk image, as a person installs it: mounted read-only, the application copied
 * out, its signature verified strictly and deeply, its bundled runtime's too, and its own
 * `--self-check` run from that copy. The update archive is unpacked and verified the same way.
 * macOS only; it records what it saw beside the candidate (`install-check-<target>.json`).
 */
function inspect(target: string, signing: Signing): InstallCheck {
  const spec = TARGETS[target];
  if (!spec?.bundles.dmg) throw new Error(`${target} has no disk image to inspect`);
  if (process.platform !== "darwin") throw new Error("a disk image is inspected on macOS");
  const out = path.join(root, "release-assets");
  const candidate = JSON.parse(readFileSync(path.join(out, `candidate-${target}.json`), "utf8")) as Candidate;
  const image = candidate.assets.find((a) => a.name.endsWith(".dmg"));
  if (!image || candidate.signing !== signing) throw new Error("the candidate record does not describe this build");
  const identifier = JSON.parse(read("src-tauri/tauri.conf.json")).identifier as string;
  const work = mkdtempSync(path.join(tmpdir(), "comforge-desktop-inspect-"));
  const fail = (what: string, detail = ""): never => {
    rmSync(work, { recursive: true, force: true });
    throw new Error(`${what}${detail ? `\n${detail}` : ""}`);
  };
  const verified = (app: string, what: string): CodeSignature => {
    const strict = run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", app]);
    if (!strict.ok) fail(`${what}: the signature does not verify`, strict.out);
    const signature = parseCodesign(run("codesign", ["-dv", "--verbose=2", app]).out);
    const problems = signatureProblems(signature, signing, identifier);
    if (problems.length) fail(`${what}: ${problems.join("; ")}`);
    return signature;
  };
  const mount = path.join(work, "image");
  mkdirSync(mount);
  const attached = run("hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", mount, path.join(out, image.name)]);
  if (!attached.ok) fail("the disk image does not mount", attached.out);
  const name = readdirSync(mount).find((f) => f.endsWith(".app"));
  const copied = name ? run("cp", ["-R", path.join(mount, name), path.join(work, name)]) : { ok: false, out: "no application in the image" };
  run("hdiutil", ["detach", mount]);
  if (!name || !copied.ok) fail("the application could not be copied out of the image", copied.out);
  const app = path.join(work, name as string);
  const application = verified(app, "the application in the disk image");
  const executable = JSON.parse(run("plutil", ["-convert", "json", "-o", "-", path.join(app, "Contents", "Info.plist")]).out).CFBundleExecutable as string;
  const sidecar = path.join(app, "Contents", "MacOS", "comforge-runtime");
  const sidecarOk = run("codesign", ["--verify", "--strict", "--verbose=2", sidecar]);
  if (!sidecarOk.ok) fail("the bundled runtime's signature does not verify", sidecarOk.out);
  const runtime = parseCodesign(run("codesign", ["-dv", "--verbose=2", sidecar]).out);
  if (runtime.kind !== application.kind || runtime.team !== application.team) fail("the bundled runtime is not signed as the application is");
  const scoped = (bundle: string, what: string): SignedCode[] => {
    const code = signedCode(bundle);
    const problems = entitlementProblems(code);
    if (problems.length) fail(`${what}: ${problems.join("; ")}`);
    return code;
  };
  const code = scoped(app, "the application in the disk image");
  const jit = jitWorks(sidecar);
  if (!jit) fail("the installed runtime does not compile JavaScript: its JIT is off");
  const home = path.join(work, "home");
  mkdirSync(home);
  const checked = run(path.join(app, "Contents", "MacOS", executable), ["--self-check"], { env: { HOME: home, PATH: "/usr/bin:/bin" } });
  let report: Record<string, unknown> = {};
  try {
    report = JSON.parse(checked.out.trim().split("\n").at(-1) ?? "{}");
  } catch {
    // An unparseable answer is a failed check.
  }
  const selfCheck = {
    desktop: String(report.desktop ?? ""),
    signing: String(report.signing ?? ""),
    verification: String(report.verification ?? ""),
    ok: report.ok === true,
  };
  if (!checked.ok || !selfCheck.ok || selfCheck.verification !== "verified") fail("the installed application's self-check did not pass", checked.out);
  if (selfCheck.signing !== signing || selfCheck.desktop !== candidate.version)
    fail(`the application says it is ${selfCheck.desktop} (${selfCheck.signing}), the record says ${candidate.version} (${signing})`);
  let updateArchive: InstallCheck["updateArchive"] = null;
  if (candidate.update) {
    const unpacked = path.join(work, "update");
    mkdirSync(unpacked);
    const extracted = run("tar", ["-xzf", path.join(out, candidate.update.name), "-C", unpacked]);
    const inside = readdirSync(unpacked).find((f) => f.endsWith(".app"));
    if (!extracted.ok || !inside) fail("the update archive does not unpack to an application", extracted.out);
    const updated = path.join(unpacked, inside as string);
    updateArchive = {
      name: candidate.update.name,
      application: verified(updated, "the application in the update archive"),
      code: scoped(updated, "the application in the update archive"),
    };
    if (JSON.stringify(updateArchive.code) !== JSON.stringify(code)) fail("the update archive and the disk image hold differently signed code");
  }
  rmSync(work, { recursive: true, force: true });
  const check: InstallCheck = {
    schema: "comforge-desktop-install-check/v1",
    target,
    signing,
    image,
    application,
    runtime,
    code,
    jit,
    selfCheck,
    updateArchive,
  };
  writeFileSync(path.join(out, `install-check-${target}.json`), `${JSON.stringify(check, null, 2)}\n`);
  return check;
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
  for (const c of candidates) {
    if (!signingAllowed(c.target, c.signing)) problems.push(`${c.target} cannot be ${c.signing}`);
    for (const asset of [...c.assets, ...(c.update ? [c.update] : [])]) {
      const file = path.join(dir, asset.name);
      if (!existsSync(file)) problems.push(`${asset.name} is missing`);
      else if (sha256(file) !== asset.sha256) problems.push(`${asset.name} does not match its recorded checksum`);
      if (!asset.name.includes(`-${c.target}${assetSuffix(c.target, c.signing)}.`))
        problems.push(`${asset.name} is named against its signing state (${c.signing})`);
    }
    // A target that updates itself ships its signed archive, or nothing is released.
    if (TARGETS[c.target]?.update && !c.update) problems.push(`${c.target} has no signed update archive`);
    if (c.update) {
      const sig = path.join(dir, `${c.update.name}.sig`);
      if (!c.update.signature) problems.push(`${c.update.name} has no signature`);
      else if (!existsSync(sig) || readFileSync(sig, "utf8").trim() !== c.update.signature) problems.push(`${c.update.name}.sig is not the recorded signature`);
    }
    // A macOS build is released only with the record of its installed-image check.
    if (TARGETS[c.target]?.bundles.dmg) {
      const file = path.join(dir, `install-check-${c.target}.json`);
      const check = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as InstallCheck) : null;
      const image = c.assets.find((a) => a.name.endsWith(".dmg"));
      if (!check) problems.push(`${c.target} has no installed-image check`);
      else if (check.signing !== c.signing || check.image.sha256 !== image?.sha256 || !check.selfCheck.ok || check.selfCheck.verification !== "verified")
        problems.push(`the installed-image check of ${c.target} is not of this build`);
      else if (Boolean(c.update) !== Boolean(check.updateArchive)) problems.push(`the installed-image check of ${c.target} did not cover the update archive`);
      else if (check.jit !== true) problems.push(`the installed runtime of ${c.target} was not seen to compile`);
      else
        for (const p of [check.code, ...(check.updateArchive ? [check.updateArchive.code] : [])].flatMap((code) => entitlementProblems(code ?? [])))
          problems.push(`${c.target}: ${p}`);
    }
  }
  if (new Set(candidates.map((c) => `${c.version}@${c.commit}@${c.engine.integrity.length > 0}`)).size > 1)
    problems.push("the candidates are not one version of one commit");
  if (new Set(candidates.map((c) => JSON.stringify(c.engine.packages))).size > 1) problems.push("the candidates bundle different engine versions");
  return problems;
}

/** The update feed of a release, in the updater's static format: supported, self-updating targets only. */
export function feed(candidates: readonly Candidate[], input: { repository: string; published: string; notes: string }) {
  const first = candidates[0];
  if (!first) throw new Error("no candidate record");
  const platforms: Record<string, { signature: string; url: string }> = {};
  for (const c of candidates) {
    const spec = TARGETS[c.target];
    if (!spec?.update || !c.update || spec.support !== "supported") continue;
    // The exact version's own file: never a "latest" address.
    platforms[spec.update.platform] = {
      signature: c.update.signature,
      url: `https://github.com/${input.repository}/releases/download/${TAG_PREFIX}${c.version}/${c.update.name}`,
    };
  }
  if (Object.keys(platforms).length === 0) return null;
  return { version: first.version, notes: input.notes, pub_date: input.published, platforms };
}

export interface ReleaseRecord {
  schema: "comforge-desktop-release/v1";
  version: string;
  tag: string;
  commit: string;
  channel: "stable" | "preview";
  /** The commit's own date: the record is the same whenever it is built. */
  published: string;
  summary: string;
  changes: string[];
  /** Each platform in the words of the release notes, so a reader of the record needs no table of targets. */
  platforms: { target: string; os: string; support: "supported" | "preview"; signing: Signing; label: string }[];
  candidates: Candidate[];
  installChecks: InstallCheck[];
  /** What installed applications are told, once this record is on main. Null: nothing updates to it. */
  feed: ReturnType<typeof feed>;
  /** Added later, by hand, when a published file turned out to be defective: it is then not offered. */
  defects?: { target: string; summary: string }[];
}

export function record(
  candidates: readonly Candidate[],
  installChecks: readonly InstallCheck[],
  intent: Intent,
  input: { repository: string; published: string },
): ReleaseRecord {
  const first = candidates[0];
  if (!first) throw new Error("no candidate record");
  if (first.version !== intent.version) throw new Error(`the candidates are ${first.version}, the release intent is ${intent.version}`);
  return {
    schema: "comforge-desktop-release/v1",
    version: first.version,
    tag: `${TAG_PREFIX}${first.version}`,
    commit: first.commit,
    channel: channel(candidates).channel,
    published: input.published,
    summary: intent.summary,
    changes: intent.changes,
    platforms: candidates.map((c) => ({
      target: c.target,
      os: TARGETS[c.target]?.os ?? c.target,
      support: TARGETS[c.target]?.support ?? "preview",
      signing: c.signing,
      label: platformLabel(c.target, c.signing),
    })),
    candidates: [...candidates],
    installChecks: [...installChecks],
    feed: feed(candidates, { ...input, notes: [intent.summary, ...intent.changes.map((c) => `- ${c}`)].join("\n") }),
  };
}

export interface ExistingRelease {
  isDraft: boolean;
  assets: { name: string; digest?: string | null }[];
}

/**
 * What to do with the release on GitHub, given what is there. A file that is already there with
 * the same bytes is not uploaded again; one with other bytes, or one this run does not have,
 * stops the run: published bytes are never replaced. A published release is finished.
 */
export function publication(
  local: readonly { name: string; sha256: string }[],
  existing: ExistingRelease | null,
): { action: "create" | "resume"; upload: string[] } | { action: "done" } | { action: "refuse"; problems: string[] } {
  if (!existing) return { action: "create", upload: local.map((f) => f.name) };
  const problems: string[] = [];
  const ours = new Map(local.map((f) => [f.name, f.sha256]));
  for (const asset of existing.assets) {
    const mine = ours.get(asset.name);
    if (mine === undefined) problems.push(`the release holds ${asset.name}, which this run did not build`);
    else if (asset.digest !== `sha256:${mine}`) problems.push(`the release holds other bytes for ${asset.name}`);
  }
  const missing = local.filter((f) => !existing.assets.some((a) => a.name === f.name)).map((f) => f.name);
  if (!existing.isDraft) {
    if (missing.length) problems.push(`the published release lacks ${missing.join(", ")}`);
    return problems.length ? { action: "refuse", problems } : { action: "done" };
  }
  return problems.length ? { action: "refuse", problems } : { action: "resume", upload: missing };
}

/** Every file of a release directory, as the release holds it. */
export const localFiles = (dir: string) =>
  readdirSync(dir)
    .sort()
    .map((name) => ({ name, sha256: sha256(path.join(dir, name)) }));

async function github(pathname: string): Promise<{ status: number; body: unknown }> {
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const token = process.env.GITHUB_TOKEN ?? "";
  const res = await fetch(`${api}${pathname}`, {
    headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json().catch(() => null) };
}

/**
 * After publication, as anyone sees it: no credential is sent. The tag names the planned commit,
 * and every public download is the bytes this run recorded. A download that is not there yet is
 * asked for again a few times; nothing is changed either way.
 */
async function confirm(dir: string, input: { repository: string; tag: string; sha: string }, attempts = 6): Promise<string[]> {
  const problems: string[] = [];
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const anonymous = (url: string) => fetch(url, { headers: { accept: "application/vnd.github+json" }, redirect: "follow" });
  const named = await anonymous(`${api}/repos/${input.repository}/git/ref/tags/${input.tag}`);
  if (named.status !== 200) problems.push(`the tag ${input.tag} could not be read without a credential (HTTP ${named.status})`);
  else {
    let object = ((await named.json()) as { object: { type: string; sha: string } }).object;
    // An annotated tag names a tag object, which names the commit.
    if (object.type === "tag")
      object = ((await (await anonymous(`${api}/repos/${input.repository}/git/tags/${object.sha}`)).json()) as { object: { type: string; sha: string } })
        .object;
    if (object.sha !== input.sha) problems.push(`the tag ${input.tag} names commit ${object.sha.slice(0, 12)}, not ${input.sha.slice(0, 12)}`);
  }
  for (const file of localFiles(dir)) {
    const url = `https://github.com/${input.repository}/releases/download/${input.tag}/${file.name}`;
    let found = "";
    for (let attempt = 0; attempt < attempts && found !== file.sha256; attempt += 1) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 5000));
      const res = await fetch(url, { redirect: "follow" });
      found = res.ok
        ? createHash("sha256")
            .update(Buffer.from(await res.arrayBuffer()))
            .digest("hex")
        : `HTTP ${res.status}`;
    }
    if (found !== file.sha256) problems.push(`${file.name}: the public download is ${found.startsWith("HTTP") ? found : "other bytes"}`);
  }
  return problems;
}

/**
 * The first-parent commit of a ref that last changed the release intent. The path is given
 * absolute: git reads a relative pathspec from its working directory, which is `apps/desktop`
 * here, not the repository root (desktop 0.1.1's first release run found nothing for that reason).
 */
export const intentCommit = (ref: string): string => git(["log", "-1", "--first-parent", "--format=%H", ref, "--", path.join(root, "release.json")]).out;

/** The conclusion of a commit's `CI gate` check, or `pending` while it has none. */
async function ciGate(repository: string, sha: string): Promise<string> {
  const checks = await github(`/repos/${repository}/commits/${sha}/check-runs?check_name=${encodeURIComponent("CI gate")}&per_page=100`);
  if (checks.status !== 200) return "pending";
  const runs = (checks.body as { check_runs?: { status: string; conclusion: string | null }[] }).check_runs ?? [];
  if (runs.some((r) => r.conclusion === "success")) return "success";
  // A run still in progress may yet succeed; only finished runs decide.
  if (runs.length === 0 || runs.some((r) => r.status !== "completed")) return "pending";
  return runs[0]?.conclusion ?? "pending";
}

/** What `plan` needs to know, read from the checkout and from GitHub with a read-only token. */
async function planInput(): Promise<PlanInput> {
  const env = process.env;
  const repository = env.GITHUB_REPOSITORY ?? "";
  const sha = env.RELEASE_SHA ?? "";
  const intentText = existsSync(path.join(root, "release.json")) ? read("release.json") : null;
  const parsed = parseIntent(intentText);
  const tagName = parsed.ok ? `${TAG_PREFIX}${parsed.intent.version}` : "";
  let tag: PlanInput["tag"] = null;
  let published = false;
  if (repository && /^[0-9a-f]{40}$/.test(sha)) {
    if (tagName) {
      const ref = await github(`/repos/${repository}/git/ref/tags/${tagName}`);
      if (ref.status === 200) {
        let object = (ref.body as { object: { type: string; sha: string } }).object;
        // An annotated tag names a tag object, which names the commit.
        if (object.type === "tag")
          object = ((await github(`/repos/${repository}/git/tags/${object.sha}`)).body as { object: { type: string; sha: string } }).object;
        tag = { commit: object.sha };
      } else if (ref.status !== 404) throw new Error(`the tag ${tagName} could not be read (HTTP ${ref.status})`);
      const release = await github(`/repos/${repository}/releases/tags/${tagName}`);
      if (release.status === 200) published = (release.body as { draft?: boolean }).draft === false;
      else if (release.status !== 404) throw new Error(`the release ${tagName} could not be read (HTTP ${release.status})`);
    }
  }
  return {
    event: env.GITHUB_EVENT_NAME ?? "",
    ref: env.GITHUB_REF ?? "",
    repository,
    home: env.RELEASE_HOME ?? "",
    sha,
    head: git(["rev-parse", "HEAD"]).out,
    onMain: git(["merge-base", "--is-ancestor", "HEAD", "origin/main"]).ok,
    // Decided by the caller: everything else is checked first, so a commit that would not release
    // anyway never waits for CI.
    ciGate: "success",
    intent: intentText,
    intentCommit: intentCommit("origin/main"),
    versions: versions({
      manifest: read("package.json"),
      cargo: read("src-tauri/Cargo.toml"),
      tauri: read("src-tauri/tauri.conf.json"),
      lock: read("src-tauri/Cargo.lock"),
    }),
    changelog: existsSync(path.join(root, "CHANGELOG.md")) ? read("CHANGELOG.md") : "",
    tauri: read("src-tauri/tauri.conf.json"),
    tag,
    published,
  };
}

if (import.meta.main) {
  const [command, a, b] = process.argv.slice(2);
  const output = (lines: Record<string, string>) => {
    if (process.env.GITHUB_OUTPUT)
      writeFileSync(
        process.env.GITHUB_OUTPUT,
        Object.entries(lines)
          .map(([k, v]) => `${k}=${v}\n`)
          .join(""),
        { flag: "a" },
      );
  };
  const intentOf = () => {
    const parsed = parseIntent(existsSync(path.join(root, "release.json")) ? read("release.json") : null);
    if (!parsed.ok) throw new Error(parsed.problem);
    return parsed.intent;
  };
  if (command === "plan") {
    const input = await planInput();
    // Only a commit that would release waits for its CI gate: up to RELEASE_CI_WAIT_MINUTES.
    if (plan(input).release) {
      const deadline = Date.now() + Math.max(0, Number(process.env.RELEASE_CI_WAIT_MINUTES ?? "0")) * 60_000;
      input.ciGate = await ciGate(input.repository, input.sha);
      while (input.ciGate === "pending" && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 30_000));
        input.ciGate = await ciGate(input.repository, input.sha);
      }
      process.stdout.write(`CI gate for ${input.sha.slice(0, 12)}: ${input.ciGate}\n`);
    }
    const decided = plan(input);
    process.stdout.write(`${JSON.stringify(decided, null, 2)}\n`);
    if ("problems" in decided) process.exit(1);
    output(decided.release ? { release: "true", version: decided.version, tag: decided.tag, sha: decided.sha } : { release: "false" });
  } else if (command === "collect" && a && (SIGNING as readonly string[]).includes(b ?? "")) {
    process.stdout.write(`${JSON.stringify(collect(a, b as Signing), null, 2)}\n`);
  } else if (command === "inspect" && a && (SIGNING as readonly string[]).includes(b ?? "")) {
    process.stdout.write(`${JSON.stringify(inspect(a, b as Signing), null, 2)}\n`);
  } else if (command === "verify" && a) {
    const problems = verify(a);
    process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, problems }, null, 2)}\n`);
    if (problems.length) process.exit(1);
  } else if (command === "notes" && a) {
    process.stdout.write(notes(candidatesIn(a), intentOf()));
  } else if (command === "channel" && a) {
    const decided = channel(candidatesIn(a));
    process.stdout.write(`${JSON.stringify(decided, null, 2)}\n`);
    output({ channel: decided.channel });
  } else if (command === "record" && a) {
    const checks = readdirSync(a)
      .filter((f) => /^install-check-.+\.json$/.test(f))
      .sort()
      .map((f) => JSON.parse(readFileSync(path.join(a, f), "utf8")) as InstallCheck);
    const made = record(candidatesIn(a), checks, intentOf(), {
      repository: process.env.GITHUB_REPOSITORY ?? "",
      published: git(["show", "-s", "--format=%cI", "HEAD"]).out,
    });
    writeFileSync(path.join(a, `desktop-release-${made.version}.json`), `${JSON.stringify(made, null, 2)}\n`);
    process.stdout.write(
      `${JSON.stringify({ version: made.version, channel: made.channel, feed: made.feed ? Object.keys(made.feed.platforms) : null }, null, 2)}\n`,
    );
  } else if (command === "publication" && a && b) {
    const existing = JSON.parse(readFileSync(b, "utf8")) as ExistingRelease | null;
    const decided = publication(localFiles(a), existing);
    process.stdout.write(`${JSON.stringify(decided, null, 2)}\n`);
    if (decided.action === "refuse") process.exit(1);
    // `complete`: the read-back before publication. Anything still to upload is a failure.
    if (process.argv[5] === "complete") {
      if (decided.action === "create" || ("upload" in decided && decided.upload.length > 0)) {
        process.stderr.write("the staged release does not hold every file of this run\n");
        process.exit(1);
      }
    } else output({ action: decided.action, upload: "upload" in decided ? decided.upload.join(" ") : "" });
  } else if (command === "confirm" && a) {
    const problems = await confirm(a, { repository: process.env.GITHUB_REPOSITORY ?? "", tag: process.env.TAG ?? "", sha: process.env.SHA ?? "" });
    process.stdout.write(`${JSON.stringify({ ok: problems.length === 0, problems }, null, 2)}\n`);
    if (problems.length) process.exit(1);
  } else {
    process.stderr.write(
      "usage: release.ts plan | collect <target> <signed|adhoc|unsigned> | inspect <target> <signing> | verify <dir> | notes <dir> | channel <dir> | record <dir> | publication <dir> <existing.json> [complete] | confirm <dir>\n",
    );
    process.exit(2);
  }
}
