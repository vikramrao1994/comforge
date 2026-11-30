/**
 * Cost: none — the CLI in-process and as a child process, on a synthetic repository; no model
 *
 * `bun benchmarks/experiments/efficiency-001/cli.ts --root DIR --label NAME --out FILE`
 *
 * The CLI half of efficiency-001: the same scripted workflows run against the comforge source
 * tree at DIR, by each tree's own documented route, to the same end state. What is recorded is
 * what an agent's shell tool would return: characters and bytes of stdout and stderr, the
 * number of invocations and refusals, and process time.
 *
 * A scripted caller is not an agent: invocation counts are the fewest by each tree's route, not
 * model calls. Sizes are exact; no tokenizer runs. Process time is wall-clock on one machine.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const root = path.resolve(arg("--root") ?? ".");
const label = arg("--label") ?? "tree";
const out = arg("--out");

const { createWorld } = await import(path.join(root, "packages/cli/test/harness.ts"));
const index = await import(path.join(root, "packages/cli/src/index.ts"));
const supportsBrief = typeof index.brief === "function";
type World = ReturnType<typeof createWorld>;
type Run = {
  command: string;
  purpose: string;
  code: number;
  error: string | null;
  out: number;
  err: number;
};

const TICKET = "DEMO-001";
/** Whether the tree's CLI accepts --agent (probed once; an unknown flag is a usage error). */
const supportsAgent = await (async () => {
  const w = createWorld();
  try {
    return (await w.cli(["capabilities", "--agent"])).code === 0;
  } finally {
    w.dispose();
  }
})();
/** The output flags an agent is told to pass, per mode. The harness itself appends --json. */
const MODES = {
  documented: supportsAgent ? ["--agent"] : [],
  compact: ["--compact"],
} as const;
type Mode = keyof typeof MODES;

async function run(
  w: World,
  log: Run[],
  mode: Mode,
  args: string[],
  purpose: string,
  cwd?: string,
) {
  const r = await w.cli([...args, ...MODES[mode]], cwd);
  let error: string | null = null;
  if (r.code !== 0)
    try {
      error = JSON.parse(r.err).error ?? null;
    } catch {
      error = "unparsed";
    }
  log.push({
    command: args.slice(0, 2).join(" "),
    purpose,
    code: r.code,
    error,
    out: r.out.length,
    err: r.err.length,
  });
  return r;
}
const total = (log: Run[]) => ({
  invocations: log.length,
  refusals: log.filter((r) => r.code !== 0).length,
  stdoutChars: log.reduce((a, r) => a + r.out, 0),
  stderrChars: log.reduce((a, r) => a + r.err, 0),
  chars: log.reduce((a, r) => a + r.out + r.err, 0),
});

const resultDoc = (fields: Record<string, unknown>) => ({
  issueType: "implementation",
  outcome: "completed",
  summary: "Implemented a.",
  sections: { changed_behavior: "a exists." },
  findings: [],
  changedArtifacts: [],
  evidence: [],
  validation: [{ gate: "unit", command: "sh check.sh", status: "PASS" }],
  limitations: [],
  nextSteps: [],
  ...fields,
});

// --- 1. session start: what the quickstart tells an agent to run first ----------------------

