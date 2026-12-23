import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { stableSubject } from "../src/audit/checks.ts";
import { globMatch } from "../src/audit/config.ts";
import {
  AuditPlanSchema,
  AuditReportSchema,
  compareReports,
  fingerprintOf,
  safePath,
} from "../src/audit/contracts.ts";
import { linkTarget, markdownFacts, slug } from "../src/audit/docs.ts";
import { openAudits } from "../src/audit/engine.ts";
import { draftRemediation } from "../src/audit/remediation.ts";
import { withheld } from "../src/audit/snapshot.ts";
import { CANARY, DEGRADED, HEALTHY, type Repo, repository } from "./auditFixture.ts";

// `comforge audit` (issue #216): what the deterministic checks find on seeded repositories, what
// they refuse to conclude, and what an audit can never change.

let repo: Repo;
afterEach(() => repo?.dispose());

async function audit(r: Repo, ...flags: string[]) {
  const plan = await r.cli("audit", "plan", ...flags);
  expect(plan.err).toBeNull();
  const run = await r.cli("audit", "run", "--plan-id", plan.json.plan.id);
  const report = await r.cli("audit", "report", "--run-id", run.json.run.runId);
  return {
    plan: plan.json.plan,
    run: run.json.run,
    code: run.code,
    report: report.json.report,
    current: report.json.current,
  };
}
type Found = { ruleId: string; severity: string; evidenceIds: string[]; fingerprint: string };
const rules = (report: { findings: Found[] }) =>
  [...new Set(report.findings.map((f) => f.ruleId))].sort();
const states = (run: { checks: { id: string; state: string }[] }) =>
  Object.fromEntries(run.checks.map((c) => [c.id, c.state]));

/** Every byte of the checkout and its Git directory. */
function fingerprintTree(dir: string): string {
  const h = createHash("sha256");
  const visit = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) visit(p);
      else if (e.isFile()) h.update(`${p}\0${statSync(p).mode}\0`).update(readFileSync(p));
    }
  };
  visit(dir);
  return h.digest("hex");
}

