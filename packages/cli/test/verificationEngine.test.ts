import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as real from "@comforge/verification";
import { type VerificationOptions, verification } from "../src/commands/verification.ts";
import { parseConfig } from "../src/config.ts";
import type { CliError } from "../src/errors.ts";
import type { Runtime } from "../src/runtime.ts";
import { baseConfig } from "./harness.ts";

const CONFIG: { verification?: object } & Record<string, unknown> = baseConfig();
const POLICY = {
  schema: "comforge-architecture-policy/v1",
  analyzers: { typescript: { extensions: [".ts"] } },
  coverage: { require: ["typescript"] },
  domains: [
    { id: "a", root: "src/a", description: "A." },
    { id: "b", root: "src/b", description: "B.", mayImport: ["a"] },
  ],
  rules: [
    { id: "domains", type: "domain-dependencies", severity: "error" },
    { id: "cycles", type: "cycles", severity: "error" },
  ],
};

function repository(engine: object | null = { enabled: true }) {
  const dir = mkdtempSync(path.join(tmpdir(), "cli-verification-"));
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const { verification: v = {}, ...config } = CONFIG;
  writeFileSync(
    path.join(dir, "comforge.config.json"),
    JSON.stringify({ ...config, verification: { ...v, ...(engine && { engine }) } }),
  );
  writeFileSync(path.join(dir, "comforge.architecture.json"), JSON.stringify(POLICY));
  mkdirSync(path.join(dir, "src/a"), { recursive: true });
  mkdirSync(path.join(dir, "src/b"), { recursive: true });
  writeFileSync(path.join(dir, "src/a/x.ts"), "export const a = 1;\n");
  writeFileSync(
    path.join(dir, "src/b/y.ts"),
    'import { a } from "../a/x.ts";\nexport const b = a;\n',
  );
  git("init", "-q");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "one");
  const rt = {
    cwd: dir,
    env: process.env,
    run: (c: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) => {
      const r = spawnSync(c, args, {
        cwd: o.cwd ?? dir,
        encoding: "utf8",
        ...(o.env && { env: o.env }),
      });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
  } as unknown as Runtime;
  return { dir, rt };
}

type Over = Partial<real.VerificationReport>;
/** An engine that answers what a test says, and remembers what it was asked. */
function fake(answer: (input: real.VerificationInput) => Over = () => ({}), state = "ready") {
  const asked: real.VerificationInput[] = [];
  const engine: real.VerificationEngine = {
    inspect: async () =>
      ({
        state,
        detail: state,
        platform: "test",
        path: null,
        sha256: null,
        version: null,
        containment: "none",
      }) as real.EngineStatus,
    verify: async (input, limits) => {
      asked.push(input);
      return {
        outcome: "proved",
        reason: null,
        detail: "",
        model: input.model,
        head: input.head,
        bounds: input.bounds,
        limits,
        complete: true,
        states: 2,
        transitions: 1,
        property: null,
        witness: [],
        imports: [],
        circles: [],
        gaps: [],
        ...answer(input),
      } as real.VerificationReport;
    },
  };
  return { asked, engine: () => engine };
}
const run = (rt: Runtime, o: Partial<VerificationOptions>) =>
  verification(rt, { action: "check", scope: "all", ...o }) as Promise<{
    result: Record<string, unknown> & { results: Record<string, unknown>[] };
    exit?: number;
  }>;

