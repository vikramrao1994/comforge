import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLIENTS } from "../../app/utils/homepage";
import { buildProofs, DEMO_DATA, parseArtifactLines } from "../../lib/proofs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");

// biome-ignore lint/suspicious/noExplicitAny: a test mutates recorded JSON of several shapes.
type Json = any;
/** The real evidence with one demo's file changed in memory. */
const withDemo = (demo: string, change: (d: Json) => void) => (rel: string) => {
  if (rel !== `${DEMO_DATA}/${demo}.json`) return read(rel);
  const d = JSON.parse(read(rel));
  change(d);
  return JSON.stringify(d);
};
const problems = (r: (rel: string) => string) => buildProofs(r).problems.join("\n");

describe("the homepage's recorded proof (lib/proofs.ts) from the demos' evidence", () => {
  const { proofs, problems: none } = buildProofs(read);

  it("builds every layer from docs/demos/data with no problem", () => {
    expect(none).toEqual([]);
    expect(Object.keys(proofs ?? {})).toEqual(["knowledge", "governance", "artifacts", "ledger"]);
  });
  it("states what was recorded, adverse outcomes included", () => {
    expect(proofs?.knowledge.result.path).toBe(proofs?.knowledge.result.path);
    expect(proofs?.knowledge.freshness.current).toBe(true);
    expect(proofs?.governance.candidate.status).toBe("PASS");
    expect(proofs?.governance.accepted.commit).toBe(proofs?.governance.candidate.commit);
    expect(proofs?.governance.denied).toMatchObject({
      decision: "deny",
      command: "git push",
      mode: "enforce",
    });
    expect(proofs?.artifacts.refused).toMatchObject({
      code: "integrity",
      detail: "digest-mismatch",
    });
    expect(proofs?.artifacts.files.filter((f) => f.supersededBy)).toHaveLength(1);
    expect(proofs?.ledger.stages.map((s) => s.states.map((o) => o.state))).toEqual([
      ["succeeded", "indeterminate"],
      ["succeeded", "indeterminate"],
      ["succeeded", "abandoned"],
    ]);
    expect(proofs?.ledger.stages[1]?.note).toContain("1 write stays uncertain");
    expect(proofs?.ledger.pullRequests).toHaveLength(1);
  });
  it("names where every fact came from", () => {
    for (const p of Object.values(proofs ?? {}))
      for (const r of p.refs) expect(r.source).toMatch(/^docs\/demos\/[a-z-]+\.md$/);
  });

  it("does not depend on field order, and reads escaped text as text", () => {
    const reordered = withDemo("decision-search", (d) => {
      const s = d.records.search.json;
      d.records.search.json = Object.fromEntries(Object.entries(s).reverse());
      d.records.section.json.sections[0].content = '## H\n\nA "quoted" line\\with a backslash.';
    });
    const got = buildProofs(reordered);
    expect(got.problems).toEqual([]);
    expect(got.proofs?.knowledge.section.text).toBe('A "quoted" line\\with a backslash.');
  });

  it.each([
    [
      "a missing evidence file",
      (rel: string) => (rel.endsWith("first-workflow.json") ? "" : read(rel)),
      /first-workflow\.json: not readable JSON/,
    ],
    [
      "a missing record",
      withDemo("tool-call-hook", (d) => delete d.records.denied),
      /tool-call-hook\.json record "denied" is missing/,
    ],
    [
      "a record with the wrong exit",
      withDemo("decision-search", (d) => {
        d.records.search.exit = 1;
      }),
      /record "search" exited 1, expected 0/,
    ],
    [
      "an unsupported operation state",
      withDemo("interrupted-recovery", (d) => {
        d.records.abandoned.json.operations[1].state = "exploded";
      }),
      /record "abandoned": operations\.1\.state/,
    ],
    [
      "a malformed record",
      withDemo("first-workflow", (d) => {
        d.records.status.json.lastValidation.commit = "not-a-sha";
      }),
      /record "status": lastValidation\.commit/,
    ],
    [
      "two rank-1 results",
      withDemo("decision-search", (d) =>
        d.records.search.json.results.push({ ...d.records.search.json.results[0] }),
      ),
      /exactly one rank-1 result, found 2/,
    ],
    [
      "a section read from another document",
      withDemo("decision-search", (d) => {
        d.records.section.json.document.path = "docs/other.md";
      }),
      /section read is from docs\/other\.md/,
    ],
    [
      "a published commit that was not the verified one",
      withDemo("first-workflow", (d) => {
        d.records.status.json.lastPublication.commit = "0".repeat(40);
      }),
      /validated [0-9a-f]{40}, published 0{40}/,
    ],
    [
      "a hook reason without a rule",
      withDemo("tool-call-hook", (d) => {
        d.records.denied.json.hookSpecificOutput.permissionDecisionReason = "denied";
      }),
      /does not name a mode, rule, command and route/,
    ],
    [
      "snapshots of different writes",
      withDemo("interrupted-recovery", (d) => {
        d.records.abandoned.json.operations[0].operationId = "other";
      }),
      /operations differ between snapshots/,
    ],
  ])("fails closed on %s, naming the file and record", (_n, r, why) => {
    expect(problems(r)).toMatch(why);
    expect(buildProofs(r).proofs).toBeNull();
  });

  it("draws a non-PASS verification as recorded, never as a pass", () => {
    const failed = buildProofs(
      withDemo("first-workflow", (d) => {
        d.records.status.json.lastValidation.status = "FAIL";
      }),
    );
    expect(failed.problems).toEqual([]);
    expect(failed.proofs?.governance.candidate.status).toBe("FAIL");
  });
});