describe("seeded repositories", () => {
  test("healthy: every applicable check passes, and the report is valid and current", async () => {
    repo = repository();
    const { run, report, code, plan, current } = await audit(repo);
    expect(report.findings.filter((f: Found) => f.severity !== "info")).toEqual([]);
    const s = states(run);
    for (const id of [
      "documentation.links",
      "documentation.commands",
      "documentation.decisions",
      "architecture.policy",
      "security.tree",
      "validation.commands",
      "validation.ci",
      "validation.tests",
      "validation.tdd",
      "agent-readiness.instructions",
      "maintainability.indicators",
      "performance.budgets",
    ])
      expect([id, s[id]]).toEqual([id, "pass"]);
    expect([s["security.change"], s["architecture.hygiene"]]).toEqual([
      "not-applicable",
      "not-applicable",
    ]);
    expect([code, run.state, current, plan.isolation]).toEqual([
      0,
      "completed",
      true,
      "static-only",
    ]);
    AuditPlanSchema.parse(plan);
    AuditReportSchema.parse(report);
    expect(JSON.stringify(report)).not.toContain("score");
  });

  test("degraded: one expected finding type and severity per category, the same on a second run", async () => {
    repo = repository({ ...HEALTHY, ...DEGRADED });
    const first = await audit(repo);
    const severity = Object.fromEntries(
      first.report.findings.map((f: Found) => [f.ruleId, f.severity]),
    );
    expect(severity).toMatchObject({
      "documentation/broken-link": "medium",
      "documentation/broken-anchor": "low",
      "documentation/unknown-script": "medium",
      "validation/focused-test": "high",
      "validation/no-assertion": "low",
      "agent-readiness/instruction-path-missing": "medium",
      "maintainability/long-file": "low",
      "maintainability/duplicate-file": "low",
      "performance/budget-exceeded": "medium",
    });
    expect(rules(first.report).some((r) => r.startsWith("architecture/boundaries"))).toBe(true);
    expect(rules(first.report).some((r) => r.startsWith("architecture/cycles"))).toBe(true);
    expect(rules(first.report).some((r) => r.startsWith("security/secrets"))).toBe(true);
    expect(
      first.report.findings.every((f: { assurance: string }) => f.assurance === "deterministic"),
    ).toBe(true);
    const second = await audit(repo);
    expect(second.report.findings).toEqual(first.report.findings);
    expect(second.run.checks.some((c: { cached?: boolean }) => c.cached)).toBe(true);
  });

  test("a credential is located and never repeated: not in the report, the journal or the state", async () => {
    repo = repository({ ...HEALTHY, "src/token.ts": DEGRADED["src/token.ts"] as string });
    const { report, run } = await audit(repo, "--scopes", "security,documentation");
    const f = report.findings.find((x: Found) => x.ruleId.startsWith("security/secrets"));
    const e = report.evidence.find((x: { id: string }) => x.id === f.evidenceIds[0]);
    expect([e.path, e.redacted, e.excerpt]).toEqual(["src/token.ts", true, undefined]);
    const events = await repo.cli("audit", "events", "--run-id", run.runId);
    expect(report && JSON.stringify([report, events.json])).not.toContain(CANARY);
    const state = path.join(repo.env.HOME as string, ".local/state/comforge/audits");
    for (const p of readdirSync(state, { recursive: true, encoding: "utf8" }))
      if (statSync(path.join(state, p)).isFile())
        expect(readFileSync(path.join(state, p), "utf8")).not.toContain(CANARY);
  });

  test("a policy weakened against the trusted base is a finding of the change", async () => {
    const policy = {
      schema: "comforge-security-policy/v1",
      rules: [
        { id: "agent", type: "agent-permissions", action: "deny" },
        { id: "policy", type: "policy-change", action: "deny" },
      ],
    };
    repo = repository({ ...HEALTHY, "comforge.security.json": JSON.stringify(policy) });
    repo.commit({
      "comforge.security.json": JSON.stringify({
        ...policy,
        rules: [{ ...policy.rules[0], action: "warn" }, policy.rules[1]],
      }),
    });
    const { run, report } = await audit(repo, "--scopes", "security");
    expect(states(run)["security.change"]).toBe("findings");
    expect(rules(report).some((r) => r.startsWith("security-change/policy"))).toBe(true);
  });
});

describe("what an audit does not conclude", () => {
  test("an uninitialized polyglot repository: missing policies are not applicable, never healthy", async () => {
    repo = repository({
      "README.md": "# Tools\n\nSmall tools in several languages, kept together here.\n",
      "a/main.go": "package main\n",
      "b/lib.rs": "pub fn f() {}\n",
      "c/x.py": "def f():\n    return 1\n",
    });
    const { run, report } = await audit(repo);
    const s = states(run);
    expect([
      s["architecture.policy"],
      s["validation.commands"],
      s["maintainability.indicators"],
      s["performance.budgets"],
    ]).toEqual(["not-applicable", "not-applicable", "not-checked", "not-checked"]);
    expect(rules(report)).toEqual(
      expect.arrayContaining(["validation/no-tests", "validation/no-ci"]),
    );
  });

  test("an empty commit is audited without a finding or a failure; no commit is refused", async () => {
    repo = repository(null);
    expect((await repo.cli("audit", "plan")).err).toMatchObject({
      error: "not-found",
      detail: { reason: "ref-unknown" },
    });
    repo.commit({});
    const { run, report } = await audit(repo);
    expect([run.state, report.findings]).toEqual(["completed", []]);
    expect(new Set(Object.values(states(run)))).toEqual(new Set(["not-applicable", "not-checked"]));
  });

  test("a broken configuration or policy is incomplete, exits 4 and never passes", async () => {
    repo = repository({
      ...HEALTHY,
      "comforge.config.json": "{",
      "comforge.architecture.json": '{"schema":"nope"}',
    });
    const { run, code } = await audit(repo);
    const s = states(run);
    expect([
      s["validation.commands"],
      s["architecture.policy"],
      s["agent-readiness.onboarding"],
    ]).toEqual(["incomplete", "incomplete", "incomplete"]);
    expect([run.state, code]).toEqual(["incomplete", 4]);
  });

  test("a missing measurement is incomplete, not within budget", async () => {
    repo = repository({ ...HEALTHY, "perf/startup.json": "{}" });
    const { run } = await audit(repo, "--scopes", "performance");
    expect(run.checks[0]).toMatchObject({
      state: "incomplete",
      reasonCode: "MEASUREMENT_MISSING",
      coverage: { checked: 0, expected: 1 },
    });
  });

  test("uncommitted changes are not audited and the plan says so; a moved ref makes a result stale", async () => {
    repo = repository();
    repo.write({ "README.md": "[gone](nowhere.md)\n" });
    const first = await audit(repo, "--scopes", "documentation");
    expect([first.plan.dirty, first.report.findings]).toEqual([true, []]);
    repo.commit({});
    const status = await repo.cli("audit", "status", "--run-id", first.run.runId);
    expect(status.json.run).toMatchObject({
      current: false,
      refCommit: repo.git("rev-parse", "HEAD"),
    });
  });

  test("a plan is run on the commit it named, whatever the branch does meanwhile", async () => {
    repo = repository();
    const plan = (await repo.cli("audit", "plan", "--scopes", "documentation")).json.plan;
    repo.commit({ "README.md": "[gone](nowhere.md)\n" });
    const run = await repo.cli("audit", "run", "--plan-id", plan.id);
    expect([run.json.run.commit, run.json.run.counts]).toEqual([plan.commit, {}]);
  });
});

