/**
 * The runtime's one entitlement (issue #223): what a bundle may hold, as a table, and on macOS the real
 * signing of the real pinned runtime, with the ways it must refuse.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { entitlementProblems, entitlementsOf, isMachO, JIT, jitWorks, RUNTIME, type SignedCode, signRuntime } from "./signing.ts";

const native = path.join(import.meta.dir, "..", "src-tauri");
const plist = path.join(native, "runtime-entitlements.plist");
const MAIN = "Contents/MacOS/comforge-desktop";
const code = (path: string, entitlements: Record<string, unknown> = {}, more: Partial<SignedCode> = {}): SignedCode => ({
  path,
  entitlements,
  hardenedRuntime: true,
  team: null,
  ...more,
});
const good = [code(MAIN), code(RUNTIME, { [JIT]: true })];

describe("what a bundle's signed code may hold", () => {
  test("the runtime's JIT and nothing else", () => expect(entitlementProblems(good)).toEqual([]));
  for (const [name, given, said] of [
    ["the runtime without its JIT", [code(MAIN), code(RUNTIME)], "has no com.apple.security.cs.allow-jit"],
    ["the JIT switched off by value", [code(MAIN), code(RUNTIME, { [JIT]: false })], "has no com.apple.security.cs.allow-jit"],
    ["the JIT on the application too", [code(MAIN, { [JIT]: true }), code(RUNTIME, { [JIT]: true })], `${MAIN} has entitlements it must not have`],
    ["another nested file with one", [...good, code("Contents/Frameworks/x.dylib", { [JIT]: true })], "Contents/Frameworks/x.dylib has entitlements"],
    ["no hardened runtime", [code(MAIN), code(RUNTIME, { [JIT]: true }, { hardenedRuntime: false })], "not signed with the hardened runtime"],
    ["two teams", [code(MAIN, {}, { team: "AAAAAAAAAA" }), code(RUNTIME, { [JIT]: true }, { team: "BBBBBBBBBB" })], "signed by another team"],
    ["no runtime at all", [code(MAIN)], `the bundle has no ${RUNTIME}`],
  ] as [string, SignedCode[], string][])
    test(`refused: ${name}`, () => expect(entitlementProblems(given).join("\n")).toContain(said));
  for (const extra of [
    "allow-unsigned-executable-memory",
    "disable-executable-page-protection",
    "allow-dyld-environment-variables",
    "disable-library-validation",
  ])
    test(`refused beside the JIT: ${extra}`, () =>
      expect(entitlementProblems([code(MAIN), code(RUNTIME, { [JIT]: true, [`com.apple.security.cs.${extra}`]: true })]).join()).toContain(
        `must not have: com.apple.security.cs.${extra}`,
      ));
});

describe("the configuration that scopes it", () => {
  const base = JSON.parse(readFileSync(path.join(native, "tauri.conf.json"), "utf8"));
  const mac = JSON.parse(readFileSync(path.join(native, "tauri.macos.conf.json"), "utf8"));
  test("Tauri is given no entitlements: they would reach every executable", () => {
    for (const c of [base, mac]) expect(c.bundle.macOS.entitlements).toBeUndefined();
    expect(readFileSync(plist, "utf8").match(/<key>[^<]+<\/key>/g)).toEqual([`<key>${JIT}</key>`]);
  });
  test("on macOS the signed runtime is placed as a file, never as a sidecar Tauri signs again; Linux is as it was", () => {
    expect(mac.bundle.externalBin).toEqual([]);
    expect(mac.bundle.macOS.files).toEqual({ "MacOS/comforge-runtime": "binaries/comforge-runtime" });
    expect(mac.build.beforeBundleCommand).toBe("bun scripts/sign-runtime.ts");
    expect(base.bundle.externalBin).toEqual(["binaries/comforge-runtime"]);
    expect(base.build.beforeBundleCommand).toBeUndefined();
    // Hardened runtime is Tauri's default: it is not switched off anywhere.
    for (const c of [base, mac]) expect(c.bundle.macOS.hardenedRuntime).toBeUndefined();
  });
});

const published = spawnSync("codesign", ["-dv", process.execPath], { encoding: "utf8" }).stderr?.includes("TeamIdentifier=7FRXF46ZSN") ?? false;
describe.skipIf(process.platform !== "darwin" || !published)("signing the pinned runtime", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "signing-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, "signed");
  const sign = (more: Partial<Parameters<typeof signRuntime>[0]> = {}) =>
    signRuntime({ source: process.execPath, target, entitlements: plist, certificate: null, ...more });

  test("ad hoc: exactly the JIT, hardened, and it really compiles; without the entitlement it does not", () => {
    expect(sign()).toMatchObject({
      path: RUNTIME,
      entitlements: { [JIT]: true },
      hardenedRuntime: true,
      team: null,
      source: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(isMachO(target)).toBe(true);
    expect(jitWorks(target)).toBe(true);
    spawnSync("codesign", ["--force", "-s", "-", "--options", "runtime", target]);
    expect(entitlementsOf(target)).toEqual({});
    // Refused for what its signature says, on every machine; that it cannot compile is the system's to
    // enforce, and a hosted runner with System Integrity Protection off does not.
    expect(entitlementProblems([{ path: RUNTIME, entitlements: entitlementsOf(target), hardenedRuntime: true, team: null }])).toEqual([
      `${RUNTIME} has no ${JIT}`,
    ]);
    const enforced = /status: enabled/.test(spawnSync("csrutil", ["status"], { encoding: "utf8" }).stdout ?? "");
    if (enforced) expect(jitWorks(target)).toBe(false);
    else console.warn("System Integrity Protection is off here: that the runtime cannot compile without its entitlement is not checked");
  }, 30_000);

  test("another entitlement in the file, a runtime of another publisher and a changed one are refused, and nothing is left to bundle", () => {
    const wide = path.join(dir, "wide.plist");
    writeFileSync(wide, readFileSync(plist, "utf8").replace("</dict>", "<key>com.apple.security.cs.disable-library-validation</key><true/></dict>"));
    expect(() => sign({ entitlements: wide })).toThrow("nothing else");
    const foreign = path.join(dir, "foreign");
    copyFileSync(process.execPath, foreign);
    spawnSync("codesign", ["--force", "-s", "-", foreign]);
    expect(() => sign({ source: foreign })).toThrow("not signed by Bun's publisher");
    // The publisher's team can be written into anyone's signature; its certificate cannot.
    spawnSync("codesign", ["--force", "-s", "-", "--team-identifier", "7FRXF46ZSN", foreign]);
    expect(() => sign({ source: foreign })).toThrow("not signed by Bun's publisher");
    const changed = path.join(dir, "changed");
    copyFileSync(process.execPath, changed);
    appendFileSync(changed, "x");
    expect(() => sign({ source: changed })).toThrow("does not verify");
    rmSync(target, { force: true });
    expect(() => sign({ certificate: { data: "bm90IGEgY2VydGlmaWNhdGU=", password: "x" } })).toThrow("could not be imported");
    expect(existsSync(target)).toBe(false);
  }, 60_000);

  // A certificate made here signs, and is then refused for naming no team: only Apple's do. The owner's
  // Developer ID and a notarization cannot be tried without them.
  test("a certificate signs through a keychain of its own; the account's keychain list stays as it was", () => {
    const lists = () => spawnSync("security", ["list-keychains"], { encoding: "utf8" }).stdout;
    const before = lists();
    const [key, cert, bundle] = ["k.pem", "c.pem", "c.p12"].map((f) => path.join(dir, f)) as [string, string, string];
    const conf = path.join(dir, "openssl.cnf");
    writeFileSync(
      conf,
      "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Synthetic Signing Test\n[ext]\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n",
    );
    const openssl = (args: string[]) => expect(spawnSync("/usr/bin/openssl", args).status).toBe(0);
    openssl(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-config", conf]);
    openssl(["pkcs12", "-export", "-inkey", key, "-in", cert, "-out", bundle, "-passout", "pass:synthetic"]);
    const certificate = { data: readFileSync(bundle).toString("base64"), password: "synthetic" };
    expect(() => sign({ certificate, timestamp: false })).toThrow("names no team");
    expect(existsSync(target)).toBe(false);
    expect(lists()).toBe(before);
  }, 60_000);
});
