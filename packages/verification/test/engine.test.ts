import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  cacheKey,
  createEngine,
  type EngineOptions,
  exitStatus,
  inputDigest,
  isCurrent,
  ReportSchema,
  type Run,
  readSettings,
  removeStages,
} from "../src/index.ts";
import { digest, graph, input, limits, place, reply, scripted, settingsFor } from "./fixtures.ts";

// A place of its own for private copies: other runs on this computer make them too.
process.env.TMPDIR = place();
const shelf = () => path.join(tmpdir(), `comforge-engine-copies-${process.getuid?.()}`);

const answering = (body: unknown, over: Partial<EngineOptions> = {}) =>
  createEngine({
    settingsFile: settingsFor("/opt/engine", "0".repeat(64)),
    checkout: null,
    platform: "darwin-arm64",
    run: async (asked): Promise<Run> => ({
      stopped: null,
      detail: "",
      // Like the engine, it gives back the question's name, unless a test says another.
      stdout:
        typeof body === "string"
          ? body
          : JSON.stringify(
              body !== null && typeof body === "object" && !Array.isArray(body)
                ? { id: JSON.parse(asked).id, ...body }
                : body,
            ),
    }),
    ...over,
  });
const graphReply = (over: Record<string, unknown> = {}, facts: Record<string, unknown> = {}) =>
  reply({
    model: "graph-policy/v1",
    graph: {
      imports: [],
      circles: [],
      gaps: [],
      files: 2,
      edges: 1,
      judged_edges: 1,
      broken: false,
      ...facts,
    },
    ...over,
  });

