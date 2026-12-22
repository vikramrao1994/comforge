import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DESKTOP_WEBSITE_INPUTS } from "../../tooling/ci/impact";
import { checkArchitecture } from "../../tooling/enforcement";

// The desktop application's boundaries (comforge.architecture.json, domains desktop-*), judged by
// the PUBLISHED architecture engine of harness/ with its Rust analyzer. Each case copies the
// desktop's sources into a scratch repository, adds one forbidden change and expects the engine
// to fail with the rule that forbids it: a report that merely mentions it would not do.

const REPO = path.resolve(import.meta.dir, "../..");
const installed =
  existsSync(path.join(REPO, "harness/node_modules/@comforge/validation")) && existsSync(path.join(REPO, "harness/node_modules/tree-sitter-rust"));
const cargo = spawnSync("cargo", ["--version"], { encoding: "utf8" }).status === 0;
const ready = installed && cargo;

type Policy = {
  files: { ignoreDirectories: string[] };
  analyzers: Record<string, unknown>;
  coverage?: { require?: string[] };
  domains: { id: string; root: string; mayImport?: string[] }[];
  declaredRelationships?: { from: string; to: string }[];
  rules: { id: string }[];
};
const committed = JSON.parse(readFileSync(path.join(REPO, "comforge.architecture.json"), "utf8")) as Policy;

/** The committed policy reduced to the desktop: its domains, relationships and rules. */
function desktopPolicy(): Policy {
  const p = structuredClone(committed);
  p.domains = p.domains.filter((d) => d.id.startsWith("desktop-")).map((d) => ({ ...d, mayImport: [] }));
  p.rules = p.rules.filter((r) => r.id.startsWith("desktop-") || ["policy-integrity", "package-dependencies", "package-cycles"].includes(r.id));
  p.analyzers = { typescript: { extensions: [".ts"], tsconfig: "tsconfig.json" }, rust: (p.analyzers as { rust: unknown }).rust };
  return p;
}

