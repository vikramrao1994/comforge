import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as real from "@comforge/verification";
import { parseArgs, runCommand } from "../src/cli.ts";
import {
  renderVerification,
  type VerificationOptions,
  verification,
} from "../src/commands/verification.ts";
import { verificationEvidence } from "../src/commands/verificationEvidence.ts";
import type { CliError } from "../src/errors.ts";
import type { Runtime } from "../src/runtime.ts";
import { baseConfig } from "./harness.ts";

const EXAMPLE = path.join(import.meta.dir, "../../../examples/verification-consumer");
const DOWNLOAD = "acme-download/v1";
const QUOTA = "acme-quota/v1";

function repository(engine: object | null = { enabled: true }) {
  const dir = mkdtempSync(path.join(tmpdir(), "cli-models-"));
  const git = (...args: string[]) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
    }).stdout.trim();
  const config = baseConfig() as { verification?: object } & Record<string, unknown>;
  writeFileSync(
    path.join(dir, "comforge.config.json"),
    JSON.stringify({
      ...config,
      verification: { ...config.verification, ...(engine && { engine }) },
    }),
  );
  cpSync(path.join(EXAMPLE, "comforge.models.json"), path.join(dir, "comforge.models.json"));
  cpSync(path.join(EXAMPLE, "models"), path.join(dir, "models"), { recursive: true });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "one");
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
  return { dir, rt, git };
}

/** An engine that proves everything, or what a test says of the model as it is. */
function fake(change: (model: string) => object = () => ({})) {
  const asked: string[] = [];
  const modelEngine = (o: real.ModelEngineOptions) => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), "cli-engines-")), "engines.json");
    const packs = real.parseModels(readFileSync(path.join(o.checkout, real.MODELS_FILE), "utf8"));
    if (!packs.ok) throw new Error(packs.problem);
    const [pack] = packs.packs as [real.ModelPack];
    const engine = {
      id: "acme-models",
      path: "/opt/acme",
      sha256: "0".repeat(64),
      source: real.sourceDigest(pack.engine.main, real.readSources(o.checkout, "models")),
      compiler: "blood",
      namespaces: ["acme"],
      containment: "optional",
    };
    writeFileSync(file, JSON.stringify({ schema: real.ENGINES_SCHEMA, engines: [engine] }), {
      mode: 0o600,
    });
    return real.createModelEngine({
      ...o,
      enginesFile: file,
      run: async (text) => {
        const q = JSON.parse(text);
        asked.push(`${q.model} ${q.weaken}`);
        const guards = pack.models.find((m) => m.id === q.model)?.guards ?? {};
        const breaks = q.weaken === 0 ? "redundant" : Object.values(guards)[q.weaken - 1];
        const broken = breaks !== "redundant";
        return {
          stopped: null,
          detail: "",
          stdout: JSON.stringify({
            protocol: 1,
            engine: "1.0.0",
            id: q.id,
            model: q.model,
            outcome: broken ? "counterexample" : "proved",
            reason: "",
            property: broken ? breaks : "",
            guards: Object.keys(guards),
            states: 9,
            transitions: 9,
            depth: 1,
            allowed: 1,
            refused: 1,
            witness: broken ? [{ action: "", state: "{}" }] : [],
            ...(q.weaken === 0 && change(q.model)),
          }),
        };
      },
    });
  };
  return { asked, modelEngine };
}
type Result = Record<string, unknown> & { results: real.ModelReport[]; packs: real.PackStatus[] };
const run = (rt: Runtime, o: Partial<VerificationOptions>) =>
  verification(rt, { action: "check", ...o }) as Promise<{ result: Result; exit?: number }>;

