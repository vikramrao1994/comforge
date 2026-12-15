import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildConnected,
  buildRepositoryCase,
  buildSwitch,
  CONNECTED_DATA,
  CONNECTED_DEMO,
  ConnectedProblem,
  REPOSITORY_CASE,
  SWITCH_TRIAL,
} from "../../lib/connected";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (rel: string) => readFileSync(path.join(REPO, rel), "utf8");
/** The real files with one changed in memory. */
const changed = (file: string, change: (text: string) => string) => (rel: string) =>
  rel === file ? change(read(rel)) : read(rel);

describe("the connected-agents run (lib/connected.ts)", () => {
  const c = buildConnected(read);

  it("tells the five stages in order, each with its actor, transport and principal from the narration", () => {
    expect(c.stages.map((s) => s.label)).toEqual(["Plan", "Build", "Verify", "Deliver", "Review"]);
    expect(c.stages.map((s) => s.transport)).toEqual([
      "MCP",
      "CLI, local checkout",
      "CLI",
      "CLI",
      "MCP",
    ]);
    expect(c.stages.map((s) => s.principal)).toEqual(["planner", null, null, null, "reviewer"]);
    // Every command shown is a recorded one.
    const transcript = read(CONNECTED_DEMO);
    for (const s of c.stages)
      for (const cmd of s.commands) for (const o of cmd.output) expect(transcript).toContain(o);
  });

  it("names each principal's profiles and writes as the host recorded them; the reader has none", () => {
    const by = Object.fromEntries(c.principals.map((p) => [p.id, p]));
    expect(by.planner?.profiles).toEqual(["read-only", "publisher"]);
    expect(by.planner?.writes).toContain("comforge_publish_specification");
    expect(by.reviewer?.writes).toEqual(["comforge_publish_review"]);
    expect(by.reader?.writes).toEqual([]);
    // No principal of this host can start, verify or deliver: those ran through the CLI.
    for (const p of c.principals)
      for (const w of p.writes) expect(w).not.toMatch(/start|verify|deliver/);
  });

  it("binds every stage to one digest and one commit, and keeps the refused write", () => {
    expect(c.stages[0]?.packet.value).toBe(c.stages[1]?.packet.value);
    const commit = c.stages[2]?.packet.value;
    expect(c.stages[3]?.packet.value).toBe(commit);
    expect(c.stages[4]?.packet.value).toBe(commit);
    expect(c.refused).toMatchObject({
      principal: "reader",
      tool: "comforge_publish_review",
      exit: 1,
    });
    expect(c.verified).toMatch(/integrity verified .* stale false$/);
  });

  it("is a build problem when the coding agent started from another digest", () => {
    const other = changed(CONNECTED_DEMO, (md) =>
      md.replace(/"digest":"[0-9a-f]{4}/, '"digest":"0000'),
    );
    expect(() => buildConnected(other)).toThrow(/started with/);
  });

  it("is a build problem when the review is bound to another head, or the reader's write went through", () => {
    const head = changed(CONNECTED_DEMO, (md) =>
      md.replace(/reviewedHead: [0-9a-f]{4}/, "reviewedHead: 0000"),
    );
    expect(() => buildConnected(head)).toThrow(ConnectedProblem);
    const allowed = changed(CONNECTED_DEMO, (md) =>
      md.replace(
        "refused, not a tool of this principal\n[exit 1]",
        "advisory review of #101: created",
      ),
    );
    expect(() => buildConnected(allowed)).toThrow(ConnectedProblem);
  });

  it("is a build problem when the structured evidence disagrees with the transcript", () => {
    const other = changed(CONNECTED_DATA, (json) =>
      json.replace(/"prNumber": \d+/g, '"prNumber": 999'),
    );
    expect(() => buildConnected(other)).toThrow(/publication/);
  });
});

describe("the repository case (evidence/homepage-006)", () => {
  it("states what was recorded and that no connected review was", () => {
    const r = buildRepositoryCase(read);
    expect(r).toMatchObject({
      issue: 162,
      pullRequest: 163,
      files: 3,
      pulledVerified: 3,
      reviewRecorded: false,
    });
    // The screenshots are bound to the head they show, which is not the merged head.
    expect(r.screenshotCommit).not.toBe(r.mergedHead);
  });

  it("refuses a case whose files were not all pulled verified", () => {
    const fewer = changed(REPOSITORY_CASE, (json) =>
      json.replace('"pulledVerified": 3', '"pulledVerified": 2'),
    );
    expect(() => buildRepositoryCase(fewer)).toThrow(/pulled verified/);
  });
});

describe("switching agents mid-task (evidence/agent-interop-001)", () => {
  it("names three different agents, the one prompt the second was given, and the contamination", () => {
    const s = buildSwitch(read);
    expect(s.agents).toEqual(["Claude Code", "Codex", "OpenCode"]);
    expect(s.prompt).toBe("continue DEMO-001");
    expect(s).toMatchObject({
      pullRequest: 101,
      duplicateWrites: 0,
      synthetic: true,
      contaminated: true,
    });
  });
  it("is a build problem when the second agent was given more than one prompt", () => {
    const more = changed(SWITCH_TRIAL, (json) =>
      json.replace("only 'continue DEMO-001'", "the full specification"),
    );
    expect(() => buildSwitch(more)).toThrow(/single prompt/);
  });
});
