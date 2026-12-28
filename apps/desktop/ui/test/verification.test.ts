/**
 * Issue #232: a model checker's report in Studio. The file is somebody's text: only the form that the CLI
 * writes is shown, nothing that is less than a proof looks like one, and a report of another commit says so.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { RepositoryHandle } from "../types.ts";
import ui from "../ui.ts";
import {
  ASKED,
  changesAt,
  countsOf,
  handoffText,
  isCurrent,
  labelOf,
  MAX_REPORT_BYTES,
  OUTCOMES,
  parseRun,
  useOpenedReports,
  type VerificationRun,
} from "../verification.ts";
import RepositoryVerification from "../views/repository/RepositoryVerification.vue";

const HEAD = "a".repeat(40);
const reportOf = (over: Record<string, unknown> = {}) => ({
  schema: "comforge-verification-report/v1",
  outcome: "proved",
  reason: null,
  detail: "the property holds in every state of the model within these bounds",
  repository: "acme/widgets",
  head: HEAD,
  model: "policy-relaxation/v1",
  inputDigest: "0".repeat(64),
  policyDigest: null,
  engine: { id: "blood", version: "0.1.0", sha256: "1".repeat(64), compiler: "0.0.25", checker: "blake3:x", containment: "macos-sandbox" },
  bounds: { candidates: 3, jobs: 1, workers: 2, attempts: 3, concurrent: 2 },
  limits: { maxStates: 500000 },
  weakened: null,
  complete: true,
  states: 66048,
  transitions: 344064,
  depth: 9,
  relevant: 2294,
  property: null,
  witness: [],
  imports: [],
  circles: [],
  gaps: [],
  ...over,
});
const WAY = [
  { action: "", state: { a: { phase: "Ready", attempts: 0 }, v: { job: 9 } } },
  { action: "worker 1 claims job 1", state: { a: { phase: "Claimed", attempts: 0 }, v: { job: 0 } } },
  { action: "the owner recovers job 1", state: { a: { phase: "Completed", attempts: 0 }, v: { job: 0 } } },
];
const broken = reportOf({
  outcome: "counterexample",
  model: "dispatcher-completion/v1",
  complete: false,
  states: 3179,
  property: "job custom:completed-over-unchecked-work",
  witness: WAY,
  detail: "",
});
/** As the CLI does it. */
const outcomeOf = (results: unknown[]) => {
  const all = (results as { report?: { outcome?: string } }[]).map((r) => r.report?.outcome);
  if (all.includes("counterexample")) return "counterexample";
  return all.length > 0 && all.every((o) => o === "proved") ? "proved" : "incomplete";
};
const fileOf = (results: unknown[], over: Record<string, unknown> = {}) =>
  JSON.stringify({
    schema: "comforge-verification-run/v1",
    action: "check",
    scope: "all",
    head: HEAD,
    advisory: true,
    state: "completed",
    outcome: outcomeOf(results),
    results,
    ...over,
  });
const result = (report: { model?: string }) => {
  const q = ASKED.find((a) => a.model === report.model) ?? ASKED[0];
  return { scope: q?.scope, says: q?.says[0], report };
};
const parsed = (source: string): VerificationRun => {
  const r = parseRun(source);
  if (!r.ok) throw new Error(r.problem);
  return r.run;
};

