import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NARRATIVE_PLACEHOLDER } from "@comforge/core";
import { parseArgs, runCommand } from "../src/cli.ts";
import { createLifecycleServices } from "../src/services.ts";
import { baseConfig, createWorld, type World } from "./harness.ts";

// The report loop: observe -> generate -> (narrative) -> manifest -> commit -> verify. Every
// fact comes from git and the lifecycle's own records; nothing is typed in by the author.

const TICKET = "DEMO-001";
const REPORT = `docs/comforge/${TICKET}-report.md`;
const DIR = `docs/comforge/evidence/${TICKET}`;

const worlds: World[] = [];
afterEach(() => {
  for (const w of worlds.splice(0)) w.dispose();
});

// biome-ignore lint/suspicious/noExplicitAny: tests read command JSON by path
type Json = any;

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

function services(w: World) {
  return createLifecycleServices({
    runtime: w.rt(),
    repository: { root: w.primary, commonDir: path.join(w.primary, ".git") },
  });
}

async function call(w: World, options: Parameters<ReturnType<typeof services>["report"]>[0]) {
  const r = await services(w).report(options);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r;
}

async function refusal(w: World, options: Parameters<ReturnType<typeof services>["report"]>[0]) {
  const r = await services(w).report(options);
  if (r.ok) throw new Error("expected a refusal");
  return r.error;
}

/** Commits every tracked and untracked change in the checkout. */
function commitAll(checkout: string, w: World, message: string) {
  w.sh(checkout, "git", "add", "-A");
  w.sh(checkout, "git", "commit", "--quiet", "-m", `${message}\n\nTicket: ${TICKET}`);
  return w.sh(checkout, "git", "rev-parse", "HEAD");
}

interface Started {
  w: World;
  checkout: string;
  base: string;
}

/** A base with files to modify and delete, then an initiative with one source commit. */
async function started(
  options: { id?: string; failing?: boolean; config?: Record<string, unknown> } = {},
): Promise<Started> {
  const w = createWorld(options.config ? { config: options.config } : {});
  worlds.push(w);
  w.commitFile(w.primary, "keep.txt", "one\ntwo\n", "add keep");
  w.commitFile(w.primary, "old.txt", "gone\n", "add old");
  w.sh(w.primary, "git", "push", "--quiet", "origin", "main");
  const id = options.id ?? TICKET;
  const issue = w.specIssue(id.split(".")[0] as string);
  const r = await w.cli(["start", id, "--issue", String(issue)]);
  if (r.code !== 0) throw new Error(`start failed: ${r.out}${r.err}`);
  const checkout = r.json.checkout as string;
  writeFileSync(path.join(checkout, "new.txt"), "a\nb\nc\n");
  writeFileSync(path.join(checkout, "keep.txt"), "one\ntwo\nthree\n");
  writeFileSync(path.join(checkout, "blob.bin"), Buffer.from([0, 1, 2, 0, 255]));
  w.sh(checkout, "git", "rm", "--quiet", "old.txt");
  if (options.failing) writeFileSync(path.join(checkout, "check.sh"), "exit 1\n");
  commitAll(checkout, w, "feat: change things");
  return { w, checkout, base: r.json.base.sha as string };
}

const type = "implementation";

/** observe + generate (+ narrative) + manifest, as the loop prescribes. */
async function author(s: Started, options: { write?: boolean } = {}) {
  await call(s.w, { action: "observe", id: TICKET });
  await call(s.w, { action: "generate", id: TICKET, type, title: "A change" });
  if (options.write !== false) writeNarrative(s.checkout);
  return call(s.w, { action: "manifest", id: TICKET, type });
}

function writeNarrative(checkout: string, file = REPORT) {
  const p = path.join(checkout, file);
  writeFileSync(p, readFileSync(p, "utf8").replaceAll(NARRATIVE_PLACEHOLDER, "The author's text."));
}

const problemsOf = (r: { value: Json }) => (r.value.problems as Json[]).map((p) => p.problem);

/** Verify the whole loop on a clean, passing candidate. */
async function happy(s: Started) {
  await s.w.cli(["verify", TICKET]);
  await author(s);
  commitAll(s.checkout, s.w, "docs: report");
  await s.w.cli(["verify", TICKET]);
}

