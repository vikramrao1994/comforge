import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { runArchitecture } from "../src/architecture.ts";
import { parseArchitecturePolicy } from "../src/policy.ts";
import { scaffoldArchitecture, scaffoldHygiene, scaffoldSecurity } from "../src/scaffold.ts";
import { parseSecurityPolicy } from "../src/security/policy.ts";
import { type GitFixture, gitFixture } from "./securityRepo.ts";

const fixtures: GitFixture[] = [];
afterEach(() => {
  for (const f of fixtures.splice(0)) f.cleanup();
});
const repo = (files: Record<string, string>) => {
  const fx = gitFixture(files);
  fixtures.push(fx);
  return fx;
};

const TS = {
  "package.json": '{ "name": "app", "type": "module" }\n',
  "tsconfig.json": '{ "compilerOptions": { "strict": true } }\n',
  "src/api/index.ts":
    'import { save } from "../store/index.ts";\nexport const api = () => save();\n',
  "src/store/index.ts": "export const save = () => 1;\n",
  "src/util/index.ts": "export const id = <T>(x: T) => x;\n",
  "index.ts": 'export * from "./src/api/index.ts";\n',
};

describe("policy scaffolds", () => {
  test("architecture records today's imports, so the scaffold passes on adoption", async () => {
    const fx = repo(TS);
    const s = await scaffoldArchitecture(fx.repo(), ["typescript"]);
    if (!("text" in s)) throw new Error(s.reason);
    const policy = JSON.parse(s.text);
    expect(policy.domains).toEqual([
      { id: "api", root: "src/api", description: "Code under src/api/.", mayImport: ["store"] },
      { id: "store", root: "src/store", description: "Code under src/store/.", mayImport: [] },
      { id: "util", root: "src/util", description: "Code under src/util/.", mayImport: [] },
    ]);
    const report = await runArchitecture({
      repo: fx.repo(),
      loaded: parseArchitecturePolicy(s.text, s.path),
      mode: "validate",
    });
    expect(report.outcome).toBe("pass");
  });

  test("architecture is deterministic and reports what it cannot scaffold", async () => {
    const fx = repo(TS);
    const a = await scaffoldArchitecture(fx.repo(), ["typescript"]);
    const b = await scaffoldArchitecture(fx.repo(), ["typescript"]);
    expect(a).toEqual(b);
    expect(await scaffoldArchitecture(fx.repo(), [])).toMatchObject({ kind: "architecture" });
    const empty = repo({ "README.md": "# x\n" });
    const none = await scaffoldArchitecture(empty.repo(), ["go"]);
    expect("reason" in none && none.reason).toContain("no source directories");
  });

  test.skipIf(spawnSync("go", ["version"]).status !== 0)(
    "go: domains under internal/ and cmd/ with their current imports",
    async () => {
      const fx = repo({
        "go.mod": "module example.com/hookrelay\n\ngo 1.22\n",
        "cmd/hookrelay/main.go":
          'package main\n\nimport "example.com/hookrelay/internal/service"\n\nfunc main() { service.Run() }\n',
        "internal/service/service.go":
          'package service\n\nimport "example.com/hookrelay/internal/delivery"\n\nfunc Run() { delivery.Send() }\n',
        "internal/delivery/delivery.go": "package delivery\n\nfunc Send() {}\n",
      });
      const s = await scaffoldArchitecture(fx.repo(), ["go"]);
      if (!("text" in s)) throw new Error(s.reason);
      const ids = JSON.parse(s.text).domains.map(
        (d: { id: string; mayImport: string[] }) => `${d.id}:${d.mayImport.join(",")}`,
      );
      expect(ids).toEqual(["cmd:service", "delivery:", "service:delivery"]);
    },
  );

  test("hygiene and security are valid, language-aware and include the policy-change gate", () => {
    const fx = repo({
      ...TS,
      "comforge.config.json": "{}\n",
      ".github/workflows/ci.yml": "on: push\n",
    });
    const h = scaffoldHygiene(fx.repo(), ["typescript"], ["comforge.security.json"]);
    const hygiene = JSON.parse(h.text);
    expect(hygiene.files.ignoreDirectories).toContain("node_modules");
    expect(hygiene.pathSets.governance.map((e: { path: string }) => e.path)).toEqual([
      "comforge.config.json",
      "comforge.security.json",
    ]);
    const s = scaffoldSecurity(fx.repo(), ["typescript"]);
    const rules = parseSecurityPolicy(s.text, s.path).policy.rules.map((r) => r.type);
    expect(rules).toContain("policy-change");
    expect(rules).toContain("workflows");
    expect(rules).toContain("package-manifest");
    const go = scaffoldSecurity(repo({ "go.mod": "module x\n" }).repo(), ["go"]);
    const goRules = parseSecurityPolicy(go.text, go.path).policy.rules.map((r) => r.type);
    expect(goRules).not.toContain("package-manifest");
    expect(goRules).not.toContain("workflows");
  });
});