const scratch = mkdtempSync(path.join(tmpdir(), "comforge-desktop-policy-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** A repository with the desktop's sources and the reduced policy; `change` adds one violation. */
function world(name: string, change: (root: string) => void, policy: Policy = desktopPolicy()): string {
  const root = path.join(scratch, name);
  const from = path.join(REPO, "apps/desktop");
  const to = path.join(root, "apps/desktop");
  for (const dir of ["engine", "ui", "scripts"]) cpSync(path.join(from, dir), path.join(to, dir), { recursive: true });
  mkdirSync(path.join(to, "src-tauri"), { recursive: true });
  for (const file of ["Cargo.toml", "Cargo.lock", "build.rs"]) cpSync(path.join(from, "src-tauri", file), path.join(to, "src-tauri", file));
  cpSync(path.join(from, "src-tauri/src"), path.join(to, "src-tauri/src"), { recursive: true });
  writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler" } }));
  writeFileSync(path.join(root, "comforge.architecture.json"), JSON.stringify(policy));
  change(to);
  return root;
}
const check = (root: string) => checkArchitecture("comforge.architecture.json", root).join("\n");
/** The engine names the file, the line and the rule of a finding. */
const finding = (file: string, rule: string) => new RegExp(`(^|\\n)(apps/desktop/)?[^\\n]*${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\d+ ${rule}:`);
const native = (to: string, file: string) => path.join(to, "src-tauri/src", file);

describe.skipIf(!ready)("the desktop's architecture policy", () => {
  test("the desktop's own sources pass it, with Rust facts", () => {
    expect(check(world("clean", () => {}))).toBe("");
  }, 120_000);

  test("a process started outside the reviewed owners fails, written as a qualified call", () => {
    const root = world("process-qualified", (to) => {
      appendFileSync(native(to, "app/runtime.rs"), '\npub fn leak() { let _ = std::process::Command::new("sh"); }\n');
    });
    expect(check(root)).toMatch(finding("app/runtime.rs", "desktop-native-processes"));
  }, 120_000);

  test("a process type brought in with `use` fails too", () => {
    const root = world("process-use", (to) => {
      const file = native(to, "app/config.rs");
      writeFileSync(file, `use std::process::Command as Run;\n${readFileSync(file, "utf8")}\npub fn leak() { let _ = Run::new("sh"); }\n`);
    });
    expect(check(root)).toMatch(finding("app/config.rs", "desktop-native-processes"));
  }, 120_000);

  test("the native shell opening a network connection fails: nobody owns the network", () => {
    const root = world("network", (to) => {
      appendFileSync(native(to, "tools.rs"), '\npub fn phone() { let _ = std::net::TcpStream::connect("127.0.0.1:9"); }\n');
    });
    expect(check(root)).toMatch(finding("tools.rs", "desktop-native-network"));
  }, 120_000);

  test("the OS credential store used outside the secrets module fails", () => {
    const root = world("keychain", (to) => {
      appendFileSync(native(to, "app/connections.rs"), '\npub fn peek() { let _ = keyring::Entry::new("s", "a"); }\n');
    });
    expect(check(root)).toMatch(finding("app/connections.rs", "desktop-native-keychain"));
  }, 120_000);

  test("the window toolkit used outside the entry point fails", () => {
    const root = world("toolkit", (to) => {
      appendFileSync(native(to, "app/controls.rs"), "\npub fn handle(_: tauri::AppHandle) {}\n");
    });
    expect(check(root)).toMatch(finding("app/controls.rs", "desktop-native-toolkit"));
  }, 120_000);

  test("the window calling Tauri anywhere but its entry point fails, and so does a Node built-in", () => {
    const root = world("window", (to) => {
      appendFileSync(path.join(to, "ui/store.ts"), '\nexport { invoke as raw } from "@tauri-apps/api/core";\n');
      appendFileSync(path.join(to, "ui/model.ts"), '\nexport { execFile } from "node:child_process";\n');
    });
    const out = check(root);
    expect(out).toMatch(finding("apps/desktop/ui/store.ts", "desktop-window-unprivileged"));
    expect(out).toMatch(finding("apps/desktop/ui/model.ts", "desktop-window-no-node"));
  }, 120_000);

  test("the engine bridge importing the window, or starting a process, fails", () => {
    const root = world("engine", (to) => {
      appendFileSync(path.join(to, "engine/serve.ts"), '\nexport { jobLabel } from "../ui/model.ts";\n');
      appendFileSync(path.join(to, "engine/host.ts"), '\nexport { spawn } from "node:child_process";\n');
    });
    const out = check(root);
    expect(out).toContain("package-dependencies");
    expect(out).toMatch(finding("apps/desktop/engine/serve.ts", "package-dependencies"));
    expect(out).toContain("desktop-engine -> desktop-ui");
    expect(out).toMatch(finding("apps/desktop/engine/host.ts", "desktop-engine-no-process"));
  }, 120_000);

  test("an import cycle in the window fails", () => {
    const root = world("cycle", (to) => {
      appendFileSync(path.join(to, "ui/reasons.ts"), '\nexport { attention } from "./model.ts";\n');
      appendFileSync(path.join(to, "ui/model.ts"), '\nexport { explain } from "./reasons.ts";\n');
    });
    expect(check(root)).toContain("package-cycles");
  }, 120_000);

  test("a policy that requires the Rust analyzer without configuring it is incomplete, never a pass", () => {
    const policy = desktopPolicy();
    delete policy.analyzers.rust;
    policy.coverage = { require: ["typescript", "rust"] };
    const out = check(world("no-rust-analyzer", () => {}, policy));
    expect(out).not.toBe("");
    expect(out).toMatch(/incomplete/);
  }, 120_000);
});

describe("the desktop's architecture policy, as committed", () => {
  test("every desktop rule names the native shell, the window or the engine bridge, and every owner exists", () => {
    const rules = committed.rules.filter((r) => r.id.startsWith("desktop-")) as unknown as {
      id: string;
      from: string[];
      owners?: { path: string }[];
      exceptions?: { path: string }[];
    }[];
    expect(rules.map((r) => r.id).sort()).toEqual([
      "desktop-engine-no-process",
      "desktop-native-keychain",
      "desktop-native-network",
      "desktop-native-processes",
      "desktop-native-signals",
      "desktop-native-toolkit",
      "desktop-window-no-node",
      "desktop-window-unprivileged",
    ]);
    for (const rule of rules) {
      for (const owner of rule.owners ?? []) expect([rule.id, existsSync(path.join(REPO, owner.path))]).toEqual([rule.id, true]);
      for (const exception of rule.exceptions ?? []) expect([rule.id, existsSync(path.join(REPO, exception.path))]).toEqual([rule.id, true]);
    }
    expect(committed.coverage?.require).toEqual(["typescript", "rust"]);
    expect(committed.files.ignoreDirectories).not.toContain("apps");
  });
});

// No analyzer reads Vue single-file components (the TypeScript analyzer reads `.ts`; a `.vue`
// import is a non-source edge). Their script imports are held to the window's rules here, by
// extracting them from every component: a supplementary check, not analyzer coverage.
describe("the desktop window's Vue components", () => {
  const ui = path.join(REPO, "apps/desktop/ui");
  const components = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? components(path.join(dir, e.name)) : e.name.endsWith(".vue") ? [path.join(dir, e.name)] : [],
    );
  const importsOf = (file: string) => {
    const scripts = [...readFileSync(file, "utf8").matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");
    return scripts.flatMap((s) =>
      [
        ...s.matchAll(
          /(?:^|\n)\s*(?:import|export)\b[^;"']*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|(?:^|\n)\s*import\s*["']([^"']+)["']/g,
        ),
      ].map((m) => m[1] ?? m[2] ?? m[3] ?? ""),
    );
  };
  /**
   * A package one component may use and no other (issue #208): PDF.js, in the component that draws a
   * PDF's pages on a canvas. It reads an attached file, so its reach is kept to that file: no
   * annotation layer, no scripting sandbox, no network (docs/reports/studio-visual-001.md).
   */
  const ONLY_IN: Record<string, ReadonlySet<string>> = {
    "apps/desktop/ui/components/PdfPages.vue": new Set(["pdfjs-dist", "pdfjs-dist/legacy/build/pdf.mjs"]),
  };
  const ALLOWED_PACKAGES = new Set(["vue", "pinia"]);

  test("import only the window's own modules, Vue, Pinia and the website files declared as desktop inputs", () => {
    const found = components(ui);
    expect(found.length).toBeGreaterThan(10);
    const offending: string[] = [];
    for (const file of found) {
      for (const specifier of importsOf(file)) {
        if (specifier.startsWith(".")) {
          const target = path.relative(REPO, path.resolve(path.dirname(file), specifier));
          // Outside the window, only the website files the CI router declares as desktop inputs.
          if (!target.startsWith("apps/desktop/ui/") && !DESKTOP_WEBSITE_INPUTS.includes(target)) offending.push(`${path.relative(REPO, file)} → ${specifier}`);
        } else if (!ALLOWED_PACKAGES.has(specifier) && !ONLY_IN[path.relative(REPO, file)]?.has(specifier))
          offending.push(`${path.relative(REPO, file)} → ${specifier}`);
      }
    }
    expect(offending).toEqual([]);
  });

  test("the extraction sees what it must refuse", () => {
    const probe = path.join(scratch, "Probe.vue");
    writeFileSync(
      probe,
      '<script setup lang="ts">\nimport { invoke } from "@tauri-apps/api/core";\nimport { spawn } from "node:child_process";\nimport type { X } from "../../engine/routes.ts";\nconst m = await import("node:fs");\n</script>\n',
    );
    expect(importsOf(probe)).toEqual(["@tauri-apps/api/core", "node:child_process", "../../engine/routes.ts", "node:fs"]);
  });
});