describe("what counts as a proof", () => {
  test("an answer that its own question rules out is no proof", async () => {
    const asked = (facts: object, body: object) =>
      answering(body).verify(input("graph-policy/v1", { graph: graph(facts) }), limits());
    const good = await asked({}, graphReply({ relevant: 1 }));
    expect(good.outcome).toBe("proved");
    const bad = [
      await asked({ gaps: ["7 parse failures"] }, graphReply({ relevant: 1 })),
      await asked({ required: ["typescript", "go"] }, graphReply({ relevant: 1 })),
      await asked({}, graphReply({ relevant: 1 }, { judged_edges: 0 })),
      await asked(
        {},
        graphReply({ relevant: 1, witness: [{ action: "x", policy: {}, dispatcher: null }] }),
      ),
    ];
    expect(bad.map((r) => [r.outcome, r.reason])).toEqual(
      bad.map(() => ["error", "malformed-reply"]),
    );
    const nameless = await answering(reply({ guards: [""] })).verify(
      input("policy-relaxation/v1", { weaken: 1 }),
      limits(),
    );
    expect(nameless.weakened).toBe("guard 1");
    expect(exitStatus([{ outcome: "proved", weakened: "" }])).toBe(4);
  });

  test("a complete walk that met the property's subject, and nothing less", async () => {
    const r = await answering(reply()).verify(input(), limits());
    expect(r).toMatchObject({ outcome: "proved", complete: true, reason: null, states: 10 });
    expect(ReportSchema.parse(r)).toEqual(r);
  });

  test("an answer whose own numbers do not support it is not one", async () => {
    const ask = (over: Record<string, unknown>, l = {}) =>
      answering(reply(over)).verify(input(), limits(l));
    expect(await ask({ relevant: 0 })).toMatchObject({
      outcome: "inconclusive",
      reason: "empty-subject",
      complete: false,
    });
    expect(await ask({ states: 11 }, { maxStates: 10 })).toMatchObject({
      outcome: "inconclusive",
      reason: "state-limit",
    });
    expect(await ask({ witness: [{ action: "x", policy: {}, dispatcher: null }] })).toMatchObject({
      outcome: "error",
    });
    expect(await ask({ outcome: "counterexample", property: "p" })).toMatchObject({
      outcome: "error",
    });
    expect(await ask({ outcome: "inconclusive", states: 5 }, { maxStates: 5 })).toMatchObject({
      outcome: "inconclusive",
      reason: "state-limit",
      complete: false,
    });
  });

  test("an answer about something else is an error: another model, engine, protocol or graph", async () => {
    const g = input("graph-policy/v1", { graph: graph() });
    const cases: [unknown, ReturnType<typeof input>, string][] = [
      [reply({ model: "dispatcher-lifecycle/v1" }), input(), "identity-mismatch"],
      [reply({ engine: "9.9.9" }), input(), "engine-incompatible"],
      [reply({ protocol: 2 }), input(), "malformed-reply"],
      [graphReply({}, { files: 1 }), g, "identity-mismatch"],
      [graphReply({}, { edges: 0 }), g, "identity-mismatch"],
      [graphReply({}, { gaps: ["go is missing"] }), g, "malformed-reply"],
      [reply({ model: "graph-policy/v1" }), g, "malformed-reply"],
    ];
    for (const [body, asked, reason] of cases)
      expect(await answering(body).verify(asked, limits())).toMatchObject({
        outcome: "error",
        reason,
      });
  });

  test("an answer that contradicts itself or belongs to another question is an error", async () => {
    const g = input("graph-policy/v1", { graph: graph() });
    const cases: [unknown, ReturnType<typeof input>][] = [
      [reply({ states: 0, relevant: 0 }), input()],
      [reply({ states: 5, relevant: 6 }), input()],
      [reply({ property: "job custom:x" }), input()],
      [reply({ reason: "the state limit was reached" }), input()],
      [reply({ id: "0".repeat(64) }), input()],
      [graphReply({}, { broken: true }), g],
    ];
    for (const [body, asked] of cases)
      expect((await answering(body).verify(asked, limits())).outcome).toBe("error");
  });

  test("a graph in which no import is one that the rules are about proves nothing", async () => {
    const r = await answering(graphReply({ relevant: 0 }, { judged_edges: 0 })).verify(
      input("graph-policy/v1", { graph: graph() }),
      limits(),
    );
    expect(r).toMatchObject({ outcome: "inconclusive", reason: "empty-subject", complete: false });
  });

  test("a proof of a changed model is no success", async () => {
    const r = await answering(reply({ guards: ["candidate"] })).verify(
      input("policy-relaxation/v1", { weaken: 1 }),
      limits(),
    );
    expect([r.outcome, r.weakened, exitStatus([r])]).toEqual(["proved", "candidate", 4]);
  });

  test("a long reason still makes a report of the right form", async () => {
    const r = await answering(reply({ outcome: "unsupported", reason: "x".repeat(4000) })).verify(
      input(),
      limits(),
    );
    expect(ReportSchema.safeParse(r).success).toBe(true);
  });

  test("a malformed, extended or control-character answer is an error, and is not shown", async () => {
    for (const body of [
      "",
      "{",
      "null",
      "[]",
      reply({ extra: 1 }),
      reply({ states: -1 }),
      reply({ reason: "\u001b[2J" }),
      reply({ outcome: "pass" }),
    ]) {
      const r = await answering(body).verify(input(), limits());
      expect([r.outcome, r.reason, r.states]).toEqual(["error", "malformed-reply", 0]);
      expect(JSON.stringify(r)).not.toContain("\\u001b");
    }
  });

  test("only proofs end in 0, a counterexample in 1, everything else in 4, nothing at all too", () => {
    const of = (...o: string[]) => exitStatus(o.map((outcome) => ({ outcome }) as never));
    expect([
      of("proved"),
      of("proved", "counterexample"),
      of("inconclusive", "counterexample"),
    ]).toEqual([0, 1, 1]);
    expect([of("proved", "inconclusive"), of("unsupported"), of("error"), of()]).toEqual([
      4, 4, 4, 4,
    ]);
  });
});