describe("report observe", () => {
  test("refuses a dirty checkout", async () => {
    const s = await started();
    writeFileSync(path.join(s.checkout, "keep.txt"), "dirty\n");
    const error = await refusal(s.w, { action: "observe", id: TICKET });
    expect(error.code).toBe("dirty-checkout");
    expect(error.exit).toBe(1);
    expect(existsSync(path.join(s.checkout, DIR, "observations.json"))).toBe(false);
  });

  test("untracked files do not block an observation", async () => {
    const s = await started();
    writeFileSync(path.join(s.checkout, "scratch.txt"), "x\n");
    expect((await call(s.w, { action: "observe", id: TICKET })).ok).toBe(true);
  });

  test("before any verify, validation is NOT_RUN and no gate is PASS", async () => {
    const s = await started();
    const r = await call(s.w, { action: "observe", id: TICKET });
    expect(r.value).toMatchObject({ validation: "NOT_RUN", wrote: `${DIR}/observations.json` });
    const o = JSON.parse(readFileSync(path.join(s.checkout, DIR, "observations.json"), "utf8"));
    expect(o.validation).toBeNull();
    expect(o.gates).toEqual([
      { gate: "validation", status: "NOT_RUN", detail: "no validation of this commit is recorded" },
    ]);
  });

  test("after verify, the observation carries the commit, tree and every command's exit status", async () => {
    const s = await started({
      config: baseConfig({
        validation: {
          commands: [
            { name: "check", run: ["sh", "check.sh"] },
            { name: "second", run: ["sh", "-c", "exit 0"] },
          ],
        },
      }),
    });
    const v = await s.w.cli(["verify", TICKET]);
    expect(v.json.status).toBe("PASS");
    await call(s.w, { action: "observe", id: TICKET });
    const o = JSON.parse(readFileSync(path.join(s.checkout, DIR, "observations.json"), "utf8"));
    expect(o.candidate.commit).toBe(s.w.sh(s.checkout, "git", "rev-parse", "HEAD"));
    expect(o.candidate.tree).toBe(s.w.sh(s.checkout, "git", "rev-parse", "HEAD^{tree}"));
    expect(o.base.commit).toBe(s.base);
    expect(o).toMatchObject({
      repository: "acme/widgets",
      ticket: TICKET,
      validation: { status: "PASS" },
    });
    expect(o.validation.commands.map((c: Json) => [c.name, c.exitStatus])).toEqual([
      ["check", 0],
      ["second", 0],
    ]);
    expect(o.gates).toEqual([
      { gate: "check", status: "PASS", detail: null },
      { gate: "second", status: "PASS", detail: null },
    ]);
  });

  test("a failing validation is FAIL, never PASS", async () => {
    const s = await started({ failing: true });
    await s.w.cli(["verify", TICKET]);
    const r = await call(s.w, { action: "observe", id: TICKET });
    expect(r.value.validation).toBe("FAIL");
    expect((r.value.gates as Json[]).map((g) => g.status)).toEqual(["FAIL"]);
  });

  test("a validation of an earlier commit does not describe a later one", async () => {
    const s = await started();
    await s.w.cli(["verify", TICKET]);
    writeFileSync(path.join(s.checkout, "more.txt"), "m\n");
    commitAll(s.checkout, s.w, "feat: more");
    const r = await call(s.w, { action: "observe", id: TICKET });
    expect(r.value.validation).toBe("NOT_RUN");
  });

  test("changed files and counts match the diff: added, modified, deleted, binary", async () => {
    const s = await started();
    await call(s.w, { action: "observe", id: TICKET });
    const o = JSON.parse(readFileSync(path.join(s.checkout, DIR, "observations.json"), "utf8"));
    expect(o.changed.files).toEqual([
      { path: "blob.bin", change: "added", additions: null, deletions: null },
      { path: "keep.txt", change: "modified", additions: 1, deletions: 0 },
      { path: "new.txt", change: "added", additions: 3, deletions: 0 },
      { path: "old.txt", change: "deleted", additions: 0, deletions: 1 },
    ]);
    expect(o.changed).toMatchObject({ count: 4, additions: 4, deletions: 1, truncated: false });
  });

  test("an observation of an unchanged candidate is byte-identical", async () => {
    const s = await started();
    await call(s.w, { action: "observe", id: TICKET });
    const file = path.join(s.checkout, DIR, "observations.json");
    const first = readFileSync(file, "utf8");
    await call(s.w, { action: "observe", id: TICKET });
    expect(readFileSync(file, "utf8")).toBe(first);
    expect(first.endsWith("}\n")).toBe(true);
  });

  test("an unknown initiative is not found and an id is required", async () => {
    const s = await started();
    expect((await refusal(s.w, { action: "observe", id: "DEMO-099" })).code).not.toBe("internal");
    expect((await refusal(s.w, { action: "observe" })).code).toBe("usage");
  });
});