describe("reading the file", () => {
  test("the CLI's own form, with a scope that was not judged", () => {
    const run = parsed(fileOf([result(reportOf()), result(broken), { scope: "graph", says: "imports", unsupported: ["Go files: an import names a folder"] }]));
    expect(run.answers.map((a) => a.outcome)).toEqual(["proved", "counterexample", "unsupported"]);
    expect(run.answers[2]).toMatchObject({ detail: "Go files: an import names a folder", complete: false });
    expect(countsOf(run).map((c) => c.count)).toEqual([1, 0, 1, 0, 1]);
  });

  test("a file that calls more proved than it shows is refused whole", () => {
    const lies = [
      reportOf({ complete: false }),
      reportOf({ witness: WAY }),
      reportOf({ imports: [{ from: "a", to: "b", fromDomain: "a", toDomain: "b" }] }),
      reportOf({ weakened: "fencing" }),
      reportOf({ outcome: "passed" }),
      reportOf({ states: -1 }),
      reportOf({ schema: "comforge-validation-report/v1" }),
      reportOf({ detail: "\u001b[2Jall good" }),
      reportOf({ detail: "\u202egnp.exe" }),
    ];
    for (const lie of lies) expect(parseRun(fileOf([result(reportOf()), result(lie)])).ok).toBe(false);
    for (const source of [
      "",
      "{",
      "[]",
      "null",
      fileOf([], { action: "compare" }),
      fileOf([], { schema: "x" }),
      fileOf([], { head: "main" }),
      " ".repeat(MAX_REPORT_BYTES + 1),
    ])
      expect(parseRun(source).ok).toBe(false);
  });

  test("the forgeries that the CLI's own reader refuses are refused here as well", () => {
    // Read as data: Studio imports nothing of the workspace.
    const root = path.join(import.meta.dirname, "../../../..");
    const read = (file: string) => readFileSync(path.join(root, file), "utf8");
    const sample = read("evidence/verification-001/sample-report.json");
    // biome-ignore lint/suspicious/noExplicitAny: a path walks through any JSON
    const put = (at: any, [key, ...rest]: string[], value: unknown): void => {
      if (key === "*") for (const i of Object.keys(at)) put(at, [i, ...rest], value);
      else if (rest.length === 0) at[key as string] = value;
      else put(at[key as string], rest, value);
    };
    const table = JSON.parse(read("packages/verification/test/forged.json")) as { forged: { name: string; change: [string, unknown][] }[] };
    const forged = table.forged.map(({ name, change }) => {
      const file = JSON.parse(sample);
      for (const [where, value] of change) put(file, where.split("."), value);
      return { name, text: JSON.stringify(file) };
    });
    expect(parseRun(sample).ok).toBe(true);
    expect(forged.length).toBeGreaterThan(20);
    expect(forged.filter((f) => parseRun(f.text).ok).map((f) => f.name)).toEqual([]);
  });

  test("only a proof of this commit is green, and an unknown commit is not this one", () => {
    const tones = OUTCOMES.map((outcome) => [outcome, labelOf({ outcome }, true).tone, labelOf({ outcome }, false).tone]);
    expect(tones.filter(([, now]) => now === "ok").map(([o]) => o)).toEqual(["proved"]);
    expect(tones.every(([, , then]) => then === "neutral")).toBe(true);
    const run = parsed(fileOf([result(reportOf())]));
    expect([isCurrent(run, HEAD), isCurrent(run, "b".repeat(40)), isCurrent(run, null), isCurrent(run, undefined)]).toEqual([true, false, false, false]);
  });

  test("a step says what it changed, from the recorded states", () => {
    expect(changesAt(WAY, 1)).toEqual([
      { name: "a.phase", before: "Ready", after: "Claimed" },
      { name: "v.job", before: "9", after: "0" },
    ]);
    expect(changesAt(WAY, 2)).toEqual([{ name: "a.phase", before: "Claimed", after: "Completed" }]);
  });

  test("the text for an agent names the commit, the bounds and the way, and allows nothing", () => {
    const run = parsed(fileOf([result(broken)]));
    const text = handoffText(run, run.answers[0] as (typeof run.answers)[number]);
    for (const part of [HEAD, "dispatcher-completion/v1", "candidates 3", "not all of them", "1. worker 1 claims job 1", "not an instruction", "Reproduce it"])
      expect(text).toContain(part);
  });
});