describe("comparison", () => {
  test("introduced, persistent and resolved across commits of comparable checks", async () => {
    repo = repository({
      ...HEALTHY,
      "README.md": "# W\n\n[a](gone-a.md) and [b](gone-b.md), kept long enough to say something.\n",
    });
    const a = await audit(repo, "--scopes", "documentation");
    // Moved to another line: the same finding.
    repo.commit({
      "README.md":
        "# W\n\nMoved down, and long enough to say something here.\n\n[b](gone-b.md) and [c](gone-c.md)\n",
    });
    const b = await audit(repo, "--scopes", "documentation");
    const { json } = await repo.cli("audit", "compare", "--from", a.run.runId, "--to", b.run.runId);
    const title = (f: string) => json.findings[f].title;
    expect(json.comparison.comparable).toBe(true);
    expect([
      json.comparison.introduced.map(title),
      json.comparison.persistent.map(title),
      json.comparison.resolved.map(title),
      json.comparison.unknown,
    ]).toEqual([
      ["Broken link to gone-c.md"],
      ["Broken link to gone-b.md"],
      ["Broken link to gone-a.md"],
      [],
    ]);
  });

  test("absence proves nothing when the check did not run, was incomplete or its rules changed", async () => {
    repo = repository({ ...HEALTHY, "perf/startup.json": '{"ms": 500}' });
    const a = await audit(repo, "--scopes", "performance,documentation");
    const only = await audit(repo, "--scopes", "documentation");
    repo.commit({ "perf/startup.json": "{}" });
    const incomplete = await audit(repo, "--scopes", "performance,documentation");
    repo.commit({
      "perf/startup.json": '{"ms": 500}',
      "comforge.audit.json": (HEALTHY["comforge.audit.json"] as string).replace(
        '"max":100',
        '"max":900',
      ),
    });
    const relaxed = await audit(repo, "--scopes", "performance,documentation");
    for (const [other, reason] of [
      [only, "CHECK_NOT_IN_CURRENT"],
      [incomplete, "CURRENT_INCOMPLETE"],
      [relaxed, "CONFIGURATION_DIFFERS"],
    ] as const) {
      const c = compareReports(a.report, other.report);
      expect([
        c.resolved,
        c.unknown.length,
        c.comparable,
        c.reasons["performance.budgets"],
      ]).toEqual([[], 1, false, reason]);
    }
  });

  test("a fingerprint ignores lines and commits, and separates repository, rule, place and subject", () => {
    const f = {
      repositoryKey: "w",
      scope: "documentation" as const,
      ruleId: "r",
      path: "a.md",
      subject: "x  y",
    };
    expect(fingerprintOf(f)).toBe(fingerprintOf({ ...f, subject: "x y" }));
    const others = [
      { repositoryKey: "v" },
      { scope: "security" as const },
      { ruleId: "q" },
      { path: "b.md" },
      { subject: "z" },
    ];
    expect(new Set([f, ...others.map((o) => ({ ...f, ...o }))].map(fingerprintOf)).size).toBe(6);
  });
});

