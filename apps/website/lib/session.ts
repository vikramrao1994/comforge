/**
 * The homepage's recorded session (#162): excerpts of the demos' text transcripts, as typed facts
 * for `SessionReplay`, `OperationGate` and `DeliveryTrail`.
 *
 * Source: the transcripts in docs/demos/*.md, the real output of commands run against the
 * published packages and a local synthetic GitHub, re-recorded by CI on every pull request
 * (`bun run validate demos`). Nothing here is written by hand: a scene is a selection of whole
 * recorded steps, each found by its command; every value a visual states is parsed from a
 * recorded output line. A step that is missing, ambiguous or no longer says what the page states
 * is a build problem naming the transcript; nothing is defaulted.
 *
 * Display rules, the only changes made to a recorded step: a subshell wrapper `( cd <checkout> …
 * )` is shown as the commands it runs, and a display filter (`| jq …`, `| grep …`) is shown as
 * `| …`. Output lines are verbatim.
 */

export const DEMOS = "docs/demos";

export class SessionProblem extends Error {}

/** One recorded step: the narration before it, the command and its output, as the transcript has them. */
export interface Step {
  notes: string[];
  command: string[];
  output: string[];
  exit: number;
}

/** The ```console block under "## Text transcript", parsed into steps. */
export function parseTranscript(markdown: string, where: string): Step[] {
  const block = markdown.match(/## Text transcript\s+```console\n([\s\S]*?)\n```/)?.[1];
  if (!block) throw new SessionProblem(`${where}: no console block under "## Text transcript"`);
  const lines = block.split("\n");
  const steps: Step[] = [];
  let notes: string[] = [];
  let current: Step | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.startsWith("# ")) {
      if (current) {
        steps.push(current);
        current = null;
      }
      notes.push(line.slice(2));
    } else if (line.startsWith("$ ")) {
      if (current) steps.push(current);
      const command = [line.slice(2)];
      // A subshell spread over several lines ends at the line that closes it.
      if (command[0]?.startsWith("( ") && !command[0].trimEnd().endsWith(")")) {
        while (i + 1 < lines.length) {
          const next = lines[++i] as string;
          command.push(next);
          if (next.trimEnd().endsWith(")")) break;
        }
      }
      current = { notes, command, output: [], exit: 0 };
      notes = [];
    } else if (/^\[exit \d+\]$/.test(line)) {
      if (!current) throw new SessionProblem(`${where}: an exit status before any command`);
      current.exit = Number(line.slice(6, -1));
    } else if (current) {
      current.output.push(line);
    } else {
      throw new SessionProblem(`${where}: output before any command: ${line}`);
    }
  }
  if (current) steps.push(current);
  return steps;
}

/** The command as the page shows it (see the display rules above). */
export function displayCommand(command: string[]): string[] {
  let lines = command.map((l) => l.trim());
  const first = lines[0] ?? "";
  const wrapper = first.match(/^\( cd \S+(?: && (.*?))?$/);
  if (wrapper) {
    lines = [wrapper[1] ?? "", ...lines.slice(1)].filter((l) => l !== "");
    const last = lines.length - 1;
    lines[last] = (lines[last] ?? "").replace(/\s*\)$/, "");
  }
  return lines.map((l) => l.replace(/ \| (?:jq|grep) .*$/, " | …"));
}

/** The one step whose displayed command starts with `prefix` (the `nth` such step, from 0). */
function find(steps: Step[], prefix: string, where: string, nth = 0): Step {
  const found = steps.filter((s) => displayCommand(s.command).some((l) => l.startsWith(prefix)));
  const step = found[nth];
  if (!step) throw new SessionProblem(`${where}: no recorded step ${nth + 1} running "${prefix}"`);
  return step;
}

/** The single capture of `pattern` in the step's output. */
function value(step: Step, pattern: RegExp, where: string): string {
  const hits = step.output
    .map((l) => l.match(pattern)?.[1])
    .filter((v): v is string => v !== undefined);
  if (hits.length !== 1)
    throw new SessionProblem(
      `${where}: expected one line matching ${pattern} in "${step.command[0]}", found ${hits.length}`,
    );
  return hits[0] as string;
}

