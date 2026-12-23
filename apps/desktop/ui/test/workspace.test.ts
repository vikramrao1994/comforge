/**
 * The workspace of issue #196: the feedback service (toasts and activity), the activity
 * projection from the journal, the safe Markdown preview, the specification draft and its
 * checks, the command palette's items, and the publication flow in the mounted window over the
 * recording fake (review before publish, one publication, an unknown outcome never resent).
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { activityOf, filterActivity, mergeActivity, newActivity, toastsFor } from "../activity.ts";
import { commands, matches } from "../commands.ts";
import MarkdownView from "../components/MarkdownView.vue";
import { DURATION, MAX_TOASTS, useFeedback } from "../feedback.ts";
import { parseInline, parseMarkdown } from "../markdown.ts";
import { citation, emptyDraft, isDirty, loadDraft, publishedWords, refusalWords, TEMPLATES, validateDraft } from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { event, type Fake, fakeBridge, job } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => {
  vi.useRealTimers();
});

const J = `job-${"1".repeat(32)}`;

describe("activity: a projection of the journal, never a second ledger", () => {
  test("only transitions a person needs to hear about become history, in words that claim the record only", () => {
    expect(activityOf(event(J, 1, { to: "awaiting_authorization" }))).toMatchObject({
      kind: "action",
      tone: "warn",
      title: "Approval required",
      target: { name: "job", jobId: J },
    });
    expect(activityOf(event(J, 2, { to: "blocked" }))?.kind).toBe("action");
    expect(activityOf(event(J, 3, { to: "completed" }))).toMatchObject({ kind: "info", tone: "ok", title: "Completed" });
    expect(activityOf(event(J, 4, { to: "running" }))).toBeNull();
    expect(activityOf(event(J, 5, { type: "attempt" }))).toBeNull();
    expect(activityOf(event(J, 6, { type: "authorized" }))?.title).toBe("Authorization applied");
    // Nothing says merged, published or verified: the journal does not record those here.
    for (const to of ["awaiting_authorization", "blocked", "failed", "uncertain", "completed", "cancelled"])
      expect(activityOf(event(J, 7, { to }))?.title).not.toMatch(/merged|verified|published/i);
  });

  test("an event already seen, replayed or out of order, never repeats; history is bounded and newest first", () => {
    const a = event(J, 1, { to: "blocked" });
    const b = event(J, 2, { to: "completed" });
    expect(newActivity(new Set([a.eventId]), [a, b]).map((x) => x.id)).toEqual([b.eventId]);
    const fresh = newActivity(new Set(), [b, a]);
    expect(fresh.map((x) => x.id)).toEqual([b.eventId, a.eventId]);
    const merged = mergeActivity(fresh, fresh);
    expect(merged).toHaveLength(2);
    const many = Array.from({ length: 150 }, (_, i) =>
      activityOf(event(J, i + 1, { to: "blocked", at: `2026-12-18T10:${String(i % 60).padStart(2, "0")}:00.000Z` })),
    );
    expect(
      mergeActivity(
        [],
        many.filter((x) => x !== null),
      ),
    ).toHaveLength(100);
  });

  test("several jobs needing approval in one refresh are one toast; completions are history only", () => {
    const fresh = newActivity(new Set(), [
      event(J, 1, { to: "awaiting_authorization" }),
      event(`job-${"2".repeat(32)}`, 1, { to: "awaiting_authorization" }),
      event(J, 3, { to: "completed" }),
    ]);
    const toasts = toastsFor(fresh);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ title: "Approval required · 2 jobs", target: { name: "inbox" } });
    expect(filterActivity(fresh, "action", new Set())).toHaveLength(2);
    expect(filterActivity(fresh, "unread", new Set(fresh.map((f) => f.id)))).toHaveLength(0);
  });
});

describe("feedback: one service for toasts", () => {
  test("a repeat updates the same toast and counts; an operation's outcome replaces its pending toast", () => {
    const f = useFeedback();
    f.notify({ key: "k", tone: "warn", title: "Approval required" });
    f.notify({ key: "k", tone: "warn", title: "Approval required" });
    expect(f.toasts).toHaveLength(1);
    expect(f.toasts[0]?.count).toBe(2);
    f.notify({ op: "spec:1", tone: "info", pending: true, title: "Publishing…" });
    f.notify({ op: "spec:1", tone: "ok", title: "Published as #57" });
    const op = f.toasts.find((t) => t.op === "spec:1");
    expect(op).toMatchObject({ title: "Published as #57", pending: false, count: 1 });
    expect(f.toasts).toHaveLength(2);
  });

  test("transient notices time out, errors and pending work never do, and hovering holds a toast", async () => {
    const f = useFeedback();
    f.notify({ tone: "ok", title: "Saved" });
    f.notify({ tone: "error", title: "Refused" });
    f.notify({ op: "x", tone: "info", pending: true, title: "Working…" });
    const saved = f.toasts.find((t) => t.title === "Saved");
    f.hold(saved?.id ?? "");
    await vi.advanceTimersByTimeAsync((DURATION.ok ?? 0) + 100);
    expect(f.toasts.map((t) => t.title)).toEqual(["Saved", "Refused", "Working…"]);
    f.release(saved?.id ?? "");
    await vi.advanceTimersByTimeAsync((DURATION.ok ?? 0) + 100);
    expect(f.toasts.map((t) => t.title)).toEqual(["Refused", "Working…"]);
  });

  test("at most three at once: the oldest transient one gives way, an error stays", () => {
    const f = useFeedback();
    f.notify({ tone: "error", title: "E" });
    for (const n of [1, 2, 3, 4]) f.notify({ tone: "info", title: `I${n}` });
    expect(f.toasts).toHaveLength(MAX_TOASTS);
    expect(f.toasts.map((t) => t.title)).toEqual(["E", "I3", "I4"]);
  });

  test("read state is ids only, kept locally, bounded; a backfill is recorded as read", () => {
    const f = useFeedback();
    const a = activityOf(event(J, 1, { to: "blocked" }));
    if (!a) throw new Error("no activity");
    f.record([a], { backfill: true });
    expect(f.unread).toBe(0);
    const b = activityOf(event(J, 2, { to: "failed" }));
    if (!b) throw new Error("no activity");
    f.record([b]);
    expect(f.unread).toBe(1);
    f.markAllRead();
    expect(JSON.parse(localStorage.getItem("comforge.desktop.activity-read.v1") ?? "[]")).toEqual([a.id, b.id]);
  });
});

describe("the journal in the mounted window", () => {
  test("what the window finds when it opens is history, not a burst of toasts; news after that is a toast", async () => {
    const bridge = fakeBridge({ events: [event(J, 1, { to: "awaiting_authorization" })] });
    useBridge(bridge);
    const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
    await flushPromises();
    const f = useFeedback();
    expect(f.activity).toHaveLength(1);
    expect(f.unread).toBe(0);
    expect(f.toasts).toHaveLength(0);
    bridge.state.events.push(event(J, 2, { to: "blocked", at: "2026-12-18T10:01:00.000Z" }));
    await useDispatcher().refresh();
    expect(f.toasts.map((t) => t.title)).toEqual(["Blocked"]);
    expect(f.unread).toBe(1);
    // The same journal read again changes nothing.
    await useDispatcher().replayEvents();
    expect(f.toasts).toHaveLength(1);
    wrapper.unmount();
  });
});

describe("markdown: text, never markup", () => {
  test("HTML stays text and a link is words and an address", () => {
    const blocks = parseMarkdown(
      "# T\n\n<script>alert(1)</script> and <img src=x onerror=alert(1)>\n\n[click](javascript:alert(1)) ![i](https://evil.example/x.png)",
    );
    expect(blocks[0]).toMatchObject({ t: "heading", level: 1 });
    expect(JSON.stringify(blocks[1])).toContain("<script>alert(1)</script>");
    const links = (blocks[2] as { inline: { t: string; href?: string }[] }).inline.filter((r) => r.t === "link");
    expect(links.map((l) => l.href)).toEqual(["javascript:alert(1)", "https://evil.example/x.png"]);
    expect(parseInline("**b** *e* `c`").map((r) => r.t)).toEqual(["strong", "text", "em", "text", "code"]);
  });

  test("the rendered preview has no script, image, link or event handler, whatever the text", () => {
    const w = mount(MarkdownView, {
      props: { source: "<script>x</script>\n\n<img src=x onerror=y>\n\n[a](https://e.example) ![b](https://e.example/i.png)\n\n```\n<b>code</b>\n```" },
    });
    expect(w.findAll("script, img, a, iframe, b")).toHaveLength(0);
    // The words "onerror=" appear as escaped text; no element carries a handler, an address or a source.
    for (const el of w.findAll("*")) for (const name of el.element.getAttributeNames()) expect(name).not.toMatch(/^on|^href$|^src$/);
    expect(w.text()).toContain("<script>x</script>");
  });

  test("a huge body is bounded", () => {
    expect(parseMarkdown("p\n\n".repeat(5000)).length).toBeLessThanOrEqual(600);
  });
});

describe("the specification draft", () => {
  test("the engine's checks are said at the field before anything is sent", () => {
    const ok = { ...emptyDraft(), repositoryKey: "widgets", ticket: "WIDGET-42", title: "Retry once", body: "## Goal\n\nRetry once." };
    expect(validateDraft(ok)).toEqual({});
    expect(Object.keys(validateDraft(emptyDraft()))).toEqual(["repository", "ticket", "title", "body"]);
    for (const ticket of ["widget", "42", "WIDGET-", "--issue", "W-1 --execute"]) expect(validateDraft({ ...ok, ticket }).ticket).toBeDefined();
    expect(validateDraft({ ...ok, title: "--execute" }).title).toBeDefined();
    expect(validateDraft({ ...ok, title: "two\nlines" }).title).toBeDefined();
    expect(validateDraft({ ...ok, body: "x".repeat(60_001) }).body).toMatch(/60 000/);
    expect(validateDraft({ ...ok, body: TEMPLATES.feature.body }).body).toMatch(/template/);
    expect(validateDraft({ ...ok, note: "-x" }).note).toBeDefined();
  });

  test("a stored draft is read defensively: unknown fields, oversize text and junk are dropped", () => {
    const store = (v: string) => ({ getItem: () => v });
    expect(loadDraft(store("not json"))).toBeNull();
    const d = loadDraft(
      store(JSON.stringify({ template: "evil", ticket: "X-1", title: "t".repeat(999), body: 3, replaceIssue: -4, purpose: "exec", extra: true })),
    );
    expect(d).toMatchObject({ template: "feature", ticket: "X-1", replaceIssue: null, purpose: "input" });
    expect(d?.title.length).toBe(256);
    expect(d && "extra" in d).toBe(false);
    expect(isDirty(emptyDraft())).toBe(false);
  });

  test("words never claim more than the engine answered", () => {
    expect(publishedWords("replayed", 57).detail).toMatch(/nothing was sent again/);
    expect(publishedWords("create", 57).detail).toMatch(/not authorized/);
    expect(refusalWords("engine-timeout")).toMatch(/unknown/);
    expect(refusalWords("policy-denied")).toMatch(/issues:create/);
    expect(refusalWords("something-else")).toBeNull();
    const c = citation({
      path: "docs/a.md",
      title: "A",
      lines: { start: 3, end: 9 },
      commit: "e5b099825e1322f7",
      contentOid: "4b825dc642cb6eb9",
      snippet: "Use `rm -rf` here\nnow",
    });
    expect(c).toContain("docs/a.md:3-9");
    expect(c).toContain("at e5b099825e13");
    expect(c).not.toContain("`rm");
  });
});

describe("the command palette", () => {
  const context = { repositories: [{ key: "widgets", repository: "example/widgets" }], jobs: [job({ jobId: J, ticket: "WIDGET-42" })] };
  test("every item is a place to go; nothing approves, publishes or writes", () => {
    const all = [...commands("", context), ...commands("widget", context), ...commands("approve", context)];
    const routes = ["inbox", "workflows", "jobs", "knowledge", "health", "repositories", "settings", "new", "repository", "job"];
    for (const c of all) expect(routes).toContain(c.target.name);
    expect(all.some((c) => /approve|publish|authorize|merge/i.test(c.label) && c.group !== "Knowledge")).toBe(false);
  });

  test("words match in any order; a query can become a knowledge search, an option-like one cannot", () => {
    expect(matches("widgets 42", "WIDGET-42 · example/widgets")).toBe(true);
    expect(commands("42 widget", context).some((c) => c.id === `job:${J}`)).toBe(true);
    expect(commands("owner grants", context).at(-1)?.target).toEqual({ name: "knowledge", query: "owner grants" });
    expect(commands("--rebuild", context).some((c) => c.group === "Knowledge")).toBe(false);
  });
});

describe("publishing a specification in the window", () => {
  async function openSpec(bridge: Fake) {
    useBridge(bridge);
    const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
    await flushPromises();
    useDispatcher().go({ name: "new" });
    await flushPromises();
    await wrapper.find("#spec-ticket").setValue("WIDGET-57");
    await wrapper.find("#spec-title").setValue("Retry once");
    await wrapper.find("#spec-body").setValue("## Goal\n\nRetry once.");
    return wrapper;
  }
  const click = async (w: ReturnType<typeof mount>, text: string) => {
    const b = w.findAll("button").find((x) => x.text().includes(text));
    if (!b)
      throw new Error(
        `no button ${text}: ${w
          .findAll("button")
          .map((x) => x.text())
          .join(" | ")}`,
      );
    await b.trigger("click");
    await flushPromises();
  };

  test("review first, then one publication; it says it authorized nothing", async () => {
    const bridge = fakeBridge();
    const w = await openSpec(bridge);
    expect(bridge.count("repositoryApply")).toBe(0);
    await click(w, "Review publication");
    expect(bridge.calls.find((c) => c.name === "repositoryPreview")?.args.slice(1)).toEqual([
      "spec",
      { ticket: "WIDGET-57", title: "Retry once", body: "## Goal\n\nRetry once." },
    ]);
    expect(w.text()).toContain("Review what GitHub will receive");
    await click(w, "Publish");
    expect(bridge.count("repositoryApply")).toBe(1);
    expect(w.text()).toContain("Published as #57");
    expect(w.text()).toMatch(/Nothing was approved by publishing/);
    expect(localStorage.getItem("comforge.desktop.spec-draft.v1")).toBeNull();
    w.unmount();
  });

  test("a lost answer is unknown and is never resent: checking asks GitHub with a fresh dry run", async () => {
    const bridge = fakeBridge();
    bridge.state.fail.repositoryApply = { code: "engine-timeout", message: "no answer", detail: {} };
    const w = await openSpec(bridge);
    await click(w, "Review publication");
    await click(w, "Publish");
    expect(w.text()).toContain("Whether it was published is unknown");
    expect(bridge.count("repositoryApply")).toBe(1);
    // GitHub has it after all: the dry run replays it, and nothing is written again.
    bridge.state.fail.repositoryApply = undefined;
    bridge.state.published = 57;
    await click(w, "Check GitHub");
    expect(bridge.count("repositoryApply")).toBe(1);
    expect(w.text()).toContain("Already published as #57");
    w.unmount();
  });

  test("a refusal keeps the draft and says why; a declined dialog is not an error", async () => {
    const bridge = fakeBridge();
    bridge.state.fail.repositoryPreview = { code: "policy-denied", message: "needs issues:create", detail: {} };
    const w = await openSpec(bridge);
    await click(w, "Review publication");
    expect(w.text()).toMatch(/issues:create/);
    expect((w.find("#spec-title").element as HTMLInputElement).value).toBe("Retry once");
    expect(JSON.parse(localStorage.getItem("comforge.desktop.spec-draft.v1") ?? "{}").title).toBe("Retry once");
    bridge.state.fail.repositoryPreview = undefined;
    bridge.state.fail.repositoryApply = { code: "cancelled", message: "nothing was published", detail: {} };
    await click(w, "Review publication");
    await click(w, "Publish");
    expect(w.find("[role=alert]").exists()).toBe(false);
    expect(w.text()).not.toContain("Nothing was published as it is");
    w.unmount();
  });

  test("in owner-grants mode the publish waits for the owner's signed grant, which goes only with the publication", async () => {
    const bridge = fakeBridge({ ownerGrants: true });
    const w = await openSpec(bridge);
    await click(w, "Review publication");
    const publish = w.findAll("button").find((b) => b.text().includes("Publish"));
    expect(publish?.attributes("disabled")).toBeDefined();
    await w.find("#spec-envelope").setValue('{"payload":"signed"}');
    await click(w, "Publish");
    expect(bridge.calls.find((c) => c.name === "repositoryApply")?.args).toEqual(["plan-spec", "ps1", { payload: "signed" }]);
    w.unmount();
  });

  test("an owner-grant attachment shows its exact grant template and waits for the signed grant, which goes only with it", async () => {
    const bridge = fakeBridge({ ownerGrants: true, engine: { dispatch: "0.7.0", cli: "0.27.0" } });
    const w = await openSpec(bridge);
    await click(w, "Review publication");
    await w.find("#spec-envelope").setValue('{"payload":"signed"}');
    await click(w, "Publish");
    await click(w, "Add files");
    await click(w, "Review attachments");
    expect(w.text()).toContain("Your signed grant for these files");
    expect(w.text()).toContain("publish-artifacts");
    const attach = () => w.findAll("button").find((b) => b.text().trim() === "Attach");
    expect(attach()?.attributes("disabled")).toBeDefined();
    await w.find("#attach-envelope").setValue('{"payload":"batch"}');
    await w
      .findAll("button")
      .find((b) => b.text().trim() === "Attach")
      ?.trigger("click");
    await flushPromises();
    const applied = bridge.calls.filter((c) => c.name === "repositoryApply");
    expect(applied.at(-1)?.args).toEqual(["plan-art", "pa1", { payload: "batch" }]);
    w.unmount();
  });

  test("with an engine that has no attachment grants, nothing asks for one", async () => {
    const bridge = fakeBridge({ ownerGrants: true });
    const w = await openSpec(bridge);
    await click(w, "Review publication");
    await w.find("#spec-envelope").setValue('{"payload":"signed"}');
    await click(w, "Publish");
    await click(w, "Add files");
    await click(w, "Review attachments");
    expect(w.find("#attach-envelope").exists()).toBe(false);
    w.unmount();
  });
});