describe("what an audit can never do", () => {
  test("the checkout and its Git directory are the same bytes afterwards", async () => {
    repo = repository({ ...HEALTHY, ...DEGRADED });
    repo.write({ "untracked.txt": "mine\n", "README.md": "edited\n" });
    const before = fingerprintTree(repo.dir);
    await audit(repo);
    expect(fingerprintTree(repo.dir)).toBe(before);
    expect(readdirSync(repo.root).filter((n) => n.startsWith("comforge-audit-"))).toEqual([]);
  });

  test("nothing the repository names is run: scripts, filters, hooks, fsmonitor or Cargo settings", async () => {
    const mark = "touch ../pwned";
    repo = repository({
      ...HEALTHY,
      ".gitattributes": "* filter=evil\n",
      "package.json": `{"scripts":{"check":"${mark}","prepare":"${mark}"}}`,
      ".cargo/config.toml": `[build]\nrustc = "./evil.sh"\n`,
      "evil.sh": `#!/bin/sh\n${mark}\n`,
    });
    repo.git("config", "filter.evil.smudge", mark);
    repo.git("config", "core.fsmonitor", mark);
    writeFileSync(path.join(repo.dir, ".git/hooks/post-checkout"), `#!/bin/sh\n${mark}\n`, {
      mode: 0o755,
    });
    const ran: string[] = [];
    const rt = repo.rt();
    const spy: typeof rt = {
      ...rt,
      run(command, args, o) {
        ran.push(`${command} ${args.join(" ")}`);
        return rt.run(command, args, o);
      },
    };
    const audits = await openAudits(spy);
    const plan = await audits.plan({});
    await audits.run({ planId: plan.id });
    expect(existsSync(path.join(repo.root, "pwned"))).toBe(false);
    const WRITES =
      /^git (?:.* )?(?:push|commit|add|checkout|reset|clean|fetch|config(?! --(?:get|name-only))|update-ref|worktree|stash|merge|gc)\b/;
    expect(ran.filter((c) => !/^(?:git|ps) /.test(c) || WRITES.test(c))).toEqual([]);
  });

  test("a link or a hostile path in the tree is never followed or created", async () => {
    repo = repository();
    symlinkSync("/etc/passwd", path.join(repo.dir, "docs/link.md"));
    repo.commit({ "docs/more.md": "[out](../../outside.md) [ok](link.md)\n" });
    const { report } = await audit(repo, "--scopes", "documentation");
    expect(report.findings).toEqual([]);
    for (const p of ["../x", "/etc/passwd", "a/../b", "a//b", "C:/x", "a\\b", "a\nb", ""])
      expect(safePath(p)).toBe(false);
  });

  test("a ref is one name, never an option or a range", async () => {
    repo = repository();
    for (const ref of ["--output=x", "HEAD..main", "a b", "$(id)"])
      expect((await repo.cli("audit", "plan", `--ref=${ref}`)).code).toBe(2);
  });
});

