import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assetName, type Candidate, cargoPackages, channel, check, notes, platformLabel, TARGETS, verify, versions } from "./release.ts";

const root = path.join(import.meta.dir, "..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const current = () => versions({ manifest: read("package.json"), cargo: read("src-tauri/Cargo.toml"), tauri: read("src-tauri/tauri.conf.json") });

describe("what may be released", () => {
  test("the application's three version fields agree", () => {
    const found = current();
    expect(new Set(Object.values(found)).size).toBe(1);
    expect(Object.values(found)[0]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test("a tag releases only its own version, from main, pushed by the owner", () => {
    const version = Object.values(current())[0] as string;
    const good = { tag: `desktop/v${version}`, versions: current(), onMain: true, actor: "owner", owner: "owner" };
    expect(check(good)).toEqual({ ok: true, version });
    const refused = (over: Partial<typeof good>) => {
      const r = check({ ...good, ...over });
      if (r.ok) throw new Error("expected a refusal");
      return r.problems.join("\n");
    };
    expect(refused({ tag: "desktop/v9.9.9" })).toContain("the tag says 9.9.9");
    expect(refused({ tag: `v${version}` })).toContain("is not desktop/v");
    expect(refused({ tag: `cli/v${version}` })).toContain("is not desktop/v");
    expect(refused({ tag: "desktop/vlatest" })).toContain("is not desktop/v");
    expect(refused({ onMain: false })).toContain("not on main");
    expect(refused({ actor: "someone-else" })).toContain("not by the repository owner");
    expect(refused({ actor: "", owner: "" })).toContain("not by the repository owner");
    expect(refused({ versions: { ...current(), "src-tauri/Cargo.toml": "0.0.9" } })).toContain("src-tauri/Cargo.toml says 0.0.9");
  });

  test("an unsigned build is named unsigned, and only a signed one is not", () => {
    expect(assetName("0.1.0", "aarch64-apple-darwin", "unsigned", ".dmg")).toBe("comforge-dispatcher-0.1.0-aarch64-apple-darwin-unsigned-preview.dmg");
    expect(assetName("0.1.0", "aarch64-apple-darwin", "signed", ".dmg")).toBe("comforge-dispatcher-0.1.0-aarch64-apple-darwin.dmg");
  });

  test("the release targets are the ones the dispatcher supports", () => {
    expect(Object.keys(TARGETS).sort()).toEqual(["aarch64-apple-darwin", "x86_64-unknown-linux-gnu"]);
    expect(Object.keys(TARGETS).some((t) => t.includes("windows"))).toBe(false);
  });
});

describe("what a release says about itself", () => {
  const candidate = (over: Partial<Candidate> = {}): Candidate => ({
    schema: "comforge-desktop-candidate/v1",
    version: "0.1.0",
    commit: "c".repeat(40),
    target: "aarch64-apple-darwin",
    signing: "unsigned",
    engine: { runtime: "bun 1.4.1", packages: { "@comforge/cli": "0.26.0", "@comforge/dispatch": "0.6.0", zod: "4.6.6" }, integrity: "i".repeat(64) },
    assets: [],
    ...over,
  });
  const staged = (signing: Candidate["signing"], target = "aarch64-apple-darwin") => {
    const dir = mkdtempSync(path.join(tmpdir(), "comforge-desktop-release-"));
    const name = assetName("0.1.0", target, signing, target.includes("linux") ? ".deb" : ".dmg");
    writeFileSync(path.join(dir, name), `installer for ${target}`);
    const sha256 = createHash("sha256").update(`installer for ${target}`).digest("hex");
    const c = candidate({ target, signing, assets: [{ name, sha256, bytes: 10 }] });
    writeFileSync(path.join(dir, `candidate-${target}.json`), JSON.stringify(c));
    return { dir, name, c };
  };

  test("the notes never call an unsigned build signed", () => {
    const unsigned = notes([staged("unsigned").c]);
    expect(unsigned).toContain("**Unsigned preview.**");
    expect(unsigned).toContain("not signed and not notarized");
    expect(unsigned).not.toContain("is signed");
    expect(unsigned).toContain("`@comforge/dispatch` 0.6.0");
    expect(unsigned).toContain("c".repeat(40));
    expect(unsigned).toContain("Windows is not supported");
    const signed = notes([staged("signed").c]);
    expect(signed).toContain("signed and notarized");
    // A Linux package is never called signed; it is a preview platform, and its name says so.
    const linux = staged("unsigned", "x86_64-unknown-linux-gnu");
    expect(linux.name).toBe("comforge-dispatcher-0.1.0-x86_64-unknown-linux-gnu-preview.deb");
    expect(verify(linux.dir)).toEqual([]);
    expect(notes([linux.c])).toContain("preview; no code signature (verify the checksum)");
    expect(notes([linux.c])).not.toContain("is signed");
    expect(signed).not.toContain("Unsigned preview");
  });

  test("the release channel: a supported platform unsigned is a preview; a preview platform alone is too; Linux never forces one", () => {
    const mac = (signing: Candidate["signing"]) => staged(signing).c;
    const linux = staged("unsigned", "x86_64-unknown-linux-gnu").c;
    expect(channel([mac("signed"), linux])).toEqual({ channel: "stable", reasons: [] });
    expect(notes([mac("signed"), linux])).toContain("**Release channel: stable.**");
    expect(channel([mac("unsigned"), linux])).toEqual({ channel: "preview", reasons: ["macOS (Apple silicon) is not signed and notarized"] });
    expect(notes([mac("unsigned"), linux])).toContain("**Release channel: preview** (a pre-release)");
    expect(channel([linux])).toEqual({ channel: "preview", reasons: ["it holds no supported platform"] });
    expect(platformLabel("aarch64-apple-darwin", "signed")).toBe("supported; signed and notarized");
    expect(platformLabel("x86_64-unknown-linux-gnu", "unsigned")).toBe("preview; no code signature (verify the checksum)");
  });

  test("a changed, missing or misnamed asset fails verification", () => {
    const { dir, name } = staged("unsigned");
    expect(verify(dir)).toEqual([]);
    writeFileSync(path.join(dir, name), "something else");
    expect(verify(dir).join("\n")).toContain("does not match its recorded checksum");
    const missing = staged("unsigned");
    writeFileSync(
      path.join(missing.dir, `candidate-aarch64-apple-darwin.json`),
      JSON.stringify({ ...missing.c, assets: [{ ...missing.c.assets[0], name: "gone-unsigned.dmg" }] }),
    );
    expect(verify(missing.dir).join("\n")).toContain("is missing");
    // A build recorded as unsigned under a name that does not say so.
    const misnamed = staged("signed");
    writeFileSync(path.join(misnamed.dir, `candidate-aarch64-apple-darwin.json`), JSON.stringify({ ...misnamed.c, signing: "unsigned" }));
    expect(verify(misnamed.dir).join("\n")).toContain("named against its signing state");
    expect(verify(mkdtempSync(path.join(tmpdir(), "comforge-desktop-empty-")))).toEqual(["no candidate record"]);
  });

  test("candidates of different commits or engines are not one release", () => {
    const { dir } = staged("unsigned");
    const other = candidate({ target: "x86_64-unknown-linux-gnu", commit: "d".repeat(40) });
    writeFileSync(path.join(dir, "candidate-x86_64-unknown-linux-gnu.json"), JSON.stringify(other));
    expect(verify(dir).join("\n")).toContain("not one version of one commit");
    writeFileSync(
      path.join(dir, "candidate-x86_64-unknown-linux-gnu.json"),
      JSON.stringify({ ...other, commit: "c".repeat(40), engine: { ...other.engine, packages: { "@comforge/dispatch": "0.4.0" } } }),
    );
    expect(verify(dir).join("\n")).toContain("different engine versions");
  });

  test("the bill of materials reads every locked crate with its checksum", () => {
    const packages = cargoPackages(read("src-tauri/Cargo.lock"));
    expect(packages.length).toBeGreaterThan(100);
    expect(packages.find((p) => p.name === "tauri")?.version).toMatch(/^2\./);
    expect(packages.find((p) => p.name === "tauri")?.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(packages.find((p) => p.name === "comforge-desktop")?.checksum).toBeNull();
  });
});