export interface SceneStep {
  note: string | null;
  command: string[];
  output: string[];
  exit: number;
}

export interface Scene {
  id: "context" | "blocked" | "corrected" | "delivered";
  label: string;
  /** What the scene ends with, parsed from its output. */
  outcome: string;
  tone: "neutral" | "denied" | "passed";
  demo: string;
  transcript: string;
  steps: SceneStep[];
}

export interface Session {
  scenes: Scene[];
  /** Recorded outcomes the governance section states. */
  gate: {
    architecture: { exit: number; finding: string; fix: string; passedAfterFix: boolean };
    security: { exit: number; blocking: number; findings: string[]; policy: string };
    publish: { exit: number; error: string };
    verifyAfterFix: string;
  };
  /** One recorded initiative from specification to pull request (the first-workflow demo). */
  delivery: {
    ticket: string;
    issue: number;
    digest: string;
    branch: string;
    checkout: string;
    commit: string;
    status: string;
    checks: string;
    pullRequest: number;
    /** The change the agent committed, read from the recorded command that appended it. */
    change: { file: string; added: string[]; subject: string };
    transcript: string;
  };
  transcripts: Record<string, string>;
}

const shown = (s: Step, keepOutput = true): SceneStep => ({
  note: s.notes.at(-1) ?? null,
  command: displayCommand(s.command),
  output: keepOutput ? s.output : [],
  exit: s.exit,
});