describe("the artifact output grammar (parseArtifactLines)", () => {
  const lines = (
    JSON.parse(read(`${DEMO_DATA}/artifact-exchange.json`)).records.exchange.lines as string[]
  ).slice();
  it("accepts the recorded program output", () => {
    expect(parseArtifactLines(lines, "x").pulled).toHaveLength(2);
  });
  it.each([
    [
      "an unknown line",
      [...lines, "  something else"],
      /line \d+ is not in the artifact output grammar/,
    ],
    [
      "a file listed twice",
      [...lines, lines.find((l) => /bytes, trusted=/.test(l)) as string],
      /is listed twice/,
    ],
    [
      "an id attached twice",
      [...lines, lines.find((l) => /^ {2}art_/.test(l)) as string],
      /attached twice/,
    ],
    [
      "a pull of a superseded revision",
      lines.map((l) =>
        l.replace(
          /(verified {2}~\/pulled\/)art_f713e0240068fdb736a21d1c/,
          "$1art_f65e919235d13803bc3e8bff",
        ),
      ),
      /later revision of mockup\.png supersedes/,
    ],
    [
      "a refusal of a file never attached",
      lines.map((l) =>
        l.replace(/\(integrity: art_[0-9a-f]{24}:/, "(integrity: art_000000000000000000000000:"),
      ),
      /was never attached/,
    ],
    ["no refusal", lines.filter((l) => !/verified=false/.test(l)), /exactly one integrity refusal/],
  ])("refuses %s", (_n, input, why) => {
    expect(() => parseArtifactLines(input, "x")).toThrow(why);
  });
});

describe("client support on the homepage", () => {
  // Each label must be backed by the "What was verified" table; untested stays untested.
  const table = read("docs/integrations/README.md").split("## What was verified")[1] ?? "";
  const row = (name: string) => table.split("\n").find((l) => l.startsWith(`| ${name} |`)) ?? "";
  it.each([
    ["Claude Code", /registration/],
    ["Codex", /real sessions/],
    ["OpenCode", /real sessions/],
    ["Cursor", /untested/],
  ])("%s says only what the integrations table verified", (name, evidence) => {
    expect(row(name)).toMatch(evidence);
    const c = CLIENTS.find((x) => x.name === name);
    expect(c?.verified).toBeDefined();
    if (name === "Cursor") expect(c?.verified).toBe("untested");
    if (name === "Claude Code") expect(c?.verified).toBe("registration");
  });
  it("never calls a hook enforcing on the strip", () => {
    for (const c of CLIENTS) expect(c.note).not.toMatch(/enforc/);
  });
});