describe("report generate", () => {
  test("requires observations, a valid type, and a title for a new report", async () => {
    const s = await started();
    expect((await refusal(s.w, { action: "generate", id: TICKET, type, title: "T" })).code).toBe(
      "evidence-missing",
    );
    await call(s.w, { action: "observe", id: TICKET });
    expect((await refusal(s.w, { action: "generate", id: TICKET, title: "T" })).code).toBe("usage");
    expect(
      (await refusal(s.w, { action: "generate", id: TICKET, type: "nonsense", title: "T" })).code,
    ).toBe("usage");
    expect((await refusal(s.w, { action: "generate", id: TICKET, type })).code).toBe("usage");
    expect(existsSync(path.join(s.checkout, REPORT))).toBe(false);
  });

  test("creates the report at the default path with only unwritten sections outstanding", async () => {
    const s = await started();
    await call(s.w, { action: "observe", id: TICKET });
    const r = await call(s.w, { action: "generate", id: TICKET, type, title: "A change" });
    expect(r.value).toMatchObject({ mode: "created", wrote: REPORT, type });
    expect((r.value.problems as Json[]).map((p) => p.problem)).toEqual([
      "section-not-written",
      "section-not-written",
    ]);
    const md = readFileSync(path.join(s.checkout, REPORT), "utf8");
    expect(md.startsWith(`# ${TICKET} — A change\n`)).toBe(true);
    expect(md).toContain("## Changed behavior");
  });

  test("a second generate refreshes the regions and keeps the narrative", async () => {
    const s = await started();
    await call(s.w, { action: "observe", id: TICKET });
    await call(s.w, { action: "generate", id: TICKET, type, title: "A change" });
    writeNarrative(s.checkout);
    const before = readFileSync(path.join(s.checkout, REPORT), "utf8");
    expect(before).toContain("NOT RUN for this commit");

    // verify refuses untracked files, so the first round is committed before the next one.
    commitAll(s.checkout, s.w, "docs: first round");
    expect((await s.w.cli(["verify", TICKET])).json.status).toBe("PASS");
    await call(s.w, { action: "observe", id: TICKET });
    // The title is not needed, and not applied, when the report exists.
    const r = await call(s.w, { action: "generate", id: TICKET, type });
    expect(r.value).toMatchObject({ mode: "refreshed", problems: [] });
    const after = readFileSync(path.join(s.checkout, REPORT), "utf8");
    expect(after).not.toBe(before);
    expect(after).not.toContain("NOT RUN for this commit");
    expect(after).toContain("PASS at ");
    expect(after.split("The author's text.").length - 1).toBe(2);
  });

  test("refuses to overwrite a hand-written report and leaves it byte-identical", async () => {
    const s = await started();
    await call(s.w, { action: "observe", id: TICKET });
    const file = path.join(s.checkout, REPORT);
    const handWritten = "# My report\n\nWritten by hand.\n";
    mkdirSyncFor(file);
    writeFileSync(file, handWritten);
    const error = await refusal(s.w, { action: "generate", id: TICKET, type, title: "T" });
    expect(error.code).toBe("would-overwrite");
    expect(readFileSync(file, "utf8")).toBe(handWritten);
  });

  test("--report and --dir override the layout; absolute and parent paths are usage errors", async () => {
    const s = await started();
    for (const bad of ["/abs/report.md", "../escape.md", "a/../b.md", "a//b.md", ""]) {
      const e1 = await refusal(s.w, { action: "observe", id: TICKET, report: bad || "/" });
      expect([e1.code, e1.exit]).toEqual(["usage", 2]);
      const e2 = await refusal(s.w, { action: "observe", id: TICKET, dir: bad || "/" });
      expect([e2.code, e2.exit]).toEqual(["usage", 2]);
    }
    await call(s.w, { action: "observe", id: TICKET, dir: "custom/ev" });
    expect(existsSync(path.join(s.checkout, "custom/ev/observations.json"))).toBe(true);
    await call(s.w, {
      action: "generate",
      id: TICKET,
      type,
      title: "T",
      dir: "custom/ev",
      report: "custom/r.md",
    });
    expect(existsSync(path.join(s.checkout, "custom/r.md"))).toBe(true);
    expect(existsSync(path.join(s.checkout, REPORT))).toBe(false);
  });
});