export function buildSession(read: (rel: string) => string): Session {
  const transcripts: Record<string, string> = {};
  const load = (demo: string) => {
    const file = `${DEMOS}/${demo}.md`;
    transcripts[demo] = file;
    return { file, steps: parseTranscript(read(file), file) };
  };

  // 1. Context: a search of committed decisions (the section read is ContextFlow's).
  const search = load("decision-search");
  const found = find(search.steps, "comforge knowledge search", search.file);
  const documents = found.output.filter((l) => /^\d+\. \S+ › .+ \[committed\]$/.test(l)).length;
  if (documents === 0)
    throw new SessionProblem(`${search.file}: the search found no committed document`);

  // 2–3. One run: an agent's change blocked by the base branch's policy, then corrected.
  const reg = load("security-blocked-regression");
  const edit = find(reg.steps, "printf '%s\\n' '{ \"permissions\"", reg.file);
  const check = find(reg.steps, "comforge security check", reg.file);
  const publish = find(reg.steps, "comforge publish", reg.file);
  const fix = find(reg.steps, "git checkout origin/main", reg.file);
  const verifyFixed = find(reg.steps, "comforge verify", reg.file, 1);
  const blocking = Number(
    value(check, /^comforge security check: fail — (\d+) blocking/, reg.file),
  );
  const findings = check.output
    .map((l) => l.match(/^BLOCK \[new\] (\S+)/)?.[1])
    .filter((v): v is string => !!v);
  if (findings.length !== blocking)
    throw new SessionProblem(
      `${reg.file}: ${blocking} blocking but ${findings.length} BLOCK lines`,
    );
  const policy = value(check, /policy (\S+ from base)/, reg.file);
  const publishError = value(publish, /^([a-z-]+): /, reg.file);
  const fixedStatus = value(verifyFixed, /^ {2}"status": "([A-Z]+)",$/, reg.file);
  value(fix, /^comforge security check: (pass) — 0 blocking/, reg.file);
  if (check.exit === 0 || publish.exit === 0)
    throw new SessionProblem(`${reg.file}: the blocked steps no longer exit non-zero`);

  // 4. Delivery: another recorded run, specification to pull request.
  const flow = load("first-workflow");
  const spec = find(flow.steps, "comforge spec publish", flow.file);
  const start = find(flow.steps, "comforge start", flow.file);
  const verify = find(flow.steps, "comforge verify", flow.file);
  const deliver = find(flow.steps, "comforge deliver", flow.file);
  // The commit: a recorded `printf '<lines>' >> <file> && git commit -qam $'<subject>…'`. The
  // lines it appends are the change, so a diff of additions is read from the command, not drawn.
  const commitStep = flow.steps.find((s) => s.command.join(" ").includes("git commit"));
  const appended = commitStep?.command
    .join(" ")
    .match(/printf '((?:[^'\\]|\\.)*)' >> (\S+) && git commit -qam \$'([^\\']+)/);
  if (!appended)
    throw new SessionProblem(`${flow.file}: the commit step no longer appends lines with printf`);
  const added = (appended[1] as string)
    .split("\\n")
    .filter((l) => l !== "")
    .map((l) => l.replaceAll("\\t", "\t"));
  if (added.length === 0) throw new SessionProblem(`${flow.file}: the commit appends no line`);
  const commit = value(verify, /^ {2}commit: ([0-9a-f]{40})$/, flow.file);
  const status = value(verify, /^ {2}status: ([A-Z]+)$/, flow.file);
  const pullRequest = Number(value(deliver, /^ {2}pullRequest: (\d+)$/, flow.file));
  // The recorder normalizes durations to `<ms>`, so the line is read by its fields, not as JSON.
  const commands = value(verify, /^ {2}commands: (\[.*\])$/, flow.file);
  const checks = [...commands.matchAll(/"name":"([^"]+)","exitStatus":(\d+)/g)].map((m) => ({
    name: m[1] as string,
    exitStatus: Number(m[2]),
  }));
  if (checks.length === 0) throw new SessionProblem(`${flow.file}: verify recorded no command`);

  // The architecture check (a separate run): a shortcut refused with its fix, then passed.
  const arch = load("architecture-check");
  const archFail = find(arch.steps, "comforge architecture check", arch.file);
  const archPass = find(arch.steps, "comforge architecture check", arch.file, 1);

  const scenes: Scene[] = [
    {
      id: "context",
      label: "Context",
      outcome: `${documents} committed documents found`,
      tone: "neutral",
      demo: "decision-search",
      transcript: search.file,
      steps: [shown(found)],
    },
    {
      id: "blocked",
      label: "Blocked",
      outcome: `${blocking} blocking findings · publish refused`,
      tone: "denied",
      demo: "security-blocked-regression",
      transcript: reg.file,
      steps: [shown(edit, false), shown(check), shown(publish)],
    },
    {
      id: "corrected",
      label: "Corrected",
      outcome: `verify ${fixedStatus}`,
      tone: "passed",
      demo: "security-blocked-regression",
      transcript: reg.file,
      steps: [shown(fix), shown(verifyFixed)],
    },
    {
      id: "delivered",
      label: "Delivered",
      outcome: `pull request #${pullRequest}`,
      tone: "passed",
      demo: "first-workflow",
      transcript: flow.file,
      steps: [shown(verify), shown(deliver)],
    },
  ];

  return {
    scenes,
    gate: {
      architecture: {
        exit: archFail.exit,
        finding: value(archFail, /^ {2}imports "[^"]+" \(runtime import\) — (.+)$/, arch.file),
        fix: value(archFail, /^ {2}fix: (.+)$/, arch.file),
        passedAfterFix: /^comforge architecture: pass/.test(archPass.output[0] ?? ""),
      },
      security: { exit: check.exit, blocking, findings, policy },
      publish: { exit: publish.exit, error: publishError },
      verifyAfterFix: fixedStatus,
    },
    delivery: {
      ticket: value(spec, /^ {2}ticket: (\S+)$/, flow.file),
      issue: Number(value(spec, /^ {2}issueNumber: (\d+)$/, flow.file)),
      digest: value(spec, /^ {2}digest: ([0-9a-f]{64})$/, flow.file),
      branch: value(start, /^ {2}branch: (\S+)$/, flow.file),
      checkout: value(start, /^ {2}checkout: (\S+)$/, flow.file),
      commit,
      status,
      checks: checks.map((c) => `${c.name} exit ${c.exitStatus}`).join(", "),
      pullRequest,
      change: { file: appended[2] as string, added, subject: appended[3] as string },
      transcript: flow.file,
    },
    transcripts,
  };
}