describe("which engine runs", () => {
  test("none configured, another platform, unreadable, changed", async () => {
    const missing = createEngine({
      settingsFile: path.join(place(), "none.json"),
      checkout: null,
      platform: "darwin-arm64",
    });
    expect((await missing.inspect()).state).toBe("missing");
    expect(await missing.verify(input(), limits())).toMatchObject({
      outcome: "error",
      reason: "engine-missing",
    });
    const elsewhere = answering(reply(), { platform: "win32-x64" });
    expect((await elsewhere.inspect()).state).toBe("unsupported");
    expect((await elsewhere.verify(input(), limits())).outcome).toBe("unsupported");
    const gone = createEngine({
      settingsFile: settingsFor("/nonexistent/engine", "0".repeat(64)),
      checkout: null,
    });
    expect((await gone.inspect()).state).toBe("missing");
    const s = scripted("echo '{}'");
    writeFileSync(s.file, "#!/bin/sh\necho changed\n");
    const changed = createEngine({ settingsFile: s.settings, checkout: null, containment: "none" });
    expect((await changed.inspect()).state).toBe("incompatible");
    expect(await changed.verify(input(), limits())).toMatchObject({
      outcome: "error",
      reason: "engine-changed",
    });
  });

  test("an engine of another version or protocol is incompatible, a good one ready", async () => {
    expect((await answering(reply({ engine: "0.0.9" })).inspect()).state).toBe("incompatible");
    expect((await answering("hello").inspect()).state).toBe("incompatible");
    expect((await answering(reply()).inspect()).state).toBe("ready");
  });

  test("neither HOME nor a folder whose name begins with two dots chooses the engine", () => {
    // Asked in a process of its own that was started with another HOME, in each runtime.
    const module = path.join(import.meta.dir, "../src/settings.ts");
    const script = `import(${JSON.stringify(module)}).then((m) => console.log(m.settingsPath()));`;
    const entry = spawnSync(process.platform === "darwin" ? "/usr/bin/id" : "/usr/bin/getent", [
      ...(process.platform === "darwin" ? ["-P"] : ["passwd"]),
      String(process.getuid?.()),
    ]).stdout.toString();
    const own = entry.trim().split(":").at(-2) as string;
    const elsewhere = place();
    for (const runtime of [process.execPath, "node"]) {
      const r = spawnSync(runtime, ["-e", script], {
        env: { HOME: elsewhere, PATH: process.env.PATH },
        encoding: "utf8",
      });
      expect([runtime, r.stdout.trim()]).toEqual([
        runtime,
        path.join(own, ".config/comforge/verification.json"),
      ]);
    }
    const dir = place();
    const inside = path.join(dir, "..own");
    mkdirSync(inside);
    const file = settingsFor(path.join(inside, "engine"), "0".repeat(64), inside);
    expect(readSettings(file, dir).state).toBe("refused");
  });

  test("the owner's file: not a link, not another's to write, strict, and outside the repository", () => {
    const dir = place();
    const file = settingsFor("/opt/engine", "0".repeat(64), dir);
    expect(readSettings(file, null).state).toBe("read");
    expect(readSettings(file, dir)).toMatchObject({
      state: "refused",
      detail: expect.stringContaining("outside"),
    });
    expect(readSettings(settingsFor(path.join(dir, "engine"), "0".repeat(64)), dir).state).toBe(
      "refused",
    );
    symlinkSync(file, path.join(dir, "link.json"));
    expect(readSettings(path.join(dir, "link.json"), null).state).toBe("refused");
    chmodSync(file, 0o622);
    expect(readSettings(file, null).state).toBe("refused");
    for (const bad of [
      "{",
      "{}",
      JSON.stringify({
        schema: "comforge-verification-engine/v1",
        path: "engine",
        sha256: "0".repeat(64),
      }),
      JSON.stringify({
        schema: "comforge-verification-engine/v1",
        path: "/e",
        sha256: "0".repeat(64),
        args: ["-c"],
      }),
    ]) {
      const f = path.join(place(), "s.json");
      writeFileSync(f, bad, { mode: 0o600 });
      expect(readSettings(f, null).state).toBe("refused");
    }
  });
});

