import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  assetName,
  type Candidate,
  cargoPackages,
  changelogHas,
  channel,
  FEED_URL,
  feed,
  type InstallCheck,
  type Intent,
  intentCommit,
  localFiles,
  notes,
  type PlanInput,
  parseCodesign,
  parseIntent,
  plan,
  platformLabel,
  publication,
  record,
  signatureProblems,
  signingAllowed,
  TARGETS,
  UPDATER_KEY_MARKER,
  updaterKey,
  verify,
  versions,
} from "./release.ts";
import { JIT, RUNTIME, type SignedCode } from "./signing.ts";

/** The signed code of a good bundle: the runtime may compile, the application has nothing. */
const SCOPED: SignedCode[] = [
  { path: "Contents/MacOS/comforge-desktop", entitlements: {}, hardenedRuntime: true, team: null },
  { path: RUNTIME, entitlements: { [JIT]: true }, hardenedRuntime: true, team: null },
];
const root = path.join(import.meta.dir, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const current = () =>
  versions({
    manifest: read("package.json"),
    cargo: read("src-tauri/Cargo.toml"),
    tauri: read("src-tauri/tauri.conf.json"),
    lock: read("src-tauri/Cargo.lock"),
  });
const VERSION = Object.values(current())[0] as string;
const SHA = "c".repeat(40);
const OTHER = "d".repeat(40);
// A key of the right shape, made of filler: it verifies nothing and is no one's key.
const TEST_KEY = Buffer.from(`untrusted comment: minisign public key: 0000000000000000\n${"A".repeat(56)}\n`).toString("base64");
const provisioned = (over: Record<string, unknown> = {}) => {
  const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
  conf.plugins.updater = { ...conf.plugins.updater, pubkey: TEST_KEY, ...over };
  return JSON.stringify(conf);
};

describe("the application's own records agree", () => {
  test("the version is written in four places, and they agree", () => {
    const found = current();
    expect(Object.keys(found).sort()).toEqual(["package.json", "src-tauri/Cargo.lock", "src-tauri/Cargo.toml", "src-tauri/tauri.conf.json"]);
    expect(new Set(Object.values(found)).size).toBe(1);
    expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("the committed release intent names that version, and the changelog has its section", () => {
    const parsed = parseIntent(read("release.json"));
    if (!parsed.ok) throw new Error(parsed.problem);
    expect(parsed.intent.version).toBe(VERSION);
    expect(changelogHas(read("CHANGELOG.md"), VERSION)).toBe(true);
    expect(changelogHas(read("CHANGELOG.md"), "9.9.9")).toBe(false);
    expect(changelogHas(`intro\n## ${VERSION} (draft)\n`, VERSION)).toBe(false);
  });

  test("the committed configuration asks one feed, requires the signed version, and holds a marker until the owner commits the key", () => {
    const conf = JSON.parse(read("src-tauri/tauri.conf.json"));
    expect(conf.plugins.updater.endpoints).toEqual([FEED_URL]);
    expect(conf.plugins.updater.requireSignedVersion).toBe(true);
    expect(Object.keys(conf.plugins.updater).filter((k) => /dangerous|allowDowngrades/i.test(k))).toEqual([]);
    // Updater artifacts are a release overlay: an ordinary build needs no signing key.
    expect(conf.bundle.createUpdaterArtifacts).toBeUndefined();
    expect(JSON.parse(read("src-tauri/tauri.release.conf.json"))).toEqual({ bundle: { createUpdaterArtifacts: true } });
    // macOS: an ad-hoc identity, so the bundle is sealed even without an Apple identity.
    expect(conf.bundle.macOS.signingIdentity).toBe("-");
    const key = updaterKey(read("src-tauri/tauri.conf.json"));
    if (conf.plugins.updater.pubkey === UPDATER_KEY_MARKER) expect(key).toMatchObject({ ok: false });
    else expect(key).toMatchObject({ ok: true });
  });

  test("an update verification key is a minisign public key, with exactly the one feed and the signed version required", () => {
    expect(updaterKey(provisioned())).toEqual({ ok: true, key: TEST_KEY });
    const refused = (conf: string) => {
      const r = updaterKey(conf);
      if (r.ok) throw new Error("expected a refusal");
      return r.problem;
    };
    expect(refused(provisioned({ pubkey: UPDATER_KEY_MARKER }))).toContain("not provisioned");
    expect(refused(provisioned({ pubkey: "" }))).toContain("not provisioned");
    expect(refused(provisioned({ pubkey: "not a key" }))).toContain("not a minisign public key");
    expect(refused(provisioned({ pubkey: Buffer.from("untrusted comment: minisign secret key\nAAAA").toString("base64") }))).toContain(
      "not a minisign public key",
    );
    expect(refused(provisioned({ endpoints: [FEED_URL, "https://example.com/feed.json"] }))).toContain("not exactly");
    expect(refused(provisioned({ endpoints: ["http://comforge.dev/desktop/updates/preview.json"] }))).toContain("not exactly");
    expect(refused(provisioned({ requireSignedVersion: false }))).toContain("requireSignedVersion");
    expect(refused(JSON.stringify({ version: VERSION }))).toContain("not provisioned");
  });

  test("the release targets are the ones the dispatcher supports, and only macOS updates itself", () => {
    expect(Object.keys(TARGETS).sort()).toEqual(["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"]);
    expect(Object.keys(TARGETS).some((t) => t.includes("windows"))).toBe(false);
    expect(TARGETS["aarch64-apple-darwin"]?.update?.platform).toBe("darwin-aarch64");
    expect(TARGETS["x86_64-unknown-linux-gnu"]?.update).toBeNull();
  });
});

describe("the commit that carries the intent", () => {
  test("is found from this script's own directory, as the release workflow runs it", () => {
    const found = intentCommit("HEAD");
    expect(found).toMatch(/^[0-9a-f]{40}$/);
    // It is a commit that changed release.json.
    const changed = spawnSync("git", ["show", "--name-only", "--format=", "-m", "--first-parent", found], { cwd: root, encoding: "utf8" }).stdout;
    expect(changed).toContain("apps/desktop/release.json");
    expect(intentCommit("no-such-ref")).toBe("");
  });
});

describe("a release intent", () => {
  const intent = { schema: "comforge-desktop-release-intent/v1", version: "0.1.1", summary: "Fixes the macOS disk image.", changes: ["The bundle is sealed."] };
  test("is one version, a one-line summary and one line per change", () => {
    expect(parseIntent(JSON.stringify(intent))).toEqual({ ok: true, intent: intent as Intent });
    const refused = (over: Record<string, unknown> | string | null) => {
      const r = parseIntent(over === null || typeof over === "string" ? over : JSON.stringify({ ...intent, ...over }));
      if (r.ok) throw new Error("expected a refusal");
      return r.problem;
    };
    expect(refused(null)).toContain("no release intent");
    expect(refused("{")).toContain("not JSON");
    expect(refused("null")).toContain("another schema");
    expect(refused({ schema: "comforge-release-intent/v1" })).toContain("another schema");
    for (const version of ["0.1", "v0.1.1", "0.1.1-rc.1", "latest", 11]) expect(refused({ version })).toContain("not <major>.<minor>.<patch>");
    expect(refused({ summary: "short" })).toContain("one-line summary");
    expect(refused({ summary: "two\nlines of summary" })).toContain("one-line summary");
    expect(refused({ changes: [] })).toContain("its changes");
    expect(refused({ changes: ["one", "two\nthree"] })).toContain("its changes");
    expect(refused({ sha: SHA })).toContain("does not know");
  });
});

describe("what may be released", () => {
  const good = (over: Partial<PlanInput> = {}): PlanInput => ({
    event: "push",
    ref: "refs/heads/main",
    repository: "owner/comforge",
    home: "owner/comforge",
    sha: SHA,
    head: SHA,
    onMain: true,
    ciGate: "success",
    intent: read("release.json"),
    intentCommit: SHA,
    versions: current(),
    changelog: read("CHANGELOG.md"),
    tauri: provisioned(),
    tag: null,
    published: false,
    ...over,
  });
  const quiet = (over: Partial<PlanInput>) => {
    const r = plan(good(over));
    if (r.release || "problems" in r) throw new Error(`expected a quiet no: ${JSON.stringify(r)}`);
    return r.reason;
  };
  const refused = (over: Partial<PlanInput>) => {
    const r = plan(good(over));
    if (r.release || !("problems" in r)) throw new Error(`expected a refusal: ${JSON.stringify(r)}`);
    return r.problems.join("\n");
  };

  test("the commit on main that carries the intent releases its version, once CI passed for it", () => {
    expect(plan(good())).toEqual({ release: true, version: VERSION, tag: `desktop/v${VERSION}`, sha: SHA });
    // A retry by hand releases the same commit under the same conditions.
    expect(plan(good({ event: "workflow_dispatch", ref: "" }))).toEqual({ release: true, version: VERSION, tag: `desktop/v${VERSION}`, sha: SHA });
    // A draft left by an earlier attempt of this commit does not stop the retry: the tag does not exist yet.
    expect(plan(good({ tag: { commit: SHA }, published: false })).release).toBe(true);
  });

  test("nothing is released from a fork, another branch, a tag or another event", () => {
    expect(quiet({ repository: "someone/comforge" })).toContain("not the repository that releases");
    expect(quiet({ repository: "" })).toContain("not the repository that releases");
    for (const ref of ["refs/heads/feature", "refs/tags/desktop/v9.9.9", "refs/pull/7/merge", ""])
      expect([ref, quiet({ ref })]).toEqual([ref, expect.stringContaining("only main does")]);
    // Events that run a pull request's or a fork's code, or run with nobody asking, never release.
    for (const event of ["pull_request", "pull_request_target", "workflow_run", "schedule", "merge_group", "release", ""])
      expect([event, quiet({ event })]).toEqual([event, expect.stringContaining("never releases")]);
  });

  test("nothing is released on red: a gate that failed, was cancelled or did not finish in time", () => {
    for (const ciGate of ["failure", "cancelled", "skipped", "timed_out", "action_required", "neutral", ""])
      expect([ciGate, refused({ ciGate })]).toEqual([ciGate, expect.stringContaining("nothing is released from a commit CI did not pass")]);
    expect(refused({ ciGate: "pending" })).toContain("had not finished in time");
    expect(refused({ event: "workflow_dispatch", ref: "", ciGate: "failure" })).toContain("CI did not pass");
  });

  test("a commit without the intent releases nothing: an ordinary change, a documentation change, a later commit", () => {
    expect(quiet({ intent: null })).toContain("no release intent");
    expect(quiet({ intentCommit: OTHER })).toContain("does not carry the release intent");
    expect(quiet({ intentCommit: "" })).toContain("does not carry the release intent");
    // A commit without the intent never reaches the gate: its CI state does not matter.
    expect(quiet({ intentCommit: OTHER, ciGate: "pending" })).toContain("does not carry the release intent");
    // A retry by hand must name the intent's own commit, and says so instead of passing quietly.
    expect(refused({ event: "workflow_dispatch", ref: "", intentCommit: OTHER })).toContain("a retry releases the intent's own commit");
    expect(refused({ event: "workflow_dispatch", ref: "", intent: "{" })).toContain("not JSON");
  });

  test("a version is released once, from one commit", () => {
    // Released already, from this commit: a rerun does nothing and is not an error.
    expect(quiet({ tag: { commit: SHA }, published: true })).toContain("already released from this commit");
    // The tag names another commit: a collision, whatever the release's state.
    expect(refused({ tag: { commit: OTHER }, published: true })).toContain(`desktop/v${VERSION} already exists at commit dddddddddddd`);
    expect(refused({ tag: { commit: OTHER }, published: false })).toContain("released once, from one commit");
  });

  test("a release needs the reviewed commit, agreeing versions, its changelog section and the owner's update key", () => {
    expect(refused({ head: OTHER })).toContain("not the commit to release");
    expect(refused({ sha: "main", head: "main" })).toContain("not the commit to release");
    expect(refused({ onMain: false })).toContain("not on main");
    expect(refused({ versions: { ...current(), "src-tauri/Cargo.toml": "0.0.9" } })).toContain("src-tauri/Cargo.toml says 0.0.9");
    expect(refused({ versions: { ...current(), "src-tauri/Cargo.lock": "" } })).toContain("src-tauri/Cargo.lock says nothing");
    expect(refused({ changelog: "# Changelog\n" })).toContain(`CHANGELOG.md has no section for ${VERSION}`);
    // Without the owner's key there is no release, and no unsigned update archive.
    expect(refused({ tauri: provisioned({ pubkey: UPDATER_KEY_MARKER }) })).toContain("update verification key is not provisioned");
    expect(refused({ tauri: provisioned({ requireSignedVersion: false }) })).toContain("requireSignedVersion");
    // Every problem is reported together.
    expect(refused({ onMain: false, ciGate: "failure", changelog: "" }).split("\n").length).toBe(3);
  });

  test("as committed, this repository does not release until the owner commits the update key", () => {
    const committed = plan(good({ tauri: read("src-tauri/tauri.conf.json") }));
    const key = updaterKey(read("src-tauri/tauri.conf.json"));
    if (key.ok) expect(committed.release).toBe(true);
    else expect(committed).toEqual({ release: false, problems: [key.problem] });
  });
});

describe("what a build is called", () => {
  test("a file's name says how it is signed, and no target is called what it cannot be", () => {
    expect(assetName("0.1.1", "aarch64-apple-darwin", "adhoc", ".dmg")).toBe("comforge-dispatcher-0.1.1-aarch64-apple-darwin-adhoc-preview.dmg");
    expect(assetName("0.1.1", "aarch64-apple-darwin", "adhoc", ".app.tar.gz")).toBe("comforge-dispatcher-0.1.1-aarch64-apple-darwin-adhoc-preview.app.tar.gz");
    expect(assetName("0.1.0", "aarch64-apple-darwin", "unsigned", ".dmg")).toBe("comforge-dispatcher-0.1.0-aarch64-apple-darwin-unsigned-preview.dmg");
    expect(assetName("0.1.1", "aarch64-apple-darwin", "signed", ".dmg")).toBe("comforge-dispatcher-0.1.1-aarch64-apple-darwin.dmg");
    expect(assetName("0.1.1", "x86_64-unknown-linux-gnu", "unsigned", ".deb")).toBe("comforge-dispatcher-0.1.1-x86_64-unknown-linux-gnu-preview.deb");
    // macOS always gets at least a seal; a Linux package has no signature to claim.
    expect(signingAllowed("aarch64-apple-darwin", "unsigned")).toBe(false);
    expect(signingAllowed("aarch64-apple-darwin", "adhoc")).toBe(true);
    expect(signingAllowed("aarch64-apple-darwin", "signed")).toBe(true);
    expect(signingAllowed("x86_64-unknown-linux-gnu", "unsigned")).toBe(true);
    expect(signingAllowed("x86_64-unknown-linux-gnu", "adhoc")).toBe(false);
    expect(signingAllowed("x86_64-unknown-linux-gnu", "signed")).toBe(false);
    expect(platformLabel("aarch64-apple-darwin", "signed")).toBe("supported; signed and notarized");
    expect(platformLabel("aarch64-apple-darwin", "adhoc")).toBe("supported; ad-hoc signed, not notarized (macOS asks before it opens it)");
    expect(platformLabel("x86_64-unknown-linux-gnu", "unsigned")).toBe("preview; no code signature (verify the checksum)");
  });

  // What `codesign -dv --verbose=2` printed for the published 0.1.0 and for a build of this branch.
  const UNSEALED = `Executable=/Applications/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop
Identifier=comforge_desktop-b5bc12a956dc8aaf
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20400 size=31688 flags=0x20002(adhoc,linker-signed) hashes=986+0 location=embedded
Signature=adhoc
Info.plist=not bound
TeamIdentifier=not set
Sealed Resources=none
Internal requirements=none`;
  const SEALED = `Executable=/Applications/Comforge Dispatcher.app/Contents/MacOS/comforge-desktop
Identifier=dev.comforge.dispatcher
Format=app bundle with Mach-O thin (arm64)
CodeDirectory v=20500 size=8120 flags=0x10002(adhoc,runtime) hashes=247+3 location=embedded
Signature=adhoc
Info.plist entries=15
TeamIdentifier=not set
Sealed Resources version=2 rules=13 files=1488
Internal requirements count=0 size=12`;
  const DEVELOPER = `Identifier=dev.comforge.dispatcher
CodeDirectory v=20500 size=8120 flags=0x10000(runtime) hashes=247+3 location=embedded
Authority=Developer ID Application: Example Person (ABCDE12345)
Authority=Developer ID Certification Authority
TeamIdentifier=ABCDE12345
Info.plist entries=15
Sealed Resources version=2 rules=13 files=1488`;

  test("a bundle without a seal is refused, whatever it is labelled: that is what macOS calls damaged", () => {
    const unsealed = parseCodesign(UNSEALED);
    expect(unsealed).toEqual({
      identifier: "comforge_desktop-b5bc12a956dc8aaf",
      kind: "adhoc",
      team: null,
      sealedFiles: 0,
      infoPlistBound: false,
      hardenedRuntime: false,
    });
    const problems = signatureProblems(unsealed, "adhoc", "dev.comforge.dispatcher").join("\n");
    expect(problems).toContain("not sealed: macOS would call it damaged");
    expect(problems).toContain("Info.plist is not bound");
    expect(problems).toContain("identifies as comforge_desktop-b5bc12a956dc8aaf");
    const sealed = parseCodesign(SEALED);
    expect(sealed).toEqual({
      identifier: "dev.comforge.dispatcher",
      kind: "adhoc",
      team: null,
      sealedFiles: 1488,
      infoPlistBound: true,
      hardenedRuntime: true,
    });
    expect(signatureProblems(sealed, "adhoc", "dev.comforge.dispatcher")).toEqual([]);
  });

  test("a build is never called signed on an ad-hoc signature, nor ad hoc on a developer's", () => {
    expect(signatureProblems(parseCodesign(SEALED), "signed", "dev.comforge.dispatcher")).toEqual([
      "the build is labelled signed but its signature is adhoc",
      "a signed build names no team",
    ]);
    const developer = parseCodesign(DEVELOPER);
    expect(developer).toMatchObject({ kind: "developer-id", team: "ABCDE12345", sealedFiles: 1488 });
    expect(signatureProblems(developer, "signed", "dev.comforge.dispatcher")).toEqual([]);
    expect(signatureProblems(developer, "adhoc", "dev.comforge.dispatcher")).toEqual(["the build is labelled adhoc but its signature is developer-id"]);
    expect(parseCodesign("").kind).toBe("other");
    expect(signatureProblems(parseCodesign(""), "adhoc", "dev.comforge.dispatcher").length).toBeGreaterThan(2);
  });
});

describe("what a release says about itself", () => {
  const SIGNATURE = "dW50cnVzdGVkIGNvbW1lbnQ6IGEgZml4dHVyZSwgbm90IGEgc2lnbmF0dXJl";
  const candidate = (over: Partial<Candidate> = {}): Candidate => ({
    schema: "comforge-desktop-candidate/v1",
    version: "0.1.1",
    commit: SHA,
    target: "aarch64-apple-darwin",
    signing: "adhoc",
    engine: { runtime: "bun 1.4.1", packages: { "@comforge/cli": "0.26.0", "@comforge/dispatch": "0.6.0", zod: "4.6.6" }, integrity: "i".repeat(64) },
    assets: [],
    ...over,
  });
  const signatureOf = (sealedFiles = 1488) => ({
    identifier: "dev.comforge.dispatcher",
    kind: "adhoc" as const,
    team: null,
    sealedFiles,
    infoPlistBound: true,
    hardenedRuntime: true,
  });
  /** A staged release directory for one target, as `collect` and `inspect` leave it. */
  const staged = (signing: Candidate["signing"], target = "aarch64-apple-darwin", dir = mkdtempSync(path.join(tmpdir(), "comforge-desktop-release-"))) => {
    const put = (name: string, content: string) => {
      writeFileSync(path.join(dir, name), content);
      return { name, sha256: createHash("sha256").update(content).digest("hex"), bytes: content.length };
    };
    const mac = !target.includes("linux");
    const image = put(assetName("0.1.1", target, signing, mac ? ".dmg" : ".deb"), `installer for ${target}`);
    const update = mac ? { ...put(assetName("0.1.1", target, signing, ".app.tar.gz"), "update archive"), signature: SIGNATURE } : undefined;
    if (update) writeFileSync(path.join(dir, `${update.name}.sig`), `${SIGNATURE}\n`);
    const c = candidate({ target, signing, assets: [image], ...(update ? { update } : {}) });
    writeFileSync(path.join(dir, `candidate-${target}.json`), JSON.stringify(c));
    let check: InstallCheck | null = null;
    if (mac) {
      check = {
        schema: "comforge-desktop-install-check/v1",
        target,
        signing,
        image,
        application: signatureOf(),
        runtime: signatureOf(0),
        selfCheck: { desktop: "0.1.1", signing, verification: "verified", ok: true },
        code: SCOPED,
        jit: true,
        updateArchive: update ? { name: update.name, application: signatureOf(), code: SCOPED } : null,
      };
      writeFileSync(path.join(dir, `install-check-${target}.json`), JSON.stringify(check));
    }
    return { dir, image, update, c, check };
  };
  const rewrite = (dir: string, file: string, change: (value: Record<string, unknown>) => Record<string, unknown>) =>
    writeFileSync(path.join(dir, file), JSON.stringify(change(JSON.parse(readFileSync(path.join(dir, file), "utf8")))));

  test("the notes say what a build is: ad hoc is not notarized, a checksum is not Apple's verdict, and a damaged warning is not to be bypassed", () => {
    const intent = (parseIntent(read("release.json")) as { ok: true; intent: Intent }).intent;
    const adhoc = notes([staged("adhoc").c], intent);
    expect(adhoc).toContain("**Developer preview, not notarized.**");
    expect(adhoc).toContain("Apple has not checked this build");
    expect(adhoc).toContain("it is not Apple's verdict on it");
    expect(adhoc).toContain("If macOS says the application is damaged, or warns of malware, do not open it");
    expect(adhoc).toContain(intent.summary);
    expect(adhoc).toContain("`@comforge/dispatch` 0.6.0");
    expect(adhoc).toContain(SHA);
    expect(adhoc).toContain("Windows is not supported");
    // Updates are their own trust, and an older version has no updater.
    expect(adhoc).toContain("separate from Apple's code signing");
    expect(adhoc).toContain("install this one by hand once");
    for (const word of ["is signed and", "Apple-verified", "verified by Apple", "xattr", "spctl --master-disable", "Gatekeeper off"])
      expect([word, adhoc.includes(word)]).toEqual([word, false]);
    const signed = notes([staged("signed").c]);
    expect(signed).toContain("signed and notarized; both were verified");
    expect(signed).not.toContain("not notarized.**");
    // A Linux package is never called signed; it is a preview platform, and its name says so.
    const linux = staged("unsigned", "x86_64-unknown-linux-gnu");
    expect(linux.image.name).toBe("comforge-dispatcher-0.1.1-x86_64-unknown-linux-gnu-preview.deb");
    expect(verify(linux.dir)).toEqual([]);
    expect(notes([linux.c])).toContain("preview; no code signature (verify the checksum)");
    expect(notes([linux.c])).toContain("This release has no macOS build.");
    expect(notes([linux.c])).not.toContain("Updates: from this version on");
  });

  test("the release channel: macOS without a notarization is a preview; a preview platform alone is too; Linux never forces one", () => {
    const mac = (signing: Candidate["signing"]) => staged(signing).c;
    const linux = staged("unsigned", "x86_64-unknown-linux-gnu").c;
    expect(channel([mac("signed"), linux])).toEqual({ channel: "stable", reasons: [] });
    expect(notes([mac("signed"), linux])).toContain("**Release channel: stable.**");
    expect(channel([mac("adhoc"), linux])).toEqual({ channel: "preview", reasons: ["macOS (Apple silicon) is not signed and notarized"] });
    expect(notes([mac("adhoc"), linux])).toContain("**Release channel: preview** (a pre-release)");
    expect(channel([linux])).toEqual({ channel: "preview", reasons: ["it holds no supported platform"] });
  });

  test("a complete directory verifies; a changed, missing or misnamed file, or a wrong signing state, does not", () => {
    const whole = staged("adhoc");
    staged("unsigned", "x86_64-unknown-linux-gnu", whole.dir);
    expect(verify(whole.dir)).toEqual([]);
    const changed = staged("adhoc");
    writeFileSync(path.join(changed.dir, changed.image.name), "something else");
    expect(verify(changed.dir).join("\n")).toContain("does not match its recorded checksum");
    const missing = staged("adhoc");
    rmSync(path.join(missing.dir, missing.image.name));
    expect(verify(missing.dir).join("\n")).toContain("is missing");
    // A build recorded under a signing state its name does not say.
    const misnamed = staged("signed");
    rewrite(misnamed.dir, "candidate-aarch64-apple-darwin.json", (c) => ({ ...c, signing: "adhoc" }));
    expect(verify(misnamed.dir).join("\n")).toContain("named against its signing state");
    // macOS is never released unsigned again, and a Linux package is never called signed.
    const unsealed = staged("adhoc");
    rewrite(unsealed.dir, "candidate-aarch64-apple-darwin.json", (c) => ({ ...c, signing: "unsigned" }));
    expect(verify(unsealed.dir).join("\n")).toContain("aarch64-apple-darwin cannot be unsigned");
    const linux = staged("unsigned", "x86_64-unknown-linux-gnu");
    rewrite(linux.dir, "candidate-x86_64-unknown-linux-gnu.json", (c) => ({ ...c, signing: "signed" }));
    expect(verify(linux.dir).join("\n")).toContain("x86_64-unknown-linux-gnu cannot be signed");
    expect(verify(mkdtempSync(path.join(tmpdir(), "comforge-desktop-empty-")))).toEqual(["no candidate record"]);
  });

  test("macOS is not released without its signed update archive and the check of the installed image", () => {
    const noArchive = staged("adhoc");
    rewrite(noArchive.dir, "candidate-aarch64-apple-darwin.json", ({ update: _update, ...c }) => c);
    expect(verify(noArchive.dir).join("\n")).toContain("has no signed update archive");
    const noSignature = staged("adhoc");
    rmSync(path.join(noSignature.dir, `${noSignature.update?.name}.sig`));
    expect(verify(noSignature.dir).join("\n")).toContain(".sig is not the recorded signature");
    const otherSignature = staged("adhoc");
    writeFileSync(path.join(otherSignature.dir, `${otherSignature.update?.name}.sig`), "another signature\n");
    expect(verify(otherSignature.dir).join("\n")).toContain(".sig is not the recorded signature");
    const empty = staged("adhoc");
    rewrite(empty.dir, "candidate-aarch64-apple-darwin.json", (c) => ({ ...c, update: { ...(c.update as object), signature: "" } }));
    expect(verify(empty.dir).join("\n")).toContain("has no signature");
    const unchecked = staged("adhoc");
    rmSync(path.join(unchecked.dir, "install-check-aarch64-apple-darwin.json"));
    expect(verify(unchecked.dir).join("\n")).toContain("has no installed-image check");
    for (const change of [
      (c: Record<string, unknown>) => ({ ...c, image: { ...(c.image as object), sha256: "0".repeat(64) } }),
      (c: Record<string, unknown>) => ({ ...c, signing: "signed" }),
      (c: Record<string, unknown>) => ({ ...c, selfCheck: { ...(c.selfCheck as object), ok: false } }),
      (c: Record<string, unknown>) => ({ ...c, selfCheck: { ...(c.selfCheck as object), verification: "refused" } }),
    ]) {
      const stale = staged("adhoc");
      rewrite(stale.dir, "install-check-aarch64-apple-darwin.json", change);
      expect(verify(stale.dir).join("\n")).toContain("installed-image check of aarch64-apple-darwin is not of this build");
    }
    // Issue #223: a bundle whose runtime cannot compile, or in which anything else may, is not released.
    const [main, runtime] = SCOPED as [SignedCode, SignedCode];
    for (const [change, said] of [
      [(c: Record<string, unknown>) => ({ ...c, jit: false }), "was not seen to compile"],
      [(c: Record<string, unknown>) => ({ ...c, code: [main, { ...runtime, entitlements: {} }] }), "has no com.apple.security.cs.allow-jit"],
      [(c: Record<string, unknown>) => ({ ...c, code: undefined }), "the bundle has no Contents/MacOS/comforge-runtime"],
      [
        (c: Record<string, unknown>) => ({
          ...c,
          updateArchive: { ...(c.updateArchive as object), code: [{ ...main, entitlements: runtime.entitlements }, runtime] },
        }),
        "comforge-desktop has entitlements it must not have",
      ],
    ] as [(c: Record<string, unknown>) => Record<string, unknown>, string][]) {
      const wrong = staged("adhoc");
      rewrite(wrong.dir, "install-check-aarch64-apple-darwin.json", change);
      expect(verify(wrong.dir).join("\n")).toContain(said);
    }
    const uncovered = staged("adhoc");
    rewrite(uncovered.dir, "install-check-aarch64-apple-darwin.json", (c) => ({ ...c, updateArchive: null }));
    expect(verify(uncovered.dir).join("\n")).toContain("did not cover the update archive");
  });

  test("candidates of different commits or engines are not one release", () => {
    const { dir } = staged("adhoc");
    const other = candidate({ target: "x86_64-unknown-linux-gnu", signing: "unsigned", commit: OTHER });
    writeFileSync(path.join(dir, "candidate-x86_64-unknown-linux-gnu.json"), JSON.stringify(other));
    expect(verify(dir).join("\n")).toContain("not one version of one commit");
    writeFileSync(
      path.join(dir, "candidate-x86_64-unknown-linux-gnu.json"),
      JSON.stringify({ ...other, commit: SHA, engine: { ...other.engine, packages: { "@comforge/dispatch": "0.4.0" } } }),
    );
    expect(verify(dir).join("\n")).toContain("different engine versions");
  });

  test("the update feed names the exact version's own file for supported, self-updating platforms only", () => {
    const mac = staged("adhoc").c;
    const linux = staged("unsigned", "x86_64-unknown-linux-gnu").c;
    const made = feed([mac, linux], { repository: "owner/comforge", published: "2026-12-20T10:00:00+00:00", notes: "Fixes the disk image." });
    expect(made).toEqual({
      version: "0.1.1",
      notes: "Fixes the disk image.",
      pub_date: "2026-12-20T10:00:00+00:00",
      platforms: {
        "darwin-aarch64": {
          signature: SIGNATURE,
          url: "https://github.com/owner/comforge/releases/download/desktop/v0.1.1/comforge-dispatcher-0.1.1-aarch64-apple-darwin-adhoc-preview.app.tar.gz",
        },
      },
    });
    expect(JSON.stringify(made)).not.toContain("latest");
    // Linux alone, or macOS without an archive: there is nothing to update to, so no feed.
    expect(feed([linux], { repository: "owner/comforge", published: "", notes: "" })).toBeNull();
    const { update: _update, ...withoutArchive } = mac;
    expect(feed([withoutArchive], { repository: "owner/comforge", published: "", notes: "" })).toBeNull();
  });

  test("the release record is computed from the candidates, the installed-image checks and the intent", () => {
    const mac = staged("adhoc");
    const intent = (parseIntent(read("release.json")) as { ok: true; intent: Intent }).intent;
    const made = record(
      [mac.c],
      [mac.check as InstallCheck],
      { ...intent, version: "0.1.1" },
      { repository: "owner/comforge", published: "2026-12-20T10:00:00+00:00" },
    );
    expect(made).toMatchObject({
      schema: "comforge-desktop-release/v1",
      version: "0.1.1",
      tag: "desktop/v0.1.1",
      commit: SHA,
      channel: "preview",
      published: "2026-12-20T10:00:00+00:00",
    });
    expect(made.feed?.version).toBe("0.1.1");
    expect(made.feed?.notes.split("\n")[0]).toBe(intent.summary);
    expect(made.installChecks).toHaveLength(1);
    expect(made.platforms).toEqual([
      {
        target: "aarch64-apple-darwin",
        os: "macOS (Apple silicon)",
        support: "supported",
        signing: "adhoc",
        label: "supported; ad-hoc signed, not notarized (macOS asks before it opens it)",
      },
    ]);
    expect(made.defects).toBeUndefined();
    expect(() => record([mac.c], [], { ...intent, version: "0.2.0" }, { repository: "owner/comforge", published: "" })).toThrow("the release intent is 0.2.0");
  });

  test("publication: a file that is there with the same bytes is kept, other bytes are never replaced, and a published release is finished", () => {
    const { dir } = staged("adhoc");
    const local = localFiles(dir);
    expect(local.length).toBeGreaterThan(3);
    const remote = (names = local.map((f) => f.name)) =>
      local.filter((f) => names.includes(f.name)).map((f) => ({ name: f.name, digest: `sha256:${f.sha256}` }));
    expect(publication(local, null)).toEqual({ action: "create", upload: local.map((f) => f.name) });
    // An upload that stopped half way: only what is missing is sent.
    const half = remote(local.slice(0, 2).map((f) => f.name));
    expect(publication(local, { isDraft: true, assets: half })).toEqual({ action: "resume", upload: local.slice(2).map((f) => f.name) });
    expect(publication(local, { isDraft: true, assets: remote() })).toEqual({ action: "resume", upload: [] });
    // Published and identical: nothing to do. Published and incomplete: never patched afterwards.
    expect(publication(local, { isDraft: false, assets: remote() })).toEqual({ action: "done" });
    expect(publication(local, { isDraft: false, assets: half })).toMatchObject({ action: "refuse" });
    // Other bytes under a name, a file this run did not build, or no recorded digest: refused.
    const first = local[0] as { name: string };
    const other = publication(local, { isDraft: true, assets: [{ name: first.name, digest: `sha256:${"0".repeat(64)}` }] });
    expect(other).toEqual({ action: "refuse", problems: [`the release holds other bytes for ${first.name}`] });
    expect(publication(local, { isDraft: true, assets: [{ name: first.name, digest: null }] })).toMatchObject({ action: "refuse" });
    expect(publication(local, { isDraft: true, assets: [{ name: "stranger.dmg", digest: "sha256:00" }] })).toEqual({
      action: "refuse",
      problems: ["the release holds stranger.dmg, which this run did not build"],
    });
  });

  test("the bill of materials reads every locked crate with its checksum, the updater included", () => {
    const packages = cargoPackages(read("src-tauri/Cargo.lock"));
    expect(packages.length).toBeGreaterThan(100);
    expect(packages.find((p) => p.name === "tauri")?.version).toMatch(/^2\./);
    expect(packages.find((p) => p.name === "tauri")?.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(packages.find((p) => p.name === "tauri-plugin-updater")?.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(packages.find((p) => p.name === "comforge-desktop")?.checksum).toBeNull();
  });
});

test("no workflow builds the packaged proof's driver (issue #208): it is a feature only a person's own build enables", () => {
  for (const workflow of ["ci.yml", "desktop-release.yml", "release.yml"]) {
    const text = readFileSync(path.join(import.meta.dir, "../../../.github/workflows", workflow), "utf8");
    expect(text).not.toMatch(/--features|--all-features|COMFORGE_STUDIO_PROOF/);
  }
  const cargo = readFileSync(path.join(import.meta.dir, "../src-tauri/Cargo.toml"), "utf8");
  expect(cargo).toContain('proof = ["dep:block2"]');
  expect(cargo).not.toMatch(/^default\s*=/m);
});

test("the bundled engine installs the published packages, zod and the analyzers' parsers, nothing of the window's (issues #208, #216)", () => {
  // `dependencies` is what build-engine.ts installs into the engine. PDF.js there brought a native
  // canvas library with it, which the engine never used and the AppImage's packer refused.
  const { dependencies } = JSON.parse(readFileSync(path.join(import.meta.dir, "../package.json"), "utf8")) as { dependencies: Record<string, string> };
  expect(Object.keys(dependencies).filter((name) => !name.startsWith("@comforge/"))).toEqual([
    "tree-sitter-go",
    "tree-sitter-rust",
    "ts-morph",
    "web-tree-sitter",
    "zod",
  ]);
  // The grammars' prebuilt add-ons are such libraries too: only their WebAssembly is staged.
  const build = readFileSync(path.join(import.meta.dir, "build-engine.ts"), "utf8");
  expect(build).toContain('name.endsWith(".node")) throw');
});
