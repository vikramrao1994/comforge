import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnRun } from "@comforge/cli";
import { diagnose, fixtureRun } from "./childRun.ts";
import { boundedRun } from "./harness.ts";

// Issue #186: the harness's bounded child processes.

const dirs: string[] = [];
const scratch = () => {
  const d = mkdtempSync(path.join(tmpdir(), "comforge-childrun-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const SENTINEL = "sentinel-value-never-printed";
const env = { PATH: process.env.PATH ?? "", COMFORGE_TEST_SENTINEL: SENTINEL };
const hasProc = existsSync("/proc/self/status");

describe("fixture setup runs without pipes", () => {
  test("a grandchild holding stdout does not hold the call; the pipe route waits for it", () => {
    const cwd = scratch();
    // The child prints and exits at once; its background grandchild keeps stdout open for 2 s.
    const script = ["-c", "sleep 2 & echo hi"];
    let t = Date.now();
    const viaFile = fixtureRun("sh", script, { cwd, env, report: () => {} });
    const fileMs = Date.now() - t;
    expect(viaFile.status).toBe(0);
    expect(viaFile.stdout.trim()).toBe("hi");
    expect(fileMs).toBeLessThan(1_500);

    t = Date.now();
    const viaPipe = spawnRun("sh", script, { cwd, env, timeoutMs: 10_000 });
    const pipeMs = Date.now() - t;
    expect(viaPipe.status).toBe(0);
    // The pipe route waits for the end of file the grandchild withholds: the stall's shape.
    expect(pipeMs).toBeGreaterThanOrEqual(1_500);
  }, 15_000);

  test("output and exit status come back as from a pipe", () => {
    const cwd = scratch();
    const r = fixtureRun("sh", ["-c", "echo out; echo err >&2; exit 3"], { cwd, env });
    expect(r).toMatchObject({
      status: 3,
      stdout: "out\n",
      stderr: "err\n",
      timedOut: false,
      stalls: 0,
    });
  });
});

describe("a stall is bounded, diagnosed and retried at most once", () => {
  test("a child that never exits is killed at the bound and reported with a diagnosis", () => {
    const cwd = scratch();
    const reports: string[] = [];
    const t = Date.now();
    const r = fixtureRun("sleep", ["30"], {
      cwd,
      env,
      timeoutMs: 300,
      report: (x) => reports.push(x),
    });
    expect(Date.now() - t).toBeLessThan(5_000);
    expect(r).toMatchObject({ status: null, timedOut: true, stalls: 1 });
    expect(r.stderr).toContain("attempt 1 of 1");
    expect(reports).toHaveLength(1);
    const report = reports[0] as string;
    expect(report).toContain("harness: sleep 30 stalled past 300 ms");
    for (const part of [
      "  child: ",
      "  test process ",
      "  children: ",
      "  zombies: ",
      "  load: ",
      "  processes:",
    ])
      expect(report).toContain(part);
    expect(report).not.toContain(SENTINEL);
    if (hasProc) expect(report).toMatch(/threads=\d+ .*fds=\d+ \(/);
  }, 10_000);

  test("fixture setup retries once: a second stall fails, with both diagnosed", () => {
    const cwd = scratch();
    const reports: string[] = [];
    const r = fixtureRun("sleep", ["30"], {
      cwd,
      env,
      timeoutMs: 200,
      retryOnce: true,
      report: (x) => reports.push(x),
    });
    expect(r).toMatchObject({ status: null, timedOut: true, stalls: 2 });
    expect(reports).toHaveLength(2);
    expect(reports[0]).toContain("attempt 1 of 2: retrying once (fixture setup)");
    expect(reports[1]).toContain("attempt 2 of 2");
    expect(reports[1]).not.toContain("retrying");
  }, 10_000);

  test("a retry that completes returns its result, and the stall is still reported", () => {
    const cwd = scratch();
    const reports: string[] = [];
    // The first run stalls; the second finds the marker and answers.
    const script = ["-c", "if [ -e marker ]; then echo ok; else touch marker; exec sleep 30; fi"];
    const r = fixtureRun("sh", script, {
      cwd,
      env,
      timeoutMs: 300,
      retryOnce: true,
      report: (x) => reports.push(x),
    });
    expect(r).toMatchObject({ status: 0, stdout: "ok\n", timedOut: false, stalls: 1 });
    expect(reports).toHaveLength(1);
  }, 10_000);

  test("without retryOnce nothing is retried", () => {
    const cwd = scratch();
    const r = fixtureRun("sh", ["-c", "echo run >> count; exec sleep 30"], {
      cwd,
      env,
      timeoutMs: 200,
      report: () => {},
    });
    expect(r.stalls).toBe(1);
    expect(readFileSync(path.join(cwd, "count"), "utf8")).toBe("run\n");
  }, 10_000);

  test("a call under test (the runtime's run) is never retried, and its stall is diagnosed", () => {
    const cwd = scratch();
    const errors = spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = boundedRun("sh", ["-c", "echo run >> count; exec sleep 30"], {
        cwd,
        env,
        timeoutMs: 300,
      });
      expect(r.timedOut).toBe(true);
      expect(r.stderr).toContain("timed out (harness bound)");
      expect(readFileSync(path.join(cwd, "count"), "utf8")).toBe("run\n");
      expect(errors).toHaveBeenCalledTimes(1);
      const report = String(errors.mock.calls[0]?.[0]);
      expect(report).toContain("stalled past 300 ms");
      expect(report).toMatch(/child: pid \d+/);
    } finally {
      errors.mockRestore();
    }
  }, 10_000);
});

describe("the runtime's run keeps spawnRun's contract", () => {
  test("output, status, input on stdin, and 127 for an executable that does not exist", () => {
    const cwd = scratch();
    expect(
      boundedRun("sh", ["-c", "cat; echo err >&2; exit 2"], { cwd, env, input: "in\n" }),
    ).toEqual({
      status: 2,
      stdout: "in\n",
      stderr: "err\n",
      timedOut: false,
    });
    const missing = boundedRun("comforge-no-such-executable", [], { cwd, env });
    expect(missing.status).toBe(127);
    expect(missing.timedOut).toBe(false);
    expect(missing.stderr).not.toBe("");
    expect(spawnRun("comforge-no-such-executable", [], { cwd, env }).status).toBe(127);
  });

  test("undefined environment values are left out, as spawnRun leaves them out", () => {
    const cwd = scratch();
    const r = boundedRun("env", [], { cwd, env: { ...env, UNSET_HERE: undefined } });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("COMFORGE_TEST_SENTINEL=");
    expect(r.stdout).not.toContain("UNSET_HERE");
  });
});

describe("the diagnosis", () => {
  test("says whether the child was started, still exists, or ended", () => {
    const cwd = scratch();
    const base = { command: "git", args: ["status"], cwd, timeoutMs: 1 };
    expect(diagnose({ ...base, pid: null })).toContain("child: no pid: the child was not started");
    expect(diagnose(base)).toContain("child: pid not reported by this runner");
    const ended = Bun.spawnSync(["true"]);
    const report = diagnose({ ...base, pid: ended.pid });
    expect(report).toContain(
      hasProc
        ? `child: pid ${ended.pid} is gone: it ended and was reaped`
        : `child: pid ${ended.pid}`,
    );
    if (hasProc)
      expect(diagnose({ ...base, pid: process.pid })).toContain(
        `child: pid ${process.pid} exists: `,
      );
  });
});