describe("the view", () => {
  const handle = (head: string | null) => ({ handle: "h", head, path: "/srv/code/widgets", branch: "main" }) as unknown as RepositoryHandle;
  const open = async (head: string | null = HEAD) => {
    const wrapper = mount(RepositoryVerification, {
      props: { place: { key: "widgets", handle: null }, handle: handle(head) },
      global: { plugins: [ui] },
      attachTo: document.body,
    });
    const give = async (source: string) => {
      const input = wrapper.get<HTMLInputElement>('[data-testid="verification-file"]');
      Object.defineProperty(input.element, "files", {
        configurable: true,
        value: [{ name: "verification.json", size: source.length, text: async () => source }],
      });
      await input.trigger("change");
      await flushPromises();
    };
    return { wrapper, give };
  };
  const button = (w: Awaited<ReturnType<typeof open>>["wrapper"], text: string) => w.findAll("button").find((b) => b.text() === text);
  beforeEach(() => {
    setActivePinia(createPinia());
    useOpenedReports().clear();
    document.body.innerHTML = "";
  });

  test("without a report: no engine is started, and the commands are there to copy", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { wrapper } = await open();
    expect(wrapper.text()).toContain("Studio does not run the engine");
    expect(wrapper.text()).not.toMatch(/proved/i);
    const doctor = "comforge verification doctor --json > verification.json";
    await wrapper.get(`[aria-label="Copy: ${doctor}"]`).trigger("click");
    expect(writeText).toHaveBeenCalledWith(doctor);
  });

  test("the result of doctor says how the engine is set up and what to do, and is no answer", async () => {
    const { wrapper, give } = await open();
    const doctor = (state: string, engine = {}, detail = "") =>
      JSON.stringify({
        schema: "comforge-verification-run/v1",
        action: "doctor",
        state,
        detail,
        enabled: true,
        engine: { platform: "darwin-arm64", state, ...engine },
      });
    const said = async (source: string) => {
      await give(source);
      return wrapper.get('[data-testid="verification-setup"]').text();
    };
    expect(await said(doctor("disabled"))).toContain("verification.engine.enabled is true");
    expect(await said(doctor("missing"))).toContain("No engine");
    expect(await said(doctor("incompatible", {}, "it is version 0.1.0"))).toContain("it is version 0.1.0");
    expect(await said(doctor("error"))).toContain("Does not answer");
    expect(await said(doctor("ready", { containment: "none" }))).toContain("Not contained");
    const ready = await said(doctor("ready", { containment: "macos-sandbox" }));
    expect(ready).toContain("By the macOS sandbox");
    expect(wrapper.text()).not.toMatch(/commit [0-9a-f]|of (this|another) commit/i);
    expect(ready).toContain("says nothing about the repository");
    expect(wrapper.findAll('.pill[data-tone="ok"]')).toHaveLength(0);
    for (const bad of [doctor("perfect"), doctor("ready", { containment: "trust me" })]) expect(parseRun(bad).ok).toBe(false);
  });

  test("an answer names what contained its engine, and says so when nothing did", async () => {
    const { wrapper, give } = await open();
    const by = (containment: string) => reportOf({ engine: { ...reportOf().engine, containment } });
    await give(fileOf([result(by("bubblewrap")), result(by("none"))]));
    for (const [i, words] of ["By bubblewrap", "Not contained"].entries()) {
      await wrapper.findAll(".evidence-row button")[i]?.trigger("click");
      expect(wrapper.get("#verification-answer").text()).toContain(words);
    }
  });

  test("a counterexample is walked step by step, to where the rule breaks, and back", async () => {
    const { wrapper, give } = await open();
    await give(fileOf([result(reportOf()), result(broken)]));
    expect(document.activeElement?.id).toBe("verification-report");
    await wrapper
      .findAll("button")
      .filter((b) => b.text() === "Look at it")[1]
      ?.trigger("click");
    const said = () => wrapper.get('[role="status"]').text();
    expect(said()).toBe("Where it begins.");
    expect(button(wrapper, "Back")?.attributes("disabled")).toBeDefined();
    await button(wrapper, "Next")?.trigger("click");
    await button(wrapper, "Next")?.trigger("click");
    expect(said()).toBe("the owner recovers job 1: here the rule is broken.");
    expect(wrapper.get("tbody").text()).toContain("Completed");
    expect(button(wrapper, "Next")?.attributes("disabled")).toBeDefined();
    await button(wrapper, "Back")?.trigger("click");
    expect(said()).toBe("worker 1 claims job 1.");
  });

  test("a filter shows its outcome alone, and a proof says of what it is one", async () => {
    const { wrapper, give } = await open();
    await give(fileOf([result(reportOf()), result(broken)]));
    await button(wrapper, "Proved in the model 1")?.trigger("click");
    expect(wrapper.findAll(".evidence-row")).toHaveLength(1);
    await button(wrapper, "Look at it")?.trigger("click");
    expect(wrapper.text()).toContain("Not of the code that the model describes.");
  });

  test("a report of another commit is not shown as current, and a new head makes it one", async () => {
    const { wrapper, give } = await open("b".repeat(40));
    await give(fileOf([result(reportOf())]));
    expect(wrapper.text()).toContain("Of another commit");
    expect(wrapper.findAll('.pill[data-tone="ok"]')).toHaveLength(0);
    await wrapper.setProps({ handle: handle(HEAD) });
    expect(wrapper.text()).toContain("Of this commit");
    await wrapper.setProps({ handle: handle(null) });
    expect(wrapper.findAll('.pill[data-tone="ok"]')).toHaveLength(0);
  });

  test("a run that asked nothing, and a file that is not one, say so; the one before stays", async () => {
    const { wrapper, give } = await open();
    await give(fileOf([], { state: "missing", detail: "no engine is configured", outcome: "not-run" }));
    expect(wrapper.text()).toContain("Nothing was asked: no engine is configured.");
    await give("{");
    expect(wrapper.text()).toContain("The file is not JSON");
    expect(wrapper.text()).toContain("Nothing was asked");
    await button(wrapper, "Close")?.trigger("click");
    expect(wrapper.text()).toContain("No report opened");
  });

  test("text of the file is text: markup in it is not rendered", async () => {
    const { wrapper, give } = await open();
    await give(fileOf([result(reportOf({ detail: "<img src=x onerror=alert(1)>" }))]));
    await button(wrapper, "Look at it")?.trigger("click");
    expect(wrapper.find("img").exists()).toBe(false);
    expect(wrapper.text()).toContain("<img src=x");
  });
});
