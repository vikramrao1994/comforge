import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { call } from "../host.ts";
import { lineDiff } from "../policies.ts";

// The policy editors' engine side: the published @comforge/validation judges every draft; the
// engine only reads, previews and writes the exact previewed text, bound to the file's revision.

const HYGIENE = {
  schema: "comforge-hygiene-policy/v1",
  pathSets: { decisions: [{ glob: "docs/decisions/*.md", reason: "kept" }] },
  rules: [
    { id: "decisions-kept", type: "protected-change", severity: "error", set: "decisions", changes: ["D", "R"] },
    { id: "big", type: "large-file", severity: "error", maxBytes: 1048576 },
  ],
};

function repository(): { checkout: string; env: Record<string, string> } {
  const checkout = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-desktop-policy-")));
  writeFileSync(path.join(checkout, "comforge.hygiene.json"), `${JSON.stringify(HYGIENE, null, 2)}\n`);
  return { checkout, env: { HOME: checkout, PATH: process.env.PATH ?? "" } };
}
/** What the policy methods answer, as these tests read it. */
type Answer = {
  path: string;
  exists: boolean;
  revision: string | null;
  value: typeof HYGIENE;
  text: string;
  written: boolean;
  classification: string;
  changes: { code: string; effect: string }[];
  diff: { lines: string[] };
};
const run = async (method: string, params: Record<string, unknown>, env: Record<string, string>) => call("t", method, params, { env });
const ok = async (method: string, params: Record<string, unknown>, env: Record<string, string>) => {
  const r = await run(method, params, env);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.result as Answer;
};

describe("policy files", () => {
  test("read, preview without writing, then write only the previewed text at the previewed revision", async () => {
    const { checkout, env } = repository();
    const read = await ok("policyRead", { checkout, kind: "hygiene" }, env);
    expect(read).toMatchObject({ path: "comforge.hygiene.json", exists: true });
    const draft = structuredClone(read.value);
    (draft.rules[1] as { maxBytes: number }).maxBytes = 262144; // a lower limit: stricter
    const before = readFileSync(path.join(checkout, "comforge.hygiene.json"), "utf8");
    const preview = await ok("policyPreview", { checkout, kind: "hygiene", draft }, env);
    expect(readFileSync(path.join(checkout, "comforge.hygiene.json"), "utf8")).toBe(before);
    expect(preview.revision).toBe(read.revision);
    expect(preview.diff.lines.some((l: string) => l.startsWith("+") && l.includes("262144"))).toBe(true);
    const written = await ok("policyApply", { checkout, kind: "hygiene", draft, expectRevision: preview.revision }, env);
    expect(written.written).toBe(true);
    expect(JSON.parse(readFileSync(path.join(checkout, "comforge.hygiene.json"), "utf8")).rules[1].maxBytes).toBe(262144);
    // The same draft again changes nothing; a stale revision is refused.
    expect((await ok("policyApply", { checkout, kind: "hygiene", draft, expectRevision: written.revision }, env)).written).toBe(false);
    (draft.rules[1] as { maxBytes: number }).maxBytes = 1000;
    const stale = await run("policyApply", { checkout, kind: "hygiene", draft, expectRevision: preview.revision }, env);
    expect(stale.ok ? null : stale.error.code).toBe("policy-stale");
  });

  test("a relaxation is named by the published policy engine", async () => {
    const { checkout, env } = repository();
    const draft = structuredClone(HYGIENE);
    draft.rules = draft.rules.filter((r) => r.id !== "decisions-kept");
    const preview = await ok("policyPreview", { checkout, kind: "hygiene", draft }, env);
    expect(["relaxed", "mixed"]).toContain(preview.classification);
    expect(preview.changes.some((c: { code: string; effect: string }) => c.effect === "relaxed" && c.code.includes("removed"))).toBe(true);
  });

  test("a draft the policy engine cannot parse is refused with its issues, and nothing is written", async () => {
    const { checkout, env } = repository();
    const draft = { ...structuredClone(HYGIENE), rules: [{ id: "x", type: "no-such-rule", severity: "error" }] };
    const r = await run("policyPreview", { checkout, kind: "hygiene", draft }, env);
    expect(r.ok ? null : r.error.code).toBe("policy-invalid");
    const applied = await run("policyApply", { checkout, kind: "hygiene", draft, expectRevision: null }, env);
    expect(applied.ok).toBe(false);
    expect(JSON.parse(readFileSync(path.join(checkout, "comforge.hygiene.json"), "utf8"))).toEqual(HYGIENE);
  });

  test("a linked policy file is neither read nor written", async () => {
    const { checkout, env } = repository();
    const elsewhere = realpathSync(mkdtempSync(path.join(tmpdir(), "comforge-desktop-elsewhere-")));
    writeFileSync(path.join(elsewhere, "target.json"), "{}\n");
    symlinkSync(path.join(elsewhere, "target.json"), path.join(checkout, "comforge.architecture.json"));
    const r = await run("policyRead", { checkout, kind: "architecture" }, env);
    expect(r.ok ? null : r.error.code).toBe("policy-unsafe");
  });

  test("values the editors do not show are kept", async () => {
    const { checkout, env } = repository();
    const read = await ok("policyRead", { checkout, kind: "hygiene" }, env);
    const draft = structuredClone(read.value);
    (draft.pathSets.decisions[0] as { reason: string }).reason = "decisions are superseded";
    const preview = await ok("policyPreview", { checkout, kind: "hygiene", draft }, env);
    expect(JSON.parse(preview.text).rules).toEqual(HYGIENE.rules);
  });

  test("the difference shows changed lines with context and elides the rest", () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const b = a.replace("line 10", "line ten");
    const d = lineDiff(a, b);
    expect(d.lines).toContain("- line 10");
    expect(d.lines).toContain("+ line ten");
    expect(d.lines).toContain("  …");
    expect(d.lines.length).toBeLessThan(12);
  });
});