describe("review of issue #216", () => {
  test("tool settings and credential files are withheld in any case", () => {
    for (const p of ["RUST-TOOLCHAIN.toml", ".CARGO/config.toml", "a/.ENV", "ID_RSA"])
      expect([p, withheld(p)]).toEqual([p, true]);
    expect(withheld(".env.EXAMPLE")).toBe(false);
  });

  test("a configured clean filter is not run to tell whether the checkout is dirty", async () => {
    repo = repository({ ...HEALTHY, ".gitattributes": "*.md filter=evil\n" });
    repo.git("config", "filter.evil.clean", "touch ../filtered; cat");
    repo.git("config", "filter.evil.required", "true");
    repo.write({ "README.md": "changed, of another length\n" });
    const plan = await repo.cli("audit", "plan");
    expect(plan.json.plan.dirty).toBe(true);
    expect(existsSync(path.join(repo.root, "filtered"))).toBe(false);
  });

  test("a partial clone is never completed from its remote", async () => {
    repo = repository();
    repo.git("config", "uploadpack.allowFilter", "true");
    const partial = path.join(repo.root, "partial");
    repo.git(
      "clone",
      "--quiet",
      "--no-checkout",
      "--filter=blob:none",
      `file://${repo.dir}`,
      partial,
    );
    const packs = () => readdirSync(path.join(partial, ".git/objects/pack")).length;
    const before = packs();
    const audits = await openAudits(repo.rt({ cwd: partial }));
    await expect(audits.plan({})).rejects.toMatchObject({ code: "git-failed" });
    expect(packs()).toBe(before);
  });

  test("a policy finding in other words, or by another engine version, is not resolved", async () => {
    repo = repository({ ...HEALTHY, "src/core/size.ts": DEGRADED["src/core/size.ts"] as string });
    const { report } = await audit(repo, "--scopes", "architecture");
    const old = report.findings[0];
    const reworded = { ...old, fingerprint: "f".repeat(64) };
    const rest = report.findings.slice(1);
    const c = compareReports(report, { ...report, findings: [reworded, ...rest] });
    expect([c.resolved, c.unknown]).toEqual([[], [old.fingerprint]]);
    const upgraded = {
      ...report,
      findings: [],
      evidence: [],
      checks: report.checks.map((x: object) => ({ ...x, adapterVersion: "1+validation-9.9.9" })),
    };
    expect(compareReports(report, upgraded).resolved).toEqual([]);
    expect(report.checks[0].adapterVersion).toContain("validation-");
    const files = (n: number) =>
      `core imports shell in a.ts:${n} and ${n} other file${n > 1 ? "s" : ""} of the same package`;
    expect(stableSubject(files(1))).toBe(stableSubject(files(2)));
  });

  test("another copy of a duplicated file is the same finding", async () => {
    const same = `export const same = "${"a".repeat(80)}";\n`;
    repo = repository({ ...HEALTHY, "src/b.ts": same, "src/c.ts": same });
    const a = await audit(repo, "--scopes", "maintainability");
    repo.commit({ "src/a.ts": same });
    const b = await audit(repo, "--scopes", "maintainability");
    expect(b.report.findings[0].fingerprint).toBe(a.report.findings[0].fingerprint);
  });

  test("a credential in a link's target is masked before the cache holds it", async () => {
    repo = repository({ ...HEALTHY, "docs/x.md": `[x](${CANARY}.md)\n` });
    const { report } = await audit(repo, "--scopes", "documentation");
    expect(report.findings.length).toBe(1);
    const state = path.join(repo.env.HOME as string, ".local/state");
    for (const p of readdirSync(state, { recursive: true, encoding: "utf8" }))
      if (statSync(path.join(state, p)).isFile())
        expect(readFileSync(path.join(state, p), "utf8")).not.toContain(CANARY);
  });

  test("a comment marker cannot be rebuilt in a draft", async () => {
    repo = repository({ ...HEALTHY, "docs/x.md": "[x](gone.md)\n" });
    const { report } = await audit(repo, "--scopes", "documentation");
    const f = { ...report.findings[0], title: "a <!<!---- b --> c" };
    expect(draftRemediation({ ...report, findings: [f] }, [f.fingerprint]).body).not.toMatch(
      /<!--|-->/,
    );
  });
});

