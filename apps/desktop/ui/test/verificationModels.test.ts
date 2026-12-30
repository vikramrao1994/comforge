/**
 * Issue #236: reports about models that a repository brings itself. Studio knows none of these models, so it
 * shows their own words, and refuses a file that contradicts itself.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
import type { RepositoryHandle } from "../types.ts";
import ui from "../ui.ts";
import { handoffText, labelOf, parseRun, useOpenedReports } from "../verification.ts";
import RepositoryVerification from "../views/repository/RepositoryVerification.vue";

/** What the real engine said of examples/verification-consumer. */
const SAMPLE = Object.values(
  import.meta.glob("../../../../packages/verification/test/sample-model-report.json", { query: "?raw", import: "default", eager: true }) as Record<
    string,
    string
  >,
)[0] as string;
// biome-ignore lint/suspicious/noExplicitAny: a test spoils any part of it
type Any = any;
const changed = (change: (file: Any, first: Any) => void): string => {
  const file = JSON.parse(SAMPLE);
  change(file, file.results[0]);
  return JSON.stringify(file);
};
/** A guard whose loss nobody noticed, as the CLI tells it. */
const missed = changed((f, r) => {
  const g = r.guards.find((x: Any) => x.name === "taken-once");
  Object.assign(g, { outcome: "proved", property: null, steps: 0, ok: false });
  Object.assign(r, {
    outcome: "inconclusive",
    reason: "guard-not-noticed",
    detail: "the loss of these guards does not have the effect that is declared: taken-once",
  });
  f.outcome = "disagreement";
});
const broken = changed((f, r) => {
  Object.assign(r, {
    outcome: "counterexample",
    complete: false,
    detail: "",
    guards: [],
    property: "sent-twice",
    witness: [
      { action: "", state: { sent: 0 } },
      { action: "request 1 sends the document", state: { sent: 1 } },
      { action: "request 2 sends the document", state: { sent: 2 } },
    ],
  });
  f.outcome = "counterexample";
});
const none = (state: string) => changed((f) => Object.assign(f, { state, outcome: "not-run", detail: "why", results: [], notAsked: undefined }));

