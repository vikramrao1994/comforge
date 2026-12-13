import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLIENTS } from "../../app/utils/homepage";
import { extractTrace, outputBlocks, TRACES, type TraceSpec } from "../../lib/traces";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");

describe("recorded output on the homepage", () => {
  const page = [
    "Run it:",
    "",
    "```sh",
    "npx comforge thing",
    "```",
    "",
    "```text [output]",
    "comforge thing",
    "  ok: true",
    "```",
    "",
    "```text [output]",
    "other",
    "```",
  ].join("\n");
  const spec: TraceSpec = {
    key: "ledger",
    source: "docs/x.md",
    match: "ok: true",
    command: "npx comforge thing",
    notice: "n",
  };

  it("finds every output fence with its line", () => {
    expect(outputBlocks(page)).toEqual([
      { line: 7, text: "comforge thing\n  ok: true" },
      { line: 12, text: "other" },
    ]);
  });
  it("copies the one matching block, never edits it", () => {
    expect(extractTrace(page, spec)).toEqual({
      trace: { ...spec, output: "comforge thing\n  ok: true", line: 7 },
    });
  });
  it.each([
    ["no block matches", { match: "absent" }, /0 text \[output\] blocks/],
    ["two blocks match", { match: "o" }, /2 text \[output\] blocks/],
    [
      "the command is not on the page",
      { command: "npx comforge other" },
      /does not contain the command/,
    ],
  ])("refuses when %s", (_n, change, why) => {
    const got = extractTrace(page, { ...spec, ...change });
    expect("problem" in got && got.problem).toMatch(why);
  });
  it("builds every homepage trace from the guide that owns its task", () => {
    for (const s of TRACES) {
      const got = extractTrace(read(s.source), s);
      expect("problem" in got ? got.problem : "", s.key).toBe("");
    }
    expect(TRACES.map((t) => t.key)).toEqual(["knowledge", "governance", "artifacts", "ledger"]);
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

describe("the homepage's recorded proof (lib/proofs.ts)", async () => {
  const { buildProofs } = await import("../../lib/proofs");
  const { proofs, problems } = buildProofs(read);
  it("builds every layer's facts from the guides, with no problem", () => {
    expect(problems).toEqual([]);
    expect(Object.keys(proofs ?? {})).toEqual(["knowledge", "governance", "artifacts", "ledger"]);
  });
  it("states what the guides recorded, including the adverse outcomes", () => {
    expect(proofs?.knowledge.result.path).toBe("docs/decisions/0001-widget-cache.md");
    expect(proofs?.knowledge.freshness.current).toBe(true);
    expect(proofs?.governance.denied).toMatchObject({ command: "git push", mode: "enforce" });
    expect(proofs?.governance.accepted.commit).toBe(proofs?.governance.candidate.commit);
    expect(proofs?.artifacts.verify).toEqual({
      name: "mockup.png",
      verified: false,
      code: "integrity",
    });
    expect(proofs?.ledger.operations.map((o) => o.state)).toEqual(["succeeded", "indeterminate"]);
    expect(proofs?.ledger.executed).toBe(false);
  });
  it("refuses to build when a guide no longer records a fact", () => {
    const broken = (rel: string) =>
      rel === "docs/guides/exchange-artifacts.md"
        ? read(rel).replace(/^verify mockup\.png:.*$/m, "")
        : read(rel);
    const got = buildProofs(broken);
    expect(got.proofs).toBeNull();
    expect(got.problems.join()).toMatch(/exchange-artifacts\.md.*no verified read/);
  });
});