function mkdirSyncFor(file: string) {
  mkdirSync(path.dirname(file), { recursive: true });
}

describe("report manifest", () => {
  test("requires the report", async () => {
    const s = await started();
    await call(s.w, { action: "observe", id: TICKET });
    expect((await refusal(s.w, { action: "manifest", id: TICKET, type })).code).toBe(
      "evidence-missing",
    );
  });

  test("lists the report and every evidence file except itself, sorted, with real hashes", async () => {
    const s = await started();
    await s.w.cli(["verify", TICKET]);
    mkdirSync(path.join(s.checkout, DIR), { recursive: true });
    writeFileSync(path.join(s.checkout, DIR, "extra.txt"), "extra\n");
    await author(s);
    const manifestFile = path.join(s.checkout, DIR, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    expect(manifest.schema).toBe("comforge-evidence-manifest/v2");
    expect(manifest.subject).toEqual({ ticket: TICKET, phase: null });
    expect(manifest.reportType).toBe(type);
    expect(manifest.candidate).toBe(s.w.sh(s.checkout, "git", "rev-parse", "HEAD"));
    expect(manifest.artifacts.map((a: Json) => a.path)).toEqual([
      `${DIR}/extra.txt`,
      `${DIR}/observations.json`,
    ]);
    const report = readFileSync(path.join(s.checkout, REPORT));
    expect(manifest.report).toEqual({
      path: REPORT,
      bytes: report.byteLength,
      sha256: sha(report),
    });
    for (const a of manifest.artifacts)
      expect(a.sha256).toBe(sha(readFileSync(path.join(s.checkout, a.path))));
    expect(readFileSync(manifestFile, "utf8").endsWith("}\n")).toBe(true);
  });
});

describe("report verify", () => {
  test("before the evidence is committed there is no manifest at HEAD", async () => {
    const s = await started();
    await s.w.cli(["verify", TICKET]);
    await author(s);
    expect((await refusal(s.w, { action: "verify", id: TICKET })).code).toBe("evidence-missing");
  });

  test("the full loop verifies, with exit 0", async () => {
    const s = await started();
    await happy(s);
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect(r.exit).toBe(0);
    expect(r.value).toMatchObject({ verified: true, problems: [], report: REPORT });
    expect(r.value.head).toBe(s.w.sh(s.checkout, "git", "rev-parse", "HEAD"));
    expect(r.value.candidate).not.toBe(r.value.head);
    expect(r.value.notice).toContain("not an approval");
  });

  test("the same loop through the real CLI entry", async () => {
    const s = await started();
    const run = async (...argv: string[]) => {
      const out: string[] = [];
      const r = await runCommand(parseArgs([...argv, "--json"]), s.w.rt());
      out.push(JSON.stringify(r.result));
      return { code: r.exit ?? 0, json: JSON.parse(out[0] as string) as Json };
    };
    await s.w.cli(["verify", TICKET]);
    expect((await run("report", "observe", TICKET)).json.action).toBe("observe");
    const g = await run("report", "generate", TICKET, "--type", type, "--title", "From the CLI");
    expect(g.json).toMatchObject({ mode: "created", wrote: REPORT });
    writeNarrative(s.checkout);
    expect((await run("report", "manifest", TICKET, "--type", type)).json.action).toBe("manifest");
    commitAll(s.checkout, s.w, "docs: report");
    await s.w.cli(["verify", TICKET]);
    const v = await run("report", "verify", TICKET);
    expect([v.code, v.json.verified]).toEqual([0, true]);

    const viaMain = await s.w.cli(["report", "verify", TICKET]);
    expect([viaMain.code, viaMain.json.verified]).toEqual([0, true]);
    const bad = await s.w.cli(["report", "bogus", TICKET]);
    expect([bad.code, bad.json.error]).toEqual([2, "usage"]);
    const noType = await s.w.cli(["report", "generate", TICKET, "--title", "x"]);
    expect(noType.json.error).toBe("usage");
  });

  test("a placeholder left in a narrative section is section-not-written", async () => {
    const s = await started();
    await s.w.cli(["verify", TICKET]);
    await author(s, { write: false });
    commitAll(s.checkout, s.w, "docs: report");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect(r.exit).toBe(1);
    expect(r.value.verified).toBe(false);
    expect(problemsOf(r)).toEqual(["section-not-written", "section-not-written"]);
  });

  test("an edited machine region is region-edited", async () => {
    const s = await started();
    await s.w.cli(["verify", TICKET]);
    await author(s, { write: false });
    writeNarrative(s.checkout);
    const p = path.join(s.checkout, REPORT);
    writeFileSync(p, readFileSync(p, "utf8").replace("**PASS**", "**FAIL**"));
    await call(s.w, { action: "manifest", id: TICKET, type });
    commitAll(s.checkout, s.w, "docs: report");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toEqual([{ problem: "region-edited", region: "gates" }]);
  });

  test("an artifact changed after the manifest is sha256-mismatch", async () => {
    const s = await started();
    await happy(s);
    writeFileSync(path.join(s.checkout, DIR, "extra.txt"), "added later\n");
    // A file that is in the manifest and then rewritten:
    const obs = path.join(s.checkout, DIR, "observations.json");
    writeFileSync(obs, `${readFileSync(obs, "utf8")} `);
    commitAll(s.checkout, s.w, "docs: touch evidence");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toContainEqual({
      path: `${DIR}/observations.json`,
      problem: "sha256-mismatch",
    });
  });

  test("a report changed after the manifest is sha256-mismatch", async () => {
    const s = await started();
    await happy(s);
    const p = path.join(s.checkout, REPORT);
    writeFileSync(p, `${readFileSync(p, "utf8")}\nAn afterthought.\n`);
    commitAll(s.checkout, s.w, "docs: afterthought");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect(r.value.problems).toEqual([{ path: REPORT, problem: "sha256-mismatch" }]);
  });

  test("a source file changed after the observation is changed-after-observation", async () => {
    const s = await started();
    await happy(s);
    writeFileSync(path.join(s.checkout, "new.txt"), "changed after\n");
    commitAll(s.checkout, s.w, "feat: late change");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toEqual([
      { problem: "changed-after-observation", paths: ["new.txt"] },
    ]);
  });

  test("a deleted artifact is missing", async () => {
    const s = await started();
    await happy(s);
    s.w.sh(s.checkout, "git", "rm", "--quiet", `${DIR}/observations.json`);
    s.w.sh(s.checkout, "git", "commit", "--quiet", "-m", `drop\n\nTicket: ${TICKET}`);
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect(r.value.problems).toContainEqual({
      path: `${DIR}/observations.json`,
      problem: "missing",
    });
    expect(problemsOf(r)).toContain("observations-unreadable");
  });

  test("observations taken when validation had not run are candidate-not-validated", async () => {
    const s = await started();
    await author(s);
    commitAll(s.checkout, s.w, "docs: report");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toEqual([
      { problem: "candidate-not-validated", validation: "NOT_RUN" },
    ]);
  });

  test("observations taken when validation had failed are candidate-not-validated", async () => {
    const s = await started({ failing: true });
    await s.w.cli(["verify", TICKET]);
    await author(s);
    commitAll(s.checkout, s.w, "docs: report");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect(r.value.problems).toEqual([{ problem: "candidate-not-validated", validation: "FAIL" }]);
  });

  test("a manifest for another ticket is subject-mismatch", async () => {
    const s = await started();
    await happy(s);
    const file = path.join(s.checkout, DIR, "manifest.json");
    const m = JSON.parse(readFileSync(file, "utf8"));
    m.subject.ticket = "OTHER-001";
    writeFileSync(file, `${JSON.stringify(m, null, 2)}\n`);
    commitAll(s.checkout, s.w, "docs: swap subject");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toEqual([
      { problem: "subject-mismatch", subject: { ticket: "OTHER-001", phase: null } },
    ]);
  });

  test("observations edited to claim a pass the lifecycle never recorded are refused", async () => {
    const s = await started();
    await author(s);
    const obsFile = path.join(s.checkout, DIR, "observations.json");
    const o = JSON.parse(readFileSync(obsFile, "utf8"));
    o.validation = {
      status: "PASS",
      at: "2026-01-01T00:00:00.000Z",
      snapshot: true,
      policy: "configuration",
      commands: [{ name: "test", exitStatus: 0, timedOut: false, durationMs: 1 }],
      summary: null,
      reason: null,
    };
    o.gates = [{ gate: "test", status: "PASS", detail: null }];
    writeFileSync(obsFile, `${JSON.stringify(o, null, 2)}\n`);
    // Regions and manifest are regenerated so every digest agrees with the forged facts.
    await call(s.w, { action: "generate", id: TICKET, type: "implementation" });
    await call(s.w, { action: "manifest", id: TICKET, type: "implementation" });
    commitAll(s.checkout, s.w, "docs: forged observations");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(problemsOf(r)).toContain("observations-not-in-ledger");
  });

  test("a tampered observations file is observations-digest-mismatch", async () => {
    const s = await started();
    await happy(s);
    const obsFile = path.join(s.checkout, DIR, "observations.json");
    const o = JSON.parse(readFileSync(obsFile, "utf8"));
    o.generatedBy.version = "9.9.9";
    const tampered = `${JSON.stringify(o, null, 2)}\n`;
    writeFileSync(obsFile, tampered);
    // The file's own hash is made to agree, so only the recorded digest can catch it.
    const mFile = path.join(s.checkout, DIR, "manifest.json");
    const m = JSON.parse(readFileSync(mFile, "utf8"));
    const entry = m.artifacts.find((a: Json) => a.path === `${DIR}/observations.json`);
    entry.sha256 = sha(tampered);
    entry.bytes = Buffer.byteLength(tampered);
    writeFileSync(mFile, `${JSON.stringify(m, null, 2)}\n`);
    commitAll(s.checkout, s.w, "docs: tamper");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toEqual([{ problem: "observations-digest-mismatch" }]);
  });

  test("a manifest made without --type is a problem unless verify names the type", async () => {
    const s = await started();
    await author(s);
    await call(s.w, { action: "manifest", id: TICKET });
    commitAll(s.checkout, s.w, "docs: report");
    const r = await call(s.w, { action: "verify", id: TICKET });
    expect(r.exit).toBe(1);
    expect(problemsOf(r)).toEqual(["report-type-missing", "candidate-not-validated"]);
    const named = await call(s.w, { action: "verify", id: TICKET, type });
    expect(problemsOf(named)).toEqual(["candidate-not-validated"]);
  });

  test("a legacy manifest at the initiative's path is not accepted as the loop's manifest", async () => {
    const s = await started();
    await happy(s);
    const mFile = path.join(s.checkout, DIR, "manifest.json");
    writeFileSync(
      mFile,
      JSON.stringify({ schemaVersion: 1, ticketId: TICKET, report: "x", artifacts: [] }),
    );
    commitAll(s.checkout, s.w, "docs: legacy");
    const error = await refusal(s.w, { action: "verify", id: TICKET });
    expect(error.code).toBe("evidence-missing");
  });
});

describe("report verify --manifest", () => {
  async function legacyWorld() {
    const w = createWorld();
    worlds.push(w);
    const reportText = "# Old report\n\nText.\n";
    const data = '{"k":1}\n';
    const manifest = {
      schemaVersion: 1,
      ticketId: "DEMO-005",
      classification: "audit",
      baseRevision: "a".repeat(40),
      retention: "keep",
      report: {
        path: "docs/old/DEMO-005-report.md",
        bytes: Buffer.byteLength(reportText),
        sha256: sha(reportText),
      },
      artifacts: [{ path: "data.json", bytes: Buffer.byteLength(data), sha256: sha(data) }],
    };
    w.commitFile(w.primary, "docs/old/DEMO-005-report.md", reportText, "add report");
    w.commitFile(w.primary, "docs/old/evidence/data.json", data, "add data");
    const at = w.commitFile(
      w.primary,
      "docs/old/evidence/manifest.json",
      `${JSON.stringify(manifest, null, 2)}\n`,
      "add manifest",
    );
    return { w, at, manifestPath: "docs/old/evidence/manifest.json", reportText };
  }

  test("a legacy v1 manifest verifies at its commit; extra keys are listed, not trusted", async () => {
    const { w, at, manifestPath } = await legacyWorld();
    const r = await call(w, { action: "verify", manifest: manifestPath });
    expect(r.exit).toBe(0);
    expect(r.value).toMatchObject({
      verified: true,
      supported: true,
      version: 1,
      commit: at,
      artifacts: 1,
      current: "current",
      unrecognised: ["baseRevision", "retention"],
      report: "docs/old/DEMO-005-report.md",
    });
  });

  test("after the report is edited later it still verifies at its own commit and is superseded", async () => {
    const { w, at, manifestPath, reportText } = await legacyWorld();
    w.commitFile(w.primary, "docs/old/DEMO-005-report.md", `${reportText}Edited.\n`, "edit report");
    const r = await call(w, { action: "verify", manifest: manifestPath });
    expect(r.value).toMatchObject({ verified: true, current: "superseded", commit: at });
    const explicit = await call(w, { action: "verify", manifest: manifestPath, commit: at });
    expect(explicit.value).toMatchObject({ verified: true, current: "superseded" });
  });

  test("a manifest verified against a commit where the bytes differ fails", async () => {
    const { w, manifestPath } = await legacyWorld();
    const first = w.sh(w.primary, "git", "rev-list", "--max-parents=0", "HEAD");
    const r = await services(w).report({ action: "verify", manifest: manifestPath, commit: first });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("not-found");
  });

  test("a tampered artifact is reported with its path", async () => {
    const { w, manifestPath } = await legacyWorld();
    w.commitFile(w.primary, "docs/old/evidence/data.json", '{"k":2}\n', "tamper");
    const head = w.sh(w.primary, "git", "rev-parse", "HEAD");
    const r = await call(w, { action: "verify", manifest: manifestPath, commit: head });
    expect([r.exit, r.value.verified]).toEqual([1, false]);
    expect(r.value.problems).toEqual([
      { path: "docs/old/evidence/data.json", problem: "sha256-mismatch" },
    ]);
  });

  test("a manifest whose report is a string is unsupported", async () => {
    const w = createWorld();
    worlds.push(w);
    w.commitFile(
      w.primary,
      "docs/odd/manifest.json",
      JSON.stringify({ schemaVersion: 1, ticketId: "DEMO-006", report: "r.md", artifacts: [] }),
      "odd manifest",
    );
    const r = await call(w, { action: "verify", manifest: "docs/odd/manifest.json" });
    expect(r.exit).toBe(1);
    expect(r.value).toMatchObject({ verified: false, supported: false, reason: "malformed" });
  });

  test("an unknown path and an unsafe path are refused", async () => {
    const w = createWorld();
    worlds.push(w);
    expect((await refusal(w, { action: "verify", manifest: "nope/manifest.json" })).code).toBe(
      "not-found",
    );
    expect((await refusal(w, { action: "verify", manifest: "../manifest.json" })).code).toBe(
      "usage",
    );
    expect((await refusal(w, { action: "verify", manifest: "/abs/manifest.json" })).code).toBe(
      "usage",
    );
  });

  test("a version 2 manifest verifies the same way", async () => {
    const s = await started();
    await happy(s);
    s.w.sh(s.checkout, "git", "push", "--quiet", "origin", "HEAD");
    const r = await call({ ...s.w, primary: s.checkout } as World, {
      action: "verify",
      manifest: `${DIR}/manifest.json`,
    });
    expect(r.value).toMatchObject({ verified: true, version: 2, current: "current" });
  });
});

describe("phase initiatives", () => {
  test("evidence lives under evidence/<TICKET>/phase-<phase>/ and the manifest records the phase", async () => {
    const s = await started({ id: `${TICKET}.a` });
    const dir = `${DIR}/phase-a`;
    await s.w.cli(["verify", `${TICKET}.a`]);
    const o = await call(s.w, { action: "observe", id: `${TICKET}.a` });
    expect(o.value.wrote).toBe(`${dir}/observations.json`);
    await call(s.w, { action: "generate", id: `${TICKET}.a`, type, title: "Phase" });
    writeNarrative(s.checkout);
    await call(s.w, { action: "manifest", id: `${TICKET}.a`, type });
    const manifest = JSON.parse(readFileSync(path.join(s.checkout, dir, "manifest.json"), "utf8"));
    expect(manifest.subject).toEqual({ ticket: TICKET, phase: "a" });
    expect(manifest.artifacts.map((a: Json) => a.path)).toEqual([`${dir}/observations.json`]);
    commitAll(s.checkout, s.w, "docs: phase report");
    const v = await call(s.w, { action: "verify", id: `${TICKET}.a` });
    expect(v.value).toMatchObject({ verified: true });
  });
});