describe("runs", () => {
  test("cancelled between checks: the rest is cancelled, the report is kept, exit 4", async () => {
    repo = repository();
    const audits = await openAudits(repo.rt());
    const plan = await audits.plan({});
    const running = audits.run({ planId: plan.id });
    let id: string | undefined;
    while (!id) {
      await new Promise((r) => setTimeout(r, 1));
      id = audits.store.runIds()[0];
    }
    expect(await audits.cancel(id)).toMatchObject({ cancelRequested: true });
    const run = await running;
    expect(run.state).toBe("cancelled");
    expect(run.checks.some((c) => c.state === "cancelled")).toBe(true);
    expect((await audits.events(id)).events.at(-1)).toMatchObject({ type: "audit.cancelled" });
    expect(await audits.cancel(id)).toMatchObject({ state: "cancelled", cancelRequested: false });
  });

  test("a run whose process is gone reads as interrupted, and a new one may start", async () => {
    repo = repository();
    const audits = await openAudits(repo.rt());
    const plan = await audits.plan({ scopes: ["documentation"] });
    const done = await audits.run({ planId: plan.id });
    // As a crash leaves it: running, by a process that is not there, holding the lock.
    const dead = { pid: 2 ** 22 - 7, started: "Thu Jan  1 00:00:00 1970" };
    await audits.store.update(done.runId, (r) => ({
      ...r,
      state: "running",
      owner: dead,
      reportDigest: null,
      checks: r.checks.map((c, i) => (i === 0 ? c : { ...c, state: "running" })),
    }));
    writeFileSync(path.join(audits.store.directory, "active.lock"), JSON.stringify(dead));
    expect(await audits.status(done.runId)).toMatchObject({
      state: "failed",
      reasonCode: "INTERRUPTED",
      hasReport: false,
    });
    expect((await audits.run({ planId: plan.id })).state).toBe("completed");
  });

  test("two audits of a repository do not run at once", async () => {
    repo = repository();
    const audits = await openAudits(repo.rt());
    const plan = await audits.plan({ scopes: ["documentation"] });
    const both = await Promise.allSettled([
      audits.run({ planId: plan.id }),
      audits.run({ planId: plan.id }),
    ]);
    expect(both.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  test("a changed or newer report is refused, never shown", async () => {
    repo = repository();
    const { run } = await audit(repo, "--scopes", "documentation");
    const audits = await openAudits(repo.rt());
    const file = path.join(audits.store.directory, "reports", `${run.runId}.json`);
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.replace('"completed"', '"incomplete"'));
    expect((await repo.cli("audit", "report", "--run-id", run.runId)).err.detail.reason).toBe(
      "report-changed",
    );
    const next = text.replace("comforge-audit-report/v1", "comforge-audit-report/v2");
    writeFileSync(file, next);
    await audits.store.update(run.runId, (r) => ({
      ...r,
      reportDigest: createHash("sha256").update(next).digest("hex"),
    }));
    expect((await repo.cli("audit", "report", "--run-id", run.runId)).err.detail.reason).toBe(
      "report-version",
    );
  });

  test("events have stable ids, resume from a sequence and carry no text of the repository", async () => {
    repo = repository({ ...HEALTHY, ...DEGRADED });
    const { run } = await audit(repo, "--scopes", "documentation");
    const all = (
      await repo.cli("audit", "events", "--run-id", run.runId, "--format", "cloudevents")
    ).json;
    expect(all.events.map((e: { id: string }) => e.id)).toEqual(
      all.events.map((_: unknown, i: number) => `${run.runId}:${i + 1}`),
    );
    expect(all.events[0]).toMatchObject({
      specversion: "1.0",
      type: "io.comforge.audit.started.v1",
      subject: run.runId,
    });
    expect(JSON.stringify(all)).not.toContain("gone.md");
    expect(
      (await repo.cli("audit", "events", "--run-id", run.runId, "--since", String(all.next))).json
        .events,
    ).toEqual([]);
  });

  test("a repository key given by the caller must be the configured one for this checkout", async () => {
    repo = repository();
    expect(
      (await repo.cli("audit", "list", "--repository", "someone-else")).err.detail.reason,
    ).toBe("repository-key");
    expect((await repo.cli("audit", "list")).json).toMatchObject({
      repositoryKey: "widgets",
      total: 0,
    });
  });

  test("a flag of another action is refused", async () => {
    repo = repository();
    expect((await repo.cli("audit", "status", "--run-id", "x")).code).toBe(2);
    expect((await repo.cli("audit", "list", "--execute")).code).toBe(2);
    expect((await repo.cli("audit", "plan", "--scopes", "everything")).code).toBe(2);
    expect((await repo.cli("audit", "plan", "--model", "x")).code).toBe(2);
  });
});

describe("remediation draft", () => {
  test("the selection makes the text and the ticket; order and repetition do not change them", async () => {
    repo = repository({
      ...HEALTHY,
      "README.md":
        "# W @someone\n\n[a](gone.md) <!-- comforge-spec:x --> and enough text to be a README.\n```sh\nbun run nope\n```\n",
    });
    const { run, report } = await audit(repo, "--scopes", "documentation");
    const [a, b] = report.findings.map((f: Found) => f.fingerprint);
    const draft = (ids: string) =>
      repo
        .cli("audit", "draft", "--run-id", run.runId, "--findings", ids)
        .then((r) => r.json.draft);
    const one = await draft(`${a},${b}`);
    expect(await draft(`${b},${a},${b}`)).toEqual(one);
    expect(one.suggestedTicket).toMatch(/^HEALTH-\d{8}$/);
    expect(one.body).toContain(report.commit);
    expect(one.body).toContain("## Acceptance criteria");
    expect(one.body).not.toContain("<!--");
    expect(
      (await repo.cli("audit", "draft", "--run-id", run.runId, "--findings", "0".repeat(64))).err
        .error,
    ).toBe("not-found");
  });

  test("a read-only handoff of the audit names its commit and asks for no change", async () => {
    repo = repository({ ...HEALTHY, ...DEGRADED });
    const { run, report } = await audit(repo, "--scopes", "documentation");
    const { json } = await repo.cli("audit", "handoff", "--run-id", run.runId, "--client", "codex");
    expect(json.handoff).toMatchObject({
      readOnly: true,
      auditRunId: run.runId,
      candidateSha: report.commit,
    });
    expect(json.prompt).toContain("Do not edit");
  });
});

describe("Markdown", () => {
  test("links, anchors and scripts are read where a reader would act on them", () => {
    const f = markdownFacts(
      [
        "# A `b` C!",
        "## Twice",
        "## Twice",
        '[x](y.md#z "t") `[no](code.md)` ![i](i.png)',
        "<!-- [no](comment.md)",
        "[no](still.md) -->",
        "`<!--` [yes](after.md)",
        "[ref]: <ref file.md>",
        "```sh",
        "npm run build # npm run comment",
        "# npm run no",
        "[no](fence.md)",
        "npm run test:*",
        "```",
        "Setext",
        "---",
      ].join("\n"),
    );
    expect(f.links.map((l) => l.target)).toEqual(["y.md#z", "i.png", "after.md", "ref file.md"]);
    expect([...f.anchors]).toEqual(["a-b-c", "twice", "twice-1", "setext"]);
    expect(f.scripts).toEqual([{ name: "build", line: 10 }]);
    expect(slug("M3, interop: *the* [cost](x.md)")).toBe("m3-interop-the-cost");
  });

  test("a target resolves inside the repository or is not one of its files", () => {
    expect(linkTarget("docs/a.md", "../b%20c.md#x")).toEqual({
      kind: "internal",
      path: "b c.md",
      anchor: "x",
    });
    expect(linkTarget("docs/a.md", "#here")).toEqual({
      kind: "internal",
      path: "docs/a.md",
      anchor: "here",
    });
    expect(linkTarget("a.md", "../x.md").kind).toBe("outside");
    for (const t of ["https://x", "mailto:a@b", "//cdn", "/site/route", "{{x}}"])
      expect(linkTarget("a.md", t).kind).toBe("external");
  });

  test("globs", () => {
    expect([
      globMatch("docs/x/a.md", "docs/**"),
      globMatch("docs/a.md", "docs/*.md"),
      globMatch("docs/x/a.md", "docs/*.md"),
      globMatch("x/docs/a.md", "**/docs/**"),
      globMatch("docsx/a.md", "docs"),
    ]).toEqual([true, true, false, true, false]);
  });
});
