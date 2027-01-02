/**
 * What a review of the launch found around it (issue #232, R1): an owner's command that looked at a job and
 * writes later, a client that cannot start, and processes that outlive or hide behind the recorded one.
 */
import { describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SCHEMAS } from "../src/index.ts";
import { processAlive, processStartToken, runSupervised } from "../src/supervisor.ts";
import { config, DIGEST, newWorld, type Rig, rig } from "./harness.ts";

const posix = process.platform !== "win32";
const NEWER = "d".repeat(40);

async function held(more: Parameters<typeof rig>[0] = {}) {
  const r = rig({ config: config({ limits: { maxAttempts: 5 } }), ...more });
  await r.dispatcher.scan({ record: true });
  const id = (await r.store.list())[0]?.operationId as string;
  await r.dispatcher.authorize({ jobId: id, expectDigest: DIGEST, maxLaunches: 3 } as never);
  const job = async () =>
    (await r.store.get(id)) as NonNullable<Awaited<ReturnType<Rig["store"]["get"]>>>;
  return {
    r,
    id,
    job,
    checkout: () => [...r.world.heads.values()][0] as { sha: string; clean: boolean },
  };
}
/** An attempt that is cut off: its lease runs out while its client runs. */
async function cutOff(r: Rig, change: () => void = () => {}) {
  r.world.agent.beforeExit = async () => {
    r.world.agent.beforeExit = undefined;
    change();
    r.clock.now += 100 * 60_000;
    await r.dispatcher.reconcile();
  };
  await r.dispatcher.runOnce({ execute: true });
}

describe("a command that was overtaken writes nothing", () => {
  test("recover: another one retried meanwhile, and its agent may run", async () => {
    const { r, id, job } = await held();
    await cutOff(r);
    r.world.whileReading = async () => {
      await r.dispatcher.recover(id, { execute: true, terminate: false });
      await r.dispatcher.retry(id, { execute: true });
      await cutOff(r);
    };
    const late = r.dispatcher.recover(id, { execute: true, terminate: false });
    await expect(late).rejects.toThrow(/changed while it was looked at/);
    expect([(await job()).state, (await job()).attempts.length]).toEqual(["uncertain", 2]);
  });

  test("reconcile: a newer attempt failed its verification meanwhile", async () => {
    const { r, id, job, checkout } = await held();
    r.world.lifecycle.deliverScript = ["lost-response"];
    await r.dispatcher.runOnce({ execute: true });
    const verified = (await job()).verifiedHead as string;
    Object.assign([...r.world.initiatives.values()][0] as object, {
      stage: "published",
      pullRequest: 77,
    });
    r.world.whileReading = async () => {
      await r.store.update(id, (j) => ({ ...j, state: "failed", reason: "verification-failed" }));
    };
    const ask = () =>
      r.dispatcher.reconcileDelivered(id, { pullRequest: 77, expectHead: verified, execute: true });
    await expect(ask()).rejects.toThrow(/changed while it was looked at/);
    expect((await job()).state).toBe("failed");
    expect(checkout().sha).toBe(verified);
    expect((await ask()).state).toBe("completed");
  });

  test("recover: a checkout that cannot be compared completes nothing without the owner's word", async () => {
    const world = newWorld();
    world.gitDir = mkdtempSync(path.join(tmpdir(), "dispatch-git-"));
    writeFileSync(path.join(world.gitDir, "config"), "[core]\n");
    const { r, id, job } = await held({ world });
    r.world.lifecycle.deliverScript = ["lost-response"];
    await r.dispatcher.runOnce({ execute: true });
    Object.assign([...world.initiatives.values()][0] as object, {
      stage: "published",
      pullRequest: 77,
    });
    writeFileSync(path.join(world.gitDir, "config"), '[core]\n[branch "other"]\n');
    const ask = (confirm: boolean) =>
      r.dispatcher.recover(id, { execute: true, terminate: false, confirm });
    await expect(ask(false)).rejects.toThrow(/cannot be compared/);
    expect((await job()).state).toBe("uncertain");
    expect((await ask(true)).state).toBe("completed");
  });

  test("a recorded end is one: its number may be anybody's, and blocks no retry", async () => {
    const { r, id, job } = await held();
    r.world.agent.behaviour = "exit-1";
    await r.dispatcher.runOnce({ execute: true });
    r.world.alive.add((await job()).attempts[0]?.process?.pid as number);
    r.world.agent.behaviour = "commit";
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect([(await job()).state, (await job()).attempts.length]).toEqual(["completed", 2]);
  });

  test("a launch asks again whether the recorded process runs, whatever was decided before", async () => {
    const { r, id, job } = await held();
    await cutOff(r);
    const pid = (await job()).attempts[0]?.process?.pid as number;
    await r.dispatcher.recover(id, { execute: true, terminate: false });
    await r.dispatcher.retry(id, { execute: true });
    r.world.alive.add(pid);
    const before = r.world.launchedAgents.length;
    await r.dispatcher.runOnce({ execute: true });
    expect(r.world.launchedAgents.length).toBe(before);
    expect(await job()).toMatchObject({ state: "blocked", reason: "process-unknown" });
  });
});