async function sessionStart(mode: Mode) {
  const w = createWorld();
  try {
    await w.cli(["start", TICKET, "--issue", String(w.specIssue(TICKET))]);
    const log: Run[] = [];
    // Both quickstarts name `status`; the baseline's also asks for `capabilities` first.
    const quickstart = readFileSync(path.join(root, "packages/cli/llms.txt"), "utf8");
    const asksCapabilities = /Start with `comforge capabilities/.test(quickstart);
    if (asksCapabilities) await run(w, log, mode, ["capabilities"], "the command table");
    await run(w, log, mode, ["status"], "what exists");
    return {
      mode,
      asksCapabilities,
      quickstartChars: quickstart.length,
      ...total(log),
      steps: log,
    };
  } finally {
    w.dispose();
  }
}

// --- 2. an interrupted initiative, to a planned delivery ------------------------------------

async function resume(mode: Mode) {
  const w = createWorld();
  try {
    const issue = w.specIssue(TICKET);
    const started = await w.cli(["start", TICKET, "--issue", String(issue)]);
    const checkout = started.json.checkout as string;
    w.commitFile(checkout, "a.txt", "a\n", "feat: a");
    w.sh(checkout, "sh", "-c", "echo b > b.txt");
    const fixDirty = () => w.sh(checkout, "sh", "-c", "git add b.txt && git commit -qm 'feat: b'");
    const fixTrailers = () =>
      w.sh(
        checkout,
        "sh",
        "-c",
        `git reset -q --soft $(git merge-base HEAD origin/main) && git commit -qm 'feat: a and b' -m 'Ticket: ${TICKET}'`,
      );
    const log: Run[] = [];
    const plan = async (contract: string, runner: string, digest: string) => {
      const file = path.join(w.root, `result-${log.length}.json`);
      writeFileSync(
        file,
        JSON.stringify(
          resultDoc({
            contract,
            issueNumber: issue,
            ticketId: TICKET,
            specificationDigest: digest,
            sourceRevision: w.sh(checkout, "git", "rev-parse", "HEAD"),
            execution: { runner, model: "test-model" },
          }),
        ),
      );
      return run(
        w,
        log,
        mode,
        ["deliver", TICKET, "--title", "feat: a", "--result", file],
        "plan the delivery",
      );
    };
    let route: string;
    if (supportsBrief) {
      route = "brief, verify, plan";
      const b = await run(w, log, mode, ["context", "--initiative", TICKET], "resume brief");
      fixDirty();
      fixTrailers();
      await run(w, log, mode, ["verify", TICKET], "verify");
      await plan(
        b.json.requires.completion.contract,
        b.json.requires.completion.runner,
        b.json.specification.digest,
      );
    } else {
      route = "status, then one refusal per precondition";
      const st = await run(w, log, mode, ["status", TICKET], "where is it");
      await run(w, log, mode, ["verify", TICKET], "verify (refused: dirty)");
      fixDirty();
      await run(w, log, mode, ["verify", TICKET], "verify (refused: trailer)");
      fixTrailers();
      await run(w, log, mode, ["verify", TICKET], "verify");
      await plan("completion/v1", "agent", st.json.specification.digest);
      await plan("acme-completion/v1", "test-agent", st.json.specification.digest);
    }
    const last = log.at(-1) as Run;
    return {
      mode,
      route,
      endState: last.code === 0 ? "delivery planned" : `refused: ${last.error}`,
      githubWrites: w.gh.writes().length,
      ...total(log),
      steps: log,
    };
  } finally {
    w.dispose();
  }
}

// --- 3. repeated reads, a refusal, and a list at scale --------------------------------------

async function reads(mode: Mode, initiatives: number) {
  const w = createWorld();
  try {
    for (let i = 1; i <= initiatives; i++) {
      const id = `DEMO-${String(i).padStart(3, "0")}`;
      const st = await w.cli(["start", id, "--issue", String(w.specIssue(id))]);
      if (i === 1) {
        w.commitFile(st.json.checkout, "a.txt", "a\n", `feat: a\n\nTicket: ${id}`);
        await w.cli(["verify", id]);
      }
    }
    const status: Run[] = [];
    for (let i = 0; i < 3; i++) await run(w, status, mode, ["status", TICKET], "status");
    const brief: Run[] = [];
    if (supportsBrief) {
      const first = await run(w, brief, mode, ["context", "--initiative", TICKET], "brief");
      for (let i = 0; i < 2; i++)
        await run(
          w,
          brief,
          mode,
          ["context", "--initiative", TICKET, "--known", first.json.digest],
          "brief (known)",
        );
    }
    const list: Run[] = [];
    await run(w, list, mode, ["status"], "list");
    const summary: Run[] = [];
    await run(w, summary, mode, ["status", "--summary"], "list summary");
    const refusal: Run[] = [];
    await run(w, refusal, mode, ["status", "NOPE-1"], "unknown initiative");
    await run(w, refusal, mode, ["verify", "DEMO-002"], "nothing committed");
    return {
      mode,
      initiatives,
      threeStatusReads: total(status),
      threeBriefReads: supportsBrief ? total(brief) : "unsupported",
      listAll: total(list),
      listAllSummary: total(summary),
      twoRefusals: { ...total(refusal), codes: refusal.map((r) => r.error) },
    };
  } finally {
    w.dispose();
  }
}

// --- 4. process time: the real entry point as a child process -------------------------------

function processTime() {
  const w = createWorld();
  try {
    const entry = path.join(root, "packages/cli/src/cli.ts");
    const time = (args: string[]) => {
      const samples: number[] = [];
      for (let i = 0; i < 7; i++) {
        const t = performance.now();
        const r = spawnSync(process.execPath, [entry, ...args], {
          cwd: w.primary,
          env: w.env,
          encoding: "utf8",
        });
        if (r.error) throw r.error;
        samples.push(performance.now() - t);
      }
      samples.sort((a, b) => a - b);
      return {
        medianMs: Math.round((samples[3] as number) * 10) / 10,
        minMs: Math.round((samples[0] as number) * 10) / 10,
      };
    };
    return {
      runtime: `bun ${Bun.version} ${process.platform}-${process.arch}`,
      note: "seven runs each from source under Bun; the published package under Node is slower and is reported in the audit text, not here",
      version: time(["--version"]),
      status: time(["status", "--json"]),
      capabilities: time(["capabilities", "--json"]),
    };
  } finally {
    w.dispose();
  }
}

const result = {
  schema: "comforge-efficiency-cli/v1",
  label,
  tree: {
    cli: JSON.parse(readFileSync(path.join(root, "packages/cli/package.json"), "utf8")).version,
    supports: { brief: supportsBrief, agentMode: supportsAgent },
    documentedOutputFlags: supportsAgent ? "--agent" : "--json",
  },
  method: {
    sizes: "exact characters of stdout and stderr per invocation, as a shell tool returns them",
    modes:
      "documented: the flags the tree's quickstart tells an agent to pass; compact: --json --compact, which exists in both trees",
    calls: "the fewest invocations by each tree's own route to the same end state; not model calls",
    tokens: "no tokenizer ran",
    script: createHash("sha256")
      .update(readFileSync(import.meta.path))
      .digest("hex"),
  },
  sessionStart: [await sessionStart("documented"), await sessionStart("compact")],
  resume: [await resume("documented"), await resume("compact")],
  reads: [
    await reads("documented", 3),
    await reads("compact", 3),
    await reads("documented", 30),
    await reads("compact", 30),
  ],
  processTime: processTime(),
};
const text = `${JSON.stringify(result, null, 2)}\n`;
if (out) writeFileSync(out, text);
else process.stdout.write(text);
