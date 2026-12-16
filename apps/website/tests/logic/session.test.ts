import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildSession,
  DEMOS,
  displayCommand,
  parseTranscript,
  SessionProblem,
} from "../../lib/session";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");
/** The real transcripts with one demo's page changed in memory. */
const withDemo = (demo: string, change: (md: string) => string) => (rel: string) =>
  rel === `${DEMOS}/${demo}.md` ? change(read(rel)) : read(rel);

const page = (block: string) => `# Demo\n\n## Text transcript\n\n\`\`\`console\n${block}\n\`\`\`\n`;

describe("transcript parsing (lib/session.ts)", () => {
  it("splits narration, command, output and exit status, a multi-line subshell included", () => {
    const steps = parseTranscript(
      page(
        [
          "# first",
          "$ comforge a --json | jq '.x'",
          "## heading inside output",
          "  indented",
          "[exit 1]",
          "# second",
          "$ ( cd ../w",
          "  printf 'x' > f",
          "  git commit -qm 'y' )",
          "$ comforge b",
          "done",
        ].join("\n"),
      ),
      "t",
    );
    expect(steps).toEqual([
      {
        notes: ["first"],
        command: ["comforge a --json | jq '.x'"],
        output: ["## heading inside output", "  indented"],
        exit: 1,
      },
      {
        notes: ["second"],
        command: ["( cd ../w", "  printf 'x' > f", "  git commit -qm 'y' )"],
        output: [],
        exit: 0,
      },
      { notes: [], command: ["comforge b"], output: ["done"], exit: 0 },
    ]);
  });
  it("refuses a page without a transcript, or output before any command", () => {
    expect(() => parseTranscript("# Demo\n", "t")).toThrow(SessionProblem);
    expect(() => parseTranscript(page("stray output"), "t")).toThrow(/output before any command/);
  });
  it("shows a subshell as its commands and a display filter as an ellipsis, nothing else", () => {
    expect(displayCommand(["( cd ../w && comforge check --base origin/main )"])).toEqual([
      "comforge check --base origin/main",
    ]);
    expect(displayCommand(["( cd ../w", "  printf 'x' > f", "  git commit -qm 'y' )"])).toEqual([
      "printf 'x' > f",
      "git commit -qm 'y'",
    ]);
    expect(displayCommand(["comforge prs --json | jq -r '.x'"])).toEqual([
      "comforge prs --json | …",
    ]);
    expect(displayCommand(["comforge deliver X --execute | grep -v '^  stages:'"])).toEqual([
      "comforge deliver X --execute | …",
    ]);
    expect(displayCommand(["comforge verify X"])).toEqual(["comforge verify X"]);
  });
});

describe("the recorded session from the demos' transcripts", () => {
  const session = buildSession(read);

  it("tells four scenes in order, each from its transcript, outcomes parsed from output", () => {
    expect(session.scenes.map((s) => [s.id, s.demo])).toEqual([
      ["context", "decision-search"],
      ["blocked", "security-blocked-regression"],
      ["corrected", "security-blocked-regression"],
      ["delivered", "first-workflow"],
    ]);
    expect(session.scenes[1]?.outcome).toMatch(/^\d+ blocking findings · publish refused$/);
    expect(session.scenes[2]?.outcome).toBe("verify PASS");
    expect(session.scenes[3]?.outcome).toMatch(/^pull request #\d+$/);
    // Every shown line is a recorded line: outputs are verbatim slices of the transcript.
    for (const s of session.scenes) {
      const transcript = read(s.transcript);
      for (const st of s.steps) for (const o of st.output) expect(transcript).toContain(o);
    }
  });
  it("keeps the adverse outcomes: non-zero exits on the blocked steps, each finding named", () => {
    const blocked = session.scenes[1];
    expect(blocked?.steps.filter((s) => s.exit !== 0)).toHaveLength(2);
    expect(session.gate.security.findings).toHaveLength(session.gate.security.blocking);
    expect(session.gate.security.policy).toMatch(/from base$/);
    expect(session.gate.publish.error).toBe("validation-failed");
    expect(session.gate.architecture.exit).toBe(1);
    expect(session.gate.architecture.passedAfterFix).toBe(true);
  });
  it("binds the delivery to one commit: the one verified is the one the pull request was opened for", () => {
    const d = session.delivery;
    expect(d.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(d.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(d.status).toBe("PASS");
    expect(d.checks).toMatch(/exit 0/);
    const delivered = session.scenes[3]?.steps.flatMap((s) => s.output).join("\n");
    expect(delivered).toContain(`commit: ${d.commit}`);
    expect(delivered).toContain(`pullRequest: ${d.pullRequest}`);
  });
  it("is a build problem when a transcript no longer says what the page states", () => {
    expect(() =>
      buildSession(
        withDemo("security-blocked-regression", (md) =>
          md.replace("publish refused", "").replace("$ comforge publish", "$ comforge plan"),
        ),
      ),
    ).toThrow(/no recorded step 1 running "comforge publish"/);
    expect(() =>
      buildSession(withDemo("first-workflow", (md) => md.replace(/ {2}pullRequest: \d+\n/, ""))),
    ).toThrow(/pullRequest/);
    expect(() =>
      buildSession(
        withDemo("security-blocked-regression", (md) =>
          md.replace("BLOCK [new] ci/check-removed", "WARN ci/check-removed"),
        ),
      ),
    ).toThrow(/3 blocking but 2 BLOCK lines/);
  });
  it("reads the committed change from the recorded command that appended it", () => {
    const { delivery } = buildSession(read);
    expect(delivery.change).toEqual({
      file: "Makefile",
      added: ["widget:", "\t@echo widget"],
      subject: "feat: widget command",
    });
    const other = withDemo("first-workflow", (md) => md.replace(">> Makefile", "> Makefile"));
    expect(() => buildSession(other)).toThrow(/no longer appends/);
  });
});