describe("what describes the work, and how newer work gets on", () => {
  test("newer work that a person delivered from the checkout is reconciled by the head that was published", async () => {
    const { r, id, job, checkout } = await held();
    r.world.lifecycle.deliverScript = ["lost-response"];
    await r.dispatcher.runOnce({ execute: true });
    const verified = (await job()).verifiedHead as string;
    checkout().sha = NEWER;
    const record = [...r.world.initiatives.values()][0] as object;
    Object.assign(record, { stage: "published", pullRequest: 77, publishedHead: verified });
    const ask = (expectHead: string) =>
      r.dispatcher.reconcileDelivered(id, { pullRequest: 77, expectHead, execute: true });
    await expect(ask(verified)).rejects.toThrow(/then reconcile with that head/);
    await expect(ask(NEWER)).rejects.toThrow(/nor the one the lifecycle published/);
    // The lifecycle's word is not enough where nobody can see what the checkout holds.
    const { checkout: there } = await job();
    await r.store.update(id, (j) => ({ ...j, checkout: "/nowhere" }));
    Object.assign(record, { publishedHead: NEWER });
    await expect(ask(NEWER)).rejects.toThrow(/newer work cannot be ruled out/);
    await r.store.update(id, (j) => ({ ...j, checkout: there }));
    r.world.remote = {
      head: NEWER,
      relation: "at-head",
      pullRequest: { number: 77, headSha: NEWER },
    } as never;
    expect((await ask(NEWER)).state).toBe("completed");
    expect(await job()).toMatchObject({ head: NEWER, verifiedHead: NEWER });
  });

  test("a person's completion does not describe what a later agent left when it was cut off", async () => {
    const world = newWorld();
    const { r, id, job, checkout } = await held({
      world,
      config: config({ recovery: { enabled: true }, limits: { maxAttempts: 5 } }),
    });
    world.agent.behaviour = "exit-1";
    await r.dispatcher.runOnce({ execute: true });
    const plan = await r.dispatcher.takeover({ jobId: id, execute: false });
    await r.dispatcher.takeover({ jobId: id, expectHead: plan.head, execute: true });
    checkout().sha = NEWER;
    const outcome = {
      schema: SCHEMAS.outcome,
      status: "completed",
      summary: "by hand",
      title: "T",
      completion: { outcome: "completed" },
    };
    world.tree = { outcome: JSON.stringify(outcome) };
    await r.dispatcher.giveBack({ jobId: id, expectHead: NEWER, execute: true });
    world.lifecycle.deliverScript = ["throws-contract"];
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    world.agent.behaviour = "commit";
    r.clock.now += 3_600_000;
    await r.dispatcher.reconcile();
    await cutOff(r, () => {
      checkout().sha = "e".repeat(40);
    });
    const launches = world.launchedAgents.length;
    expect((await job()).attempts.length).toBe(2);
    await r.dispatcher.recover(id, { execute: true, terminate: false, confirm: true });
    await r.dispatcher.retry(id, { execute: true });
    await r.dispatcher.runOnce({ execute: true });
    expect(world.launchedAgents.length).toBe(launches + 1);
  });
});