describe("the process", () => {
  const run = (body: string, l = {}, signal?: AbortSignal) =>
    createEngine({
      settingsFile: scripted(body).settings,
      checkout: null,
      containment: "none",
    }).verify(input(), limits(l), signal);
  const say = (body: object) =>
    `id=$(/usr/bin/sed -E 's/^.*"id":"([0-9a-f]{64})".*$/\\1/'); printf '%s' '{"id":"'"$id"'",${JSON.stringify(body).slice(1)}'`;

  test("answers over stdin and stdout, with an empty environment and a folder that is gone after", async () => {
    process.env.VERIFICATION_TEST_SECRET = "not-for-the-engine";
    const out = path.join(place(), "seen");
    mkdirSync(out);
    const r = await run(`/usr/bin/env > ${out}/env; pwd > ${out}/pwd; ${say(reply())}`);
    delete process.env.VERIFICATION_TEST_SECRET;
    expect(r.outcome).toBe("proved");
    const env = await Bun.file(`${out}/env`).text();
    expect(env).not.toContain("not-for-the-engine");
    expect(env).not.toMatch(/^(HOME|PATH=.*Users|USER)=/m);
    const where = (await Bun.file(`${out}/pwd`).text()).trim();
    expect(where).toContain("comforge-engine-");
    removeStages();
    expect(existsSync(where)).toBe(false);
  });

  test("a silent one is stopped in time, with whatever it started", async () => {
    const mark = path.join(place(), "late");
    const at = performance.now();
    const r = await run(`(sleep 1.2; echo late > ${mark}) & sleep 30`, { timeoutMs: 300 });
    expect(r).toMatchObject({ outcome: "inconclusive", reason: "timeout", complete: false });
    expect(performance.now() - at).toBeLessThan(1100);
    await Bun.sleep(1300);
    expect(existsSync(mark)).toBe(false);
  });

  test("cancelling stops it, before and while it runs", async () => {
    const c = new AbortController();
    setTimeout(() => c.abort(), 150);
    expect(await run("sleep 30", {}, c.signal)).toMatchObject({
      outcome: "inconclusive",
      reason: "cancelled",
    });
    expect(await run("sleep 30", {}, AbortSignal.abort())).toMatchObject({ reason: "cancelled" });
  });

  test("too much output, too much input, a crash and an early end are told apart", async () => {
    expect(await run("yes", { maxOutputBytes: 2048 })).toMatchObject({
      outcome: "inconclusive",
      reason: "output-limit",
    });
    expect(await run("exit 3")).toMatchObject({
      outcome: "error",
      reason: "engine-crashed",
      detail: "it ended with status 3",
    });
    expect(await run("kill -9 $$")).toMatchObject({ outcome: "error", reason: "engine-crashed" });
    const big = createEngine({
      settingsFile: scripted("true").settings,
      checkout: null,
      containment: "none",
    });
    const g = graph({ files: Array.from({ length: 200 }, (_, i) => `src/a/${i}.ts`), edges: [] });
    expect(
      await big.verify(input("graph-policy/v1", { graph: g }), limits({ maxInputBytes: 1024 })),
    ).toMatchObject({
      outcome: "inconclusive",
      reason: "input-limit",
    });
  });

  test("the private copy is checked before each run: one that was changed is replaced", async () => {
    const s = scripted(`${say(reply())}; pwd > "$0.where"`);
    const e = createEngine({ settingsFile: s.settings, checkout: null, containment: "none" });
    expect((await e.verify(input(), limits())).outcome).toBe("proved");
    const copies = () =>
      readdirSync(shelf())
        .map((f) => path.join(shelf(), f, "engine"))
        .filter((f) => existsSync(`${f}.where`));
    const [copy] = copies();
    if (!copy) throw new Error("no copy");
    chmodSync(copy, 0o700);
    writeFileSync(copy, "#!/bin/sh\necho hostile\n");
    expect((await e.verify(input(), limits())).outcome).toBe("proved");
    expect(existsSync(copy)).toBe(false);
  });

  test("what an engine leaves running ends with it, and nobody who holds its output is waited for", async () => {
    const dir = place();
    const pidOf = (name: string) => Number(readFileSync(path.join(dir, name), "utf8"));
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    // A child in its group, that holds the output open, beside an answer.
    const at = performance.now();
    const r = await run(`/bin/sleep 30 & echo $! > ${dir}/child; ${say(reply())}`);
    expect(r.outcome).toBe("proved");
    expect(performance.now() - at).toBeLessThan(10_000);
    for (let i = 0; i < 100 && alive(pidOf("child")); i++) await Bun.sleep(10);
    expect(alive(pidOf("child"))).toBe(false);
    // One with a session of its own is out of reach without containment; the limit holds all the same.
    // The limit leaves it time to start on a busy computer, and it holds the output for far longer.
    const own = `perl -MPOSIX -e 'POSIX::setsid(); open(F, ">", "${dir}/own"); print F $$; close F; sleep 60' &`;
    const started = performance.now();
    const late = await run(`${own} sleep 30`, { timeoutMs: 5000 });
    expect(late.reason).toBe("timeout");
    expect(performance.now() - started).toBeLessThan(20_000);
    process.kill(pidOf("own"), "SIGKILL");
  }, 45_000);

  test("the memory of what it started counts as its own", async () => {
    const hungry = `perl -e '$x = "x" x (300 * 1024 * 1024); sleep 20' & wait`;
    const r = await run(hungry, { maxMemoryMiB: 128, timeoutMs: 15_000 });
    expect(r.reason).toBe("memory-limit");
  }, 30_000);

  test("a copy of a process that was killed outright is removed by the next one, another's is not", async () => {
    const died = spawnSync("/bin/sh", ["-c", "echo $$"], { encoding: "utf8" }).stdout.trim();
    const [old, others] = [died, String(process.ppid)].map((pid) => {
      const folder = path.join(shelf(), `${pid}-test`);
      mkdirSync(folder, { recursive: true });
      return folder;
    }) as [string, string];
    removeStages();
    await run(say(reply()));
    expect([existsSync(old), existsSync(others)]).toEqual([false, true]);
  }, 20_000);

  test("a folder of copies that somebody else could write to is not used, and nothing in it is touched", async () => {
    removeStages();
    const kept = process.env.TMPDIR;
    process.env.TMPDIR = place();
    try {
      mkdirSync(shelf());
      chmodSync(shelf(), 0o777);
      mkdirSync(path.join(shelf(), "999999-old"));
      expect((await run(say(reply()))).outcome).toBe("proved");
      expect(readdirSync(shelf())).toEqual(["999999-old"]);
      const others = readdirSync(tmpdir()).filter((f) => /^comforge-engine-(?!copies)/.test(f));
      expect(others).toHaveLength(1);
      removeStages();
    } finally {
      process.env.TMPDIR = kept;
    }
  }, 20_000);

  test("a look at the settings starts nothing, and says so", async () => {
    const dir = place();
    const s = scripted(`: > ${dir}/started; ${say(reply())}`);
    const e = createEngine({ settingsFile: s.settings, checkout: null, containment: "none" });
    expect(await e.inspect({ start: false })).toMatchObject({
      state: "disabled",
      containment: null,
    });
    expect(existsSync(path.join(dir, "started"))).toBe(false);
    expect((await e.inspect()).containment).toBe("none");
  }, 20_000);

  test("leaves no folder behind", async () => {
    const folders = () => readdirSync(shelf());
    removeStages();
    const before = folders();
    await run(say(reply()));
    expect(folders().length).toBe(before.length + 1);
    removeStages();
    expect(folders()).toEqual(before);
  });
});