describe("reading a run over a repository's own models", () => {
  test("its names, bounds, engine and guards are the repository's own", () => {
    const r = parseRun(SAMPLE);
    if (!r.ok) throw new Error(r.problem);
    expect(r.run.answers.map((a) => [a.model, a.outcome, a.states])).toEqual([
      ["acme-download/v1", "proved", 51],
      ["acme-quota/v1", "proved", 23],
    ]);
    expect(r.run.answers[0]).toMatchObject({ bounds: { links: 1, requests: 2 }, own: { namespace: "acme" } });
    expect(r.run.answers[0]?.engine).toContain("acme-models 1.0.0");
  });

  test("a disagreement about a guard is not green, a run that did not happen has no answers", () => {
    const r = parseRun(missed);
    if (!r.ok) throw new Error(r.problem);
    expect(r.run.outcome).toBe("disagreement");
    expect(labelOf(r.run.answers[0] as Any, true).tone).toBe("warn");
    expect(handoffText(r.run, r.run.answers[0] as Any)).toContain("Without the guard taken-once: proved; declared: sent-twice");
    for (const state of ["disabled", "no-models", "refused", "unknown-model", "not-this-commit"])
      expect(parseRun(none(state))).toMatchObject({ ok: true, run: { state, answers: [] } });
  });

  test("a file that contradicts itself is refused whole", () => {
    const forged: [string, string][] = [
      ["a limit called a proof", changed((_, r) => Object.assign(r, { complete: false, guards: [] }))],
      ["a guard left out", changed((_, r) => r.guards.pop())],
      ["a guard judged wrongly", changed((_, r) => Object.assign(r.guards[0], { outcome: "proved", property: null }))],
      ["a missed guard called a proof", changed((_, r) => Object.assign(r.guards[0], { outcome: "proved", property: null, ok: false }))],
      ["nothing refused", changed((_, r) => Object.assign(r, { refused: 0 }))],
      ["more states than allowed", changed((_, r) => Object.assign(r.limits, { maxStates: 5 }))],
      ["no engine", changed((_, r) => Object.assign(r.engine, { sha256: null }))],
      ["not contained by anything known", changed((_, r) => Object.assign(r.engine, { containment: "trust me" }))],
      ["another namespace", changed((_, r) => Object.assign(r, { namespace: "beta" }))],
      ["a built-in model", changed((_, r) => Object.assign(r.model, { id: "policy-relaxation/v1" }))],
      ["other words", changed((_, r) => Object.assign(r, { detail: "the code is safe" }))],
      ["another commit", changed((_, r) => Object.assign(r, { head: "b".repeat(40) }))],
      ["another outcome", changed((f) => Object.assign(f, { outcome: "incomplete" }))],
      ["one model twice", changed((f) => f.results.push(f.results[0]))],
      ["something more", changed((_, r) => Object.assign(r, { approved: true }))],
      ["a way through beside a proof", changed((_, r) => r.witness.push({ action: "", state: {} }))],
      ["an escape", changed((_, r) => Object.assign(r.model, { says: "\u001b[2J" }))],
      // What a review of the first version found to be accepted.
      [
        "a redundant guard proved without a state",
        changed((_, r) =>
          Object.assign(
            r.guards.find((g: Any) => g.expected === "redundant"),
            { states: 0 },
          ),
        ),
      ],
      [
        "a guard proved at a limit",
        changed((_, r) =>
          Object.assign(
            r.guards.find((g: Any) => g.expected === "redundant"),
            { reason: "timeout" },
          ),
        ),
      ],
      ["a guard found by a crash", changed((_, r) => Object.assign(r.guards[0], { reason: "engine-crashed", states: 0, steps: 0 }))],
      ["a guard with more states than allowed", changed((_, r) => Object.assign(r.guards[0], { states: 9e9 }))],
      ["deeper than its states", changed((_, r) => Object.assign(r, { depth: 1e9 }))],
      [
        "only redundant guards",
        changed((_, r) => {
          r.model.guards = { "expiry-at-look": "redundant" };
          r.guards = r.guards.filter((g: Any) => g.expected === "redundant");
        }),
      ],
      [
        "the name of one of Comforge's",
        changed((_, r) => {
          r.namespace = "dispatcher";
          r.model.id = "dispatcher-lifecycle/v1";
        }),
      ],
      ["an invariant twice", changed((_, r) => r.model.invariants.push("sent-twice"))],
      ["a counterexample without an engine", broken.replace('"reason":null', '"reason":"engine-missing"')],
      ["completed without answers", changed((f) => Object.assign(f, { results: [], outcome: "not-run" }))],
    ];
    for (const [what, source] of forged) expect([what, parseRun(source).ok]).toEqual([what, false]);
  });
});

describe("the view", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useOpenedReports().clear();
    document.body.innerHTML = "";
  });
  const shown = async (source: string) => {
    const handle = { handle: "h", head: JSON.parse(SAMPLE).head, path: "/srv/code/widgets", branch: "main" } as unknown as RepositoryHandle;
    const wrapper = mount(RepositoryVerification, {
      props: { place: { key: "widgets", handle: null }, handle },
      global: { plugins: [ui] },
      attachTo: document.body,
    });
    const input = wrapper.get<HTMLInputElement>('[data-testid="verification-file"]');
    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [{ name: "verification.json", size: source.length, text: async () => source }],
    });
    await input.trigger("change");
    await flushPromises();
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "Look at it")
      ?.trigger("click");
    return wrapper;
  };
  test("a proof says what it takes for granted, how its guards did, and that it is not about the code", async () => {
    const text = (await shown(SAMPLE)).get("#verification-answer").text();
    for (const part of ["links 1", "one write in the database", "3 needed, 1 redundant, 0 not as declared", "acme-models 1.0.0", "Not of the code"])
      expect(text).toContain(part);
  });
  test("a model that was not asked about is named, and so is what Studio does not check", async () => {
    const text = (
      await shown(
        changed((f) => {
          f.results.pop();
          f.notAsked = ["acme-quota/v1"];
        }),
      )
    ).text();
    expect(text).toContain("Not asked in this run: acme-quota/v1");
    expect(text).toContain("does not check its digests");
  });
  test("a guard that is not as declared is named, and a counterexample is walked like any other", async () => {
    expect((await shown(missed)).get('[aria-label="Guards that are not as declared"]').text()).toContain("taken-once");
    document.body.innerHTML = "";
    useOpenedReports().clear();
    const wrapper = await shown(broken);
    const next = () => wrapper.findAll("button").find((b) => b.text() === "Next");
    await next()?.trigger("click");
    await next()?.trigger("click");
    expect(wrapper.get('[role="status"]').text()).toBe("request 2 sends the document: here the rule is broken.");
  });
});