describe("comforge verification", () => {
  test("is off by default: nothing is asked, started or passed", async () => {
    for (const engine of [null, {}, { enabled: false }]) {
      const f = fake();
      const r = await run(repository(engine).rt, f);
      expect([r.result.state, r.result.outcome, r.exit, f.asked.length]).toEqual([
        "disabled",
        "not-run",
        4,
        0,
      ]);
      expect(
        (await run(repository(engine).rt, { ...f, action: "doctor", scope: undefined })).exit,
      ).toBe(4);
    }
  });

  test("an engine that is not ready is told apart, and is no pass", async () => {
    for (const state of ["missing", "unsupported", "incompatible", "error"]) {
      const f = fake(() => ({}), state);
      const r = await run(repository().rt, f);
      expect([r.result.state, r.result.outcome, r.exit, f.asked.length]).toEqual([
        state,
        "not-run",
        4,
        0,
      ]);
    }
  });

  test("all scopes proved is 0; the graph is the repository's own at its commit", async () => {
    const { rt, dir } = repository();
    const f = fake();
    const r = await run(rt, f);
    expect([r.result.outcome, r.exit]).toEqual(["proved", undefined]);
    expect(new Set(f.asked.map((i) => i.model))).toEqual(new Set(real.MODEL_IDS));
    const head = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).stdout.trim();
    expect(f.asked.every((i) => i.head === head && i.weaken === 0)).toBe(true);
    expect(f.asked.find((i) => i.graph)?.graph).toMatchObject({
      files: ["src/a/x.ts", "src/b/y.ts"],
      edges: [1, 0, 0, 0],
    });
  });

  test("a counterexample is 1; whatever else is not a proof is 4, also beside proofs", async () => {
    const one = async (outcome: string) =>
      (
        await run(
          repository().rt,
          fake((i) => (i.model === "policy-relaxation/v1" ? { outcome: outcome as never } : {})),
        )
      ).exit;
    expect([
      await one("counterexample"),
      await one("inconclusive"),
      await one("unsupported"),
      await one("error"),
    ]).toEqual([1, 4, 4, 4]);
  });

  test("the graph of a changed tree, without a policy or beyond what is covered is not judged", async () => {
    const dirty = repository();
    writeFileSync(path.join(dirty.dir, "src/a/x.ts"), "export const a = 2;\n");
    const f = fake();
    const r = await run(dirty.rt, { ...f, scope: "graph" });
    expect([r.exit, r.result.outcome, f.asked.length]).toEqual([4, "incomplete", 0]);
    expect(JSON.stringify(r.result.results)).toContain("differs from the commit");
  });

  test("a graph is of the commit it names: nothing else of the tree or the environment is read as it", async () => {
    const graphOf = async (
      change: (r: ReturnType<typeof repository>) => Record<string, string> | undefined,
    ) => {
      const r = repository();
      const env = change(r);
      const f = fake((i) => ({ gaps: i.graph?.gaps ?? [] }));
      const said = await run(
        { ...r.rt, ...(env && { env: { ...process.env, ...env } }) },
        { ...f, scope: "graph" },
      );
      return { text: JSON.stringify(said.result.results), asked: f.asked, head: r };
    };
    const git = (dir: string, ...args: string[]) => {
      const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
        cwd: dir,
        encoding: "utf8",
      });
      if (r.status !== 0) throw new Error(r.stderr);
      return r.stdout.trim();
    };
    // A file that Git does not know, and that an import needs.
    const extra = await graphOf(({ dir }) => {
      writeFileSync(path.join(dir, "src/a/new.ts"), "export const n = 1;\n");
      return undefined;
    });
    expect(extra.asked[0]?.graph?.gaps).toEqual(["1 files that were read are not in the commit"]);
    // Nor are the two engines compared over it: only one of them asks what the commit has.
    const untracked = repository();
    writeFileSync(path.join(untracked.dir, "src/a/new.ts"), "export const n = 1;\n");
    const compared = await run(untracked.rt, {
      ...fake(),
      action: "compare",
      scope: undefined,
      cases: "0",
    });
    expect(compared.result.repository).toMatchObject({
      result: "not-comparable",
      why: expect.stringContaining("not in the commit"),
    });
    // A change that Git was told not to look at.
    const hidden = await graphOf(({ dir }) => {
      git(dir, "update-index", "--assume-unchanged", "src/a/x.ts");
      writeFileSync(path.join(dir, "src/a/x.ts"), "export const a = 3;\n");
      return undefined;
    });
    expect([hidden.asked.length, hidden.text]).toEqual([
      0,
      expect.stringContaining("differ from the commit"),
    ]);
    // A policy that the commit does not have, one that a replaced commit hides, a change that a hook denies.
    const POLICY_FILE = "comforge.architecture.json";
    const loose = JSON.stringify({
      ...POLICY,
      domains: POLICY.domains.map((d) => ({ ...d, mayImport: ["a", "b"] })),
    });
    const refused: [string, (dir: string) => void][] = [
      [
        "is not in the commit",
        (dir) => {
          git(dir, "rm", "-q", "--cached", POLICY_FILE);
          git(dir, "commit", "-qm", "without");
          writeFileSync(path.join(dir, POLICY_FILE), loose);
        },
      ],
      [
        "differs from the commit",
        (dir) => {
          const own = git(dir, "rev-parse", "HEAD");
          writeFileSync(path.join(dir, POLICY_FILE), loose);
          git(dir, "commit", "-qam", "loose");
          const other = git(dir, "rev-parse", "HEAD");
          git(dir, "reset", "-q", "--soft", own);
          git(dir, "replace", own, other);
        },
      ],
      [
        "differ from the commit",
        (dir) => {
          const hook = path.join(dir, ".git", "says-nothing-changed");
          writeFileSync(hook, "#!/bin/sh\nprintf 'token\\0'\n", { mode: 0o755 });
          git(dir, "config", "core.fsmonitor", hook);
          git(dir, "config", "core.trustctime", "false");
          git(dir, "update-index", "--skip-worktree", "src/a/x.ts");
          writeFileSync(path.join(dir, "src/a/x.ts"), "export const a = 9;\n");
        },
      ],
    ];
    for (const [words, change] of refused) {
      const r = await graphOf(({ dir }) => void change(dir) as undefined);
      expect([r.asked.length, r.text]).toEqual([0, expect.stringContaining(words)]);
    }
    // A file of the commit that is not there, as in a sparse checkout, and a config that the policy names.
    const sparse = await graphOf(({ dir }) => {
      git(dir, "sparse-checkout", "set", "--no-cone", "/*", "!src/b/y.ts");
      return undefined;
    });
    expect([sparse.asked.length, sparse.text]).toEqual([
      0,
      expect.stringContaining("are not there"),
    ]);
    const mapped = await graphOf(({ dir }) => {
      const named = {
        ...POLICY,
        analyzers: { typescript: { ...POLICY.analyzers.typescript, tsconfig: "app.json" } },
      };
      const paths = (to: string) => JSON.stringify({ compilerOptions: { paths: { "@/q": [to] } } });
      writeFileSync(path.join(dir, POLICY_FILE), JSON.stringify(named));
      writeFileSync(path.join(dir, "app.json"), paths("./src/b/y.ts"));
      git(dir, "add", "-A");
      git(dir, "commit", "-qm", "mapped");
      git(dir, "update-index", "--assume-unchanged", "app.json");
      writeFileSync(path.join(dir, "app.json"), paths("./src/a/x.ts"));
      return undefined;
    });
    expect([mapped.asked.length, mapped.text]).toEqual([
      0,
      expect.stringContaining("differ from the commit"),
    ]);
    // What the commit has in a domain and nobody reads is told: a link is a gap.
    const linked = await graphOf(({ dir }) => {
      symlinkSync("x.ts", path.join(dir, "src/a/link.ts"));
      writeFileSync(path.join(dir, "src/a/more.mts"), "export const m = 1;\n");
      git(dir, "add", "-A");
      git(dir, "commit", "-qm", "more");
      return undefined;
    });
    expect(linked.asked[0]?.graph?.gaps).toEqual([
      "1 links or submodules in a domain, which nobody follows",
    ]);
    // A name that no analyzer reads.
    const odd = await graphOf(({ dir }) => {
      writeFileSync(path.join(dir, "src/a/k\nx.ts"), 'import "../b/y.ts";\n');
      git(dir, "add", "-A");
      git(dir, "commit", "-qm", "two");
      return undefined;
    });
    expect([odd.asked.length, odd.text]).toEqual([0, expect.stringContaining("control character")]);
    // Another repository in the environment.
    const other = repository();
    writeFileSync(path.join(other.dir, "more"), "x");
    git(other.dir, "add", "-A");
    git(other.dir, "commit", "-qm", "another");
    let own = "";
    const sent = await graphOf(({ dir }) => {
      own = git(dir, "rev-parse", "HEAD");
      return { GIT_DIR: path.join(other.dir, ".git"), GIT_WORK_TREE: other.dir };
    });
    expect(sent.asked[0]?.head).toBe(own);
  }, 30_000);

  test("a proof about a graph says only what was asked, and what the policy let pass", async () => {
    const { rt, dir } = repository();
    const only = { ...POLICY, rules: [POLICY.rules[0]] };
    writeFileSync(path.join(dir, "comforge.architecture.json"), JSON.stringify(only));
    writeFileSync(path.join(dir, "src/a/x.ts"), 'import "./gone.ts";\nexport const a = 1;\n');
    spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qam", "two"],
      { cwd: dir },
    );
    const r = await run(rt, { ...fake(), scope: "graph" });
    expect(r.result.results[0]).toMatchObject({
      says: "no import breaks the domain rule, by the facts the analyzers gave",
      tolerated: ["1 unresolved imports"],
    });
  }, 20_000);

  test("compare: agreement is 0, a disagreement is 1 with the smallest graph that has it", async () => {
    const { rt } = repository();
    const judge = (input: real.VerificationInput): Over => {
      // An oracle that misses every import of a domain it may not have, and sees all circles.
      const g = input.graph as real.GraphInput;
      return { outcome: "proved", states: g.files.length, gaps: [] };
    };
    const r = await run(rt, {
      ...fake(judge),
      action: "compare",
      scope: undefined,
      cases: "6",
      seed: "232",
    });
    expect([r.exit, r.result.outcome]).toEqual([1, "disagree"]);
    const found = r.result.reproducer as { smallest: real.Case; comparison: { result: string } };
    expect(found.comparison.result).toBe("disagree");
    expect(found.smallest.graph.edges.length).toBeLessThanOrEqual(3);
  });

  test("wrong use is refused before anything runs", async () => {
    const { rt } = repository();
    const refused = async (o: Partial<VerificationOptions>) =>
      run(rt, { ...fake(), ...o }).then(
        () => "ran",
        (e) => (e as CliError).code,
      );
    expect(await refused({ scope: "everything" })).toBe("usage");
    expect(await refused({ scope: undefined })).toBe("usage");
    expect(await refused({ action: "compare", scope: "policy" })).toBe("usage");
    expect(await refused({ action: "compare", scope: "graph", seed: "-1" })).toBe("usage");
    expect(await refused({ action: "compare", scope: "graph", cases: "99999" })).toBe("usage");
    expect(
      await refused({
        loader: {
          resolve: () => {
            throw new Error("no");
          },
          load: async () => ({}),
        },
      }),
    ).toBe("usage");
    expect(await refused({ loader: { resolve: (s) => s, load: async () => ({}) } })).toBe("io");
  });

  test("a signal that ends the command ends the engine, and leaves no copy of it", async () => {
    const { dir } = repository();
    const own = mkdtempSync(path.join(tmpdir(), "cli-verification-engine-"));
    const engine = path.join(own, "engine");
    // The first question is the probe, answered well; the next is never answered.
    const answer = `{"protocol":1,"engine":"${real.ENGINE.version}","id":"","model":"","outcome":"proved","reason":"","property":"","guards":[],"states":1,"transitions":1,"depth":1,"relevant":1,"witness":[],"graph":null}`;
    writeFileSync(
      engine,
      `#!/bin/sh\nif [ -e ${own}/asked ]; then echo $$ > ${own}/pid; pwd > ${own}/cwd; exec /bin/sleep 60; fi\n: > ${own}/asked\nprintf '%s' '${answer}'\n`,
      { mode: 0o755 },
    );
    const settingsFile = path.join(own, "verification.json");
    const sha256 = createHash("sha256").update(readFileSync(engine)).digest("hex");
    writeFileSync(
      settingsFile,
      JSON.stringify({ schema: real.SETTINGS_SCHEMA, path: engine, sha256 }),
      { mode: 0o600 },
    );
    const command = path.join(import.meta.dir, "../src/commands/verification.ts");
    const script = `
      const { verification } = await import(${JSON.stringify(command)});
      const { createEngine } = await import(${JSON.stringify(path.join(import.meta.dir, "../../verification/src/index.ts"))});
      const { spawnSync } = await import("node:child_process");
      const rt = { cwd: ${JSON.stringify(dir)}, env: process.env, run: (c, a, o) => { const r = spawnSync(c, a, { cwd: o?.cwd, encoding: "utf8" }); return { status: r.status, stdout: r.stdout, stderr: r.stderr }; } };
      const r = await verification(rt, { action: "check", scope: "policy", settingsFile: ${JSON.stringify(settingsFile)},
        // The stand-in is a shell script, which a contained engine could not be.
        engine: (o) => createEngine({ ...o, containment: "none" }) });
      console.log(r.exit, r.result.results[0].report.reason);`;
    const child = spawn(process.execPath, ["-e", script], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    const until = async (ready: () => boolean) => {
      for (let i = 0; i < 200 && !ready(); i++) await Bun.sleep(50);
      expect(ready()).toBe(true);
    };
    await until(
      () => existsSync(path.join(own, "cwd")) && readFileSync(path.join(own, "cwd"), "utf8") !== "",
    );
    const pid = Number(readFileSync(path.join(own, "pid"), "utf8"));
    const copy = readFileSync(path.join(own, "cwd"), "utf8").trim();
    const ended = new Promise((resolve) => child.on("close", resolve));
    child.kill("SIGTERM");
    await ended;
    expect(out.trim()).toBe("4 cancelled");
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await until(() => !alive());
    expect(existsSync(copy)).toBe(false);
  });

  test("the configuration can neither name a program, nor require a proof, nor choose the models", () => {
    const { verification: v = {}, ...config } = CONFIG;
    const accepts = (engine: object) => {
      try {
        parseConfig(JSON.stringify({ ...config, verification: { ...v, engine } }), "test");
        return true;
      } catch {
        return false;
      }
    };
    expect(accepts({ enabled: true, limits: { timeoutMs: 5000 } })).toBe(true);
    for (const bad of [
      { path: "/bin/sh" },
      { mode: "required" },
      { models: [] },
      { id: "other" },
      { limits: { timeoutMs: 1 } },
    ])
      expect(accepts({ enabled: true, ...bad })).toBe(false);
    // Without the setting a configuration is what it was before there was one.
    expect(parseConfig(JSON.stringify(CONFIG), "test").verification).not.toHaveProperty("engine");
  });
});