describe.skipIf(!posix)("processes", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "dispatch-review-"));
  const base = {
    cwd: dir,
    env: { PATH: "/usr/bin:/bin" },
    timeoutMs: 20_000,
    maxOutputBytes: 4096,
    onSpawn: () => {},
  };
  const program = (name: string, text: string, mode = 0o755) => {
    const file = path.join(dir, name);
    writeFileSync(file, text);
    chmodSync(file, mode);
    return file;
  };

  test("a client that is gone or cannot start is a failed start; one that ends with the same codes is not", async () => {
    const start = (executable: string) => runSupervised({ ...base, executable, args: ["a b"] });
    expect((await start(path.join(dir, "missing"))).spawnError).toContain("ENOENT");
    expect((await start(program("plain", "x", 0o644))).spawnError).toContain("EACCES");
    const broken = await start(program("broken", "#!/nonexistent/interpreter\n"));
    expect(broken.spawnError).not.toBeNull();
    expect(`${broken.spawnError}${broken.stderr}`).not.toMatch(/gate-[0-9a-f]/);
    for (const code of [97, 126, 127]) {
      const r = await start(program(`ends-${code}`, `#!/bin/sh\nexit ${code}\n`));
      expect([r.spawnError, r.code]).toEqual([null, code]);
    }
  });

  test("a process is the same one in another time zone, and a recorded one of an older dispatcher too", () => {
    const pid = process.pid;
    const local = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { PATH: "/bin:/usr/bin", LC_ALL: "C" },
    }).stdout.trim();
    expect(processAlive({ pid, startToken: processStartToken(pid) })).toBe(true);
    expect(processAlive({ pid, startToken: local })).toBe(true);
    expect(processAlive({ pid, startToken: "Thu Jan  1 00:00:00 1970" })).toBe(false);
  });

  test("what a client leaves in its group counts as running, and ends when the run does", async () => {
    const child = path.join(dir, "child");
    const stays = program(
      "leaves",
      `#!/bin/sh\n(trap '' TERM; echo $$ > /dev/null; exec > /dev/null 2>&1 < /dev/null; while :; do sleep 0.1; done) &\necho $! > ${child}\n`,
    );
    let recorded = { pid: 0, startToken: null as string | null };
    let meanwhile: boolean[] = [];
    const r = await runSupervised({
      ...base,
      executable: stays,
      args: [],
      onSpawn: (p) => {
        recorded = p;
        // Looked at once the client has ended, however long it took to start: what it left is told to
        // end then, does not listen, and is killed a second later.
        const looking = setInterval(() => {
          const left = existsSync(child) ? Number(readFileSync(child, "utf8")) : 0;
          if (!left) return;
          const client = spawnSync("ps", ["-p", String(p.pid)]).status === 0;
          if (client) return;
          clearInterval(looking);
          meanwhile = [client, processAlive({ pid: left, startToken: null }), processAlive(p)];
        }, 20);
        looking.unref();
      },
    });
    expect(r.code).toBe(0);
    expect(meanwhile).toEqual([false, true, true]);
    const left = Number(readFileSync(child, "utf8"));
    for (let i = 0; i < 60 && processAlive(recorded); i++) await Bun.sleep(50);
    expect([processAlive({ pid: left, startToken: null }), processAlive(recorded)]).toEqual([
      false,
      false,
    ]);
  });

  test("a command that ends an agent stays until it can kill it", async () => {
    const mark = path.join(dir, "up");
    const deaf = program(
      "deaf",
      `#!/bin/sh\ntrap '' TERM\n: > ${mark}\nwhile :; do sleep 0.1; done\n`,
    );
    const agent = spawn(deaf, [], { detached: true, stdio: "ignore" });
    for (let i = 0; i < 100 && !existsSync(mark); i++) await Bun.sleep(10);
    const module = JSON.stringify(path.join(import.meta.dir, "../src/index.ts"));
    const command = spawnSync(
      process.execPath,
      ["-e", `(await import(${module})).systemProcesses.terminate(${agent.pid})`],
      { timeout: 20_000 },
    );
    expect(command.status).toBe(0);
    for (let i = 0; i < 50 && processAlive({ pid: agent.pid as number, startToken: null }); i++)
      await Bun.sleep(20);
    expect(processAlive({ pid: agent.pid as number, startToken: null })).toBe(false);
  }, 30_000);
});