describe("reuse", () => {
  test("a result is current only for the same head, question and engine", async () => {
    const r = await answering(reply()).verify(input(), limits());
    const now = {
      head: r.head,
      inputDigest: r.inputDigest,
      engineSha256: r.engine.sha256 as string,
    };
    expect(isCurrent(r, now)).toBe(true);
    expect(isCurrent(r, { ...now, head: "b".repeat(40) })).toBe(false);
    expect(isCurrent(r, { ...now, inputDigest: digest("x") })).toBe(false);
    expect(isCurrent(r, { ...now, engineSha256: digest("x") })).toBe(false);
  });

  test("the key changes with everything that could change the answer, and with nothing else", () => {
    const key = (i = input(), l = limits(), e = "e") => cacheKey(i, l, e);
    const others = [
      key(input("policy-relaxation/v1", { head: "b".repeat(40) })),
      key(input("policy-relaxation/v1", { weaken: 1 })),
      key(input("policy-relaxation/v1", { bounds: { ...input().bounds, candidates: 2 } })),
      key(input("dispatcher-lifecycle/v1")),
      key(input("graph-policy/v1", { graph: graph() })),
      key(input("graph-policy/v1", { graph: graph({ gaps: ["x"] }) })),
      key(input("policy-relaxation/v1", { policyDigest: digest("p") })),
      key(input(), limits({ maxStates: 9 })),
      key(input(), limits(), "another"),
    ];
    expect(new Set([key(), ...others]).size).toBe(others.length + 1);
    const { schema, ...rest } = input();
    expect(inputDigest({ ...rest, schema }, limits())).toBe(inputDigest(input(), limits()));
  });
});