describe("comforge verification, a repository's own models", () => {
  test("all of them, or those that are named: each with its guards, of this commit", async () => {
    const { rt, git } = repository();
    const f = fake();
    const all = await run(rt, { ...f, scope: "consumer" });
    expect([all.exit, all.result.outcome, all.result.head]).toEqual([
      undefined,
      "proved",
      git("rev-parse", "HEAD"),
    ]);
    expect(all.result.results.map((r) => r.model.id)).toEqual([DOWNLOAD, QUOTA]);
    expect(f.asked.length).toBe(5 + 3);
    const one = await run(rt, { ...fake(), models: [QUOTA] });
    expect([one.exit, one.result.results.length, one.result.notAsked]).toEqual([
      undefined,
      1,
      [DOWNLOAD],
    ]);
    expect(renderVerification(one.result)).toContain(`not asked: ${DOWNLOAD}`);
    // What was written is what the reader accepts, for an artifact as well.
    const text = JSON.stringify(all.result);
    expect(real.readEvidence(text)).toMatchObject({ state: "read" });
    expect(await verificationEvidence(text, { enabled: true })).toMatchObject({ state: "read" });
    expect(await verificationEvidence(text, { enabled: false })).toMatchObject({
      state: "unavailable",
    });
  });

  test("off, without models, with a bad file, or with a model that is gone: not run, exit 4", async () => {
    const state = async (
      r: ReturnType<typeof repository>,
      o: Partial<VerificationOptions> = {},
    ) => {
      const f = fake();
      const said = await run(r.rt, { ...f, scope: "consumer", ...o });
      expect([said.exit, said.result.outcome, f.asked.length]).toEqual([4, "not-run", 0]);
      return said.result.state;
    };
    expect(await state(repository(null))).toBe("disabled");
    expect(await state(repository({ enabled: false }))).toBe("disabled");
    const none = repository();
    rmSync(path.join(none.dir, "comforge.models.json"));
    expect(await state(none)).toBe("no-models");
    const bad = repository();
    writeFileSync(path.join(bad.dir, "comforge.models.json"), "{}");
    expect(await state(bad)).toBe("refused");
    // The gate's command names the model, so a candidate cannot take it out unnoticed.
    expect(await state(repository(), { scope: undefined, models: [DOWNLOAD, "acme-x/v1"] })).toBe(
      "unknown-model",
    );
  });

  test("a report is of a commit: whatever differs from it is not asked about", async () => {
    const changes: ((r: ReturnType<typeof repository>) => void)[] = [
      ({ dir }) => writeFileSync(path.join(dir, "models/src/quota.blood"), "namespace acme\n"),
      ({ dir }) => writeFileSync(path.join(dir, "models/src/new.blood"), "namespace acme\n"),
      ({ dir }) => rmSync(path.join(dir, "models/src/quota.blood")),
      ({ dir }) => {
        const file = path.join(dir, "comforge.models.json");
        writeFileSync(file, `${readFileSync(file, "utf8")}\n`);
      },
      ({ dir, git }) => {
        git("update-index", "--assume-unchanged", "models/src/quota.blood");
        writeFileSync(path.join(dir, "models/src/quota.blood"), "namespace acme\n");
      },
    ];
    for (const change of changes) {
      const r = repository();
      change(r);
      const f = fake();
      const said = await run(r.rt, { ...f, scope: "consumer" });
      expect([said.exit, said.result.state, f.asked.length]).toEqual([4, "not-this-commit", 0]);
    }
  });

  test("an answer is of the bytes that the commit has, also when they are swapped meanwhile and put back", async () => {
    // Another engine is registered for the changed sources, so that nothing else would stop it.
    const r = repository();
    const file = path.join(r.dir, "models/src/quota.blood");
    const own = readFileSync(file, "utf8");
    const f = fake();
    const said = await run(r.rt, {
      scope: "consumer",
      modelEngine: (o) => {
        writeFileSync(file, "namespace acme\n");
        const engine = f.modelEngine(o);
        return {
          ...engine,
          verify: async (...asked) => {
            writeFileSync(file, "namespace acme\n");
            const report = await engine.verify(...asked);
            writeFileSync(file, own);
            return report;
          },
        };
      },
    });
    expect([said.exit, said.result.state]).toEqual([4, "not-this-commit"]);
    // The description, changed when it is read and restored before the commit is listed.
    const d = repository();
    const models = path.join(d.dir, "comforge.models.json");
    const before = readFileSync(models, "utf8");
    writeFileSync(models, before.replace("a download link", "NOT IN THE COMMIT"));
    const late = {
      ...d.rt,
      run: (c: string, args: string[], o: object) => {
        if (args[0] === "ls-tree") writeFileSync(models, before);
        return d.rt.run(c, args, o);
      },
    } as Runtime;
    const swapped = await run(late, { ...fake(), scope: "consumer" });
    expect([swapped.exit, swapped.result.state]).toEqual([4, "not-this-commit"]);
    // The repository's name is the commit's as well.
    const c = repository();
    const config = path.join(c.dir, "comforge.config.json");
    writeFileSync(config, `${readFileSync(config, "utf8")}\n`);
    expect((await run(c.rt, { ...fake(), scope: "consumer" })).result.state).toBe(
      "not-this-commit",
    );
  });

  test("--model may be given twice, and none of them is lost", async () => {
    const { rt } = repository();
    const args = ["verification", "check", "--model", "acme-x/v1", "--model", `${QUOTA},acme-y/v1`];
    const said = (await runCommand(parseArgs(args), rt)) as { result: Result; exit?: number };
    expect([said.exit, said.result.detail]).toEqual([
      4,
      expect.stringContaining("acme-x/v1, acme-y/v1"),
    ]);
  });

  test("a counterexample is 1 and is told step by step; a doubt is 4", async () => {
    const { rt } = repository();
    const found = await run(rt, {
      ...fake((m) =>
        m === DOWNLOAD
          ? {
              outcome: "counterexample",
              property: "sent-twice",
              witness: [
                { action: "", state: "{}" },
                { action: "it is sent again", state: "{}" },
              ],
            }
          : {},
      ),
      scope: "consumer",
    });
    expect([found.exit, found.result.outcome]).toEqual([1, "counterexample"]);
    expect(renderVerification(found.result)).toContain("1. it is sent again");
    const doubt = await run(rt, { ...fake(() => ({ allowed: 0 })), scope: "consumer" });
    expect([doubt.exit, doubt.result.outcome]).toEqual([4, "incomplete"]);
  });

  test("list starts nothing, also when it is off, and says who answers for what", async () => {
    const { rt } = repository(null);
    const f = fake();
    const r = await run(rt, { action: "list", modelEngine: f.modelEngine });
    expect([r.exit, r.result.state, r.result.enabled, f.asked.length]).toEqual([
      undefined,
      "listed",
      false,
      0,
    ]);
    expect(r.result.packs[0]).toMatchObject({ namespace: "acme", state: "registered" });
    const nobody = await run(rt, { action: "list", enginesFile: "/nonexistent/engines.json" });
    expect(nobody.result.packs[0]).toMatchObject({
      state: "unavailable",
      reason: "engine-missing",
    });
    expect(renderVerification(nobody.result)).toContain("engine-missing");
    expect(renderVerification(nobody.result)).toContain("OFF:");
  });

  test("the built-in scopes do not notice the file: all is what it was", async () => {
    expect(real.SCOPES).toEqual(["graph", "policy", "dispatcher"]);
    const { rt } = repository();
    const said = await run(rt, { scope: "all", settingsFile: "/nonexistent/verification.json" });
    expect(said.result).toMatchObject({ schema: "comforge-verification-run/v1", state: "missing" });
  });

  test("flags that do not belong together are refused, and none can name a program", async () => {
    const { rt } = repository();
    const code = (...args: string[]) =>
      runCommand(parseArgs(["verification", ...args]), rt).then(
        () => "ran",
        (e: CliError) => e.message,
      );
    const said = await Promise.all([
      code("list", "--scope", "consumer"),
      code("doctor", "--model", DOWNLOAD),
      code("check", "--scope", "graph", "--model", DOWNLOAD),
      code("check", "--model", ","),
      code("check", "--scope", "consumer", "--out", "x"),
      code("check", "--scope", "consumer", "--engine", "/bin/sh"),
      code("check", "acme-models"),
      code("build"),
      code("build", "other", "--archive", "a", "--out", "b"),
      code("build", "--archive", "comforge.models.json", "--out", "../never-built"),
    ]);
    expect(said).toEqual([
      expect.stringContaining("takes no --scope"),
      expect.stringContaining("--model applies to"),
      expect.stringContaining("--scope consumer"),
      expect.stringContaining("one or more"),
      expect.stringContaining("--archive and --out"),
      expect.stringContaining("not an option"),
      expect.stringContaining("verification <"),
      expect.stringContaining("--archive FILE --out FILE"),
      expect.stringContaining("no engine other"),
      expect.stringMatching(/SHA-256|no pinned compiler/),
    ]);
    expect(existsSync(path.join(rt.cwd, "../never-built"))).toBe(false);
  });
});

const built = process.env.COMFORGE_VERIFICATION_TEST_MODELS;
test.skipIf(!built)("the example, in its real engine, through the command", async () => {
  const { rt, dir } = repository();
  const program = built as string;
  const file = path.join(mkdtempSync(path.join(tmpdir(), "cli-engines-")), "engines.json");
  const engine = {
    id: "acme-models",
    path: program,
    sha256: createHash("sha256").update(readFileSync(program)).digest("hex"),
    source: real.sourceDigest("acme.main", real.readSources(dir, "models")),
    compiler: real.COMPILER,
    namespaces: ["acme"],
  };
  writeFileSync(file, JSON.stringify({ schema: real.ENGINES_SCHEMA, engines: [engine] }), {
    mode: 0o600,
  });
  const r = await run(rt, { scope: "consumer", enginesFile: file });
  expect([r.exit, r.result.outcome]).toEqual([undefined, "proved"]);
  expect(r.result.results.map((x) => x.states)).toEqual([51, 23]);
});
