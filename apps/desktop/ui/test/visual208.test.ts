/**
 * Issue #208 flows, mounted over the recording fake: the files of a job are listed only when the
 * Files tab opens; a file's bytes are asked for only when it is shown and only once; a withdrawn,
 * unsupported or too-large file is never fetched; corrupted or mistyped bytes are not drawn; a
 * transfer can be cancelled and nothing is kept; saving names a token, never a path. An answer's
 * draft survives leaving the job and coming back, and Cmd/Ctrl+Enter sends it once. An overview
 * count opens Executions narrowed to that repository and phase.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { artifactSet } from "./artifactFixtures.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
let mounted: { unmount(): void } | null = null;
afterEach(() => {
  mounted?.unmount();
  mounted = null;
});
beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  pinia = createPinia();
  setActivePinia(pinia);
});
async function open(bridge: Fake) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  mounted = wrapper;
  await flushPromises();
  return { wrapper, store: useDispatcher() };
}
const settle = async () => {
  for (let i = 0; i < 6; i += 1) await flushPromises();
};
const JOB = `job-${"4".repeat(32)}`;
const delivered = () =>
  fakeBridge({
    jobs: [
      job({
        jobId: JOB,
        issue: 42,
        state: "completed",
        reason: null,
        authorized: true,
        attempts: 1,
        agent: "claude-code",
        pullRequest: 57,
        cleanup: { state: "awaiting-merge" },
      }),
    ],
    artifacts: artifactSet(),
  });
const gets = (bridge: Fake) => bridge.calls.filter((c) => c.name === "artifactFetch");
const lists = (bridge: Fake) => bridge.calls.filter((c) => /repositoryRead:artifactsList/.test(c.name));
const openFile = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === `Open ${name}`);
  if (!b) throw new Error(`no file ${name}`);
  b.click();
  await settle();
  // The digest is computed off this thread: wait for its result, however long the machine takes.
  await vi.waitFor(() => expect(viewer().querySelector(".viewer-stage")?.getAttribute("aria-busy")).toBe("false"), { timeout: 10_000 });
  await settle();
};
const viewer = () => document.querySelector("dialog.artifact-viewer") as HTMLDialogElement;

describe("files of a job", () => {
  test("listed only when the Files tab opens, from the issue and the pull request", async () => {
    const bridge = delivered();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB });
    await settle();
    expect(lists(bridge)).toHaveLength(0);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    expect(
      lists(bridge)
        .map((c) => c.name)
        .sort(),
    ).toEqual(["repositoryRead:artifactsList", "repositoryRead:artifactsListPull"]);
    expect(document.querySelectorAll(".artifact-row")).toHaveLength(19);
    expect(gets(bridge)).toHaveLength(0);
  });

  const files = async (over: Partial<Fake["state"]> = {}) => {
    const bridge = delivered();
    Object.assign(bridge.state, over);
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    return bridge;
  };
  const press = async (name: string | RegExp) => {
    const b = [...viewer().querySelectorAll<HTMLButtonElement>("button")].find((x) => {
      const label = x.getAttribute("aria-label") ?? x.textContent?.trim() ?? "";
      return typeof name === "string" ? label === name : name.test(label);
    });
    if (!b) throw new Error(`no button ${name}`);
    b.click();
    await settle();
  };

  test("an image is fetched once when shown, checked, drawn; shown again from memory", async () => {
    const bridge = await files();
    await openFile("inbox-mockup.png");
    expect(gets(bridge)).toHaveLength(1);
    expect(viewer().open).toBe(true);
    expect(viewer().querySelector(".viewer-stage img")?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(viewer().querySelector(".viewer-bar .pill")?.textContent).toContain("Verified");
    viewer().close();
    await settle();
    await openFile("inbox-mockup.png");
    expect(gets(bridge)).toHaveLength(1);
  });

  test("the file is the surface: provenance is a drawer, closed until asked for", async () => {
    await files();
    await openFile("inbox-mockup.png");
    expect(viewer().querySelector(".viewer-facts")).toBeNull();
    expect(viewer().textContent).not.toMatch(/[0-9a-f]{64}/);
    await press("Details and provenance");
    const facts = viewer().querySelector(".viewer-facts")?.textContent ?? "";
    expect(facts).toMatch(/SHA-256[0-9a-f]{64}/);
    for (const kept of ["Attached to", "Issue #42", "Published", "Readable by", "Retention", "art_", "not that they are safe"]) expect(facts).toContain(kept);
    await press("Details and provenance");
    expect(viewer().querySelector(".viewer-facts")).toBeNull();
  });

  test("the list groups inputs and outputs, filters, and moves to a file without closing", async () => {
    await files();
    await openFile("inbox-mockup.png");
    const nav = () => viewer().querySelector(".viewer-files") as HTMLElement;
    expect([...nav().querySelectorAll("h3")].map((h) => h.textContent?.replace(/\s+/g, " ").trim())).toEqual(["Inputs 10", "Outputs 9"]);
    const field = nav().querySelector("input") as HTMLInputElement;
    field.value = "junit";
    field.dispatchEvent(new Event("input"));
    await settle();
    expect(nav().querySelectorAll(".viewer-file")).toHaveLength(1);
    (nav().querySelector(".viewer-file") as HTMLButtonElement).click();
    await vi.waitFor(() => expect(viewer().querySelector(".viewer-stage pre")?.textContent).toContain('"tests": 1180'));
    expect(viewer().open).toBe(true);
  });

  test("a withdrawn file never carries the badge of the one shown before it", async () => {
    await files();
    await openFile("inbox-mockup.png");
    expect(viewer().querySelector(".viewer-bar .pill")?.textContent).toContain("Verified");
    ([...viewer().querySelectorAll(".viewer-file")].find((b) => b.getAttribute("title") === "old-mockup.png") as HTMLButtonElement).click();
    await settle();
    expect([...viewer().querySelectorAll(".viewer-bar .pill")].map((p) => p.textContent?.trim())).toEqual(["Revoked"]);
  });

  test.each([
    ["old-mockup.png", /Revoked/],
    ["expired-trace.log", /retention ran out/],
    ["edited-review.md", /cannot be relied on \(edited\)/],
    ["whiteboard-photo.png", /No manifest/],
    ["raw-captures.zip", /No preview for this type/],
    ["full-trace.json", /too large to draw.*verified copy can be saved/],
  ])("%s is never fetched to be shown: %s", async (name, says) => {
    const bridge = await files();
    await openFile(name);
    expect(gets(bridge)).toHaveLength(0);
    expect(viewer().textContent).toMatch(says);
  });

  test("bytes the native side refuses, or whose type contradicts the manifest, are not drawn", async () => {
    await files();
    await openFile("corrupted-notes.md");
    expect(viewer().textContent).toMatch(/Not shown.*SHA-256/);
    viewer().close();
    await settle();
    await openFile("lane.jpg");
    expect(viewer().textContent).toMatch(/Not shown.*declared image\/jpeg, and its bytes read as image\/png/);
    expect(viewer().querySelector(".viewer-stage img")).toBeNull();
  });

  test("an HTML mockup is a picture, its outline or its source: nothing of it becomes an element", async () => {
    await files();
    await openFile("execution-focus-concept.html");
    const stage = viewer().querySelector(".viewer-stage") as HTMLElement;
    expect(stage.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    for (const [mode, says] of [
      ["Outline", "Execution focus (concept)"],
      ["Source", "<script>"],
    ] as const) {
      [...stage.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.trim() === mode)?.click();
      await settle();
      expect(stage.textContent).toContain(says);
      expect(stage.querySelector("script, iframe, link, style, form, a[href]")).toBeNull();
    }
  });

  test("a large recording is read in bounded parts and saved without another download", async () => {
    const bridge = await files();
    await openFile("full-walkthrough.webm");
    const parts = bridge.calls.filter((c) => c.name === "artifactRead");
    expect(parts.length).toBeGreaterThanOrEqual(9);
    expect(parts.map((c) => c.args[1]).slice(0, 3)).toEqual([0, 1048576, 2097152]);
    expect(viewer().querySelector("video")?.hasAttribute("controls")).toBe(true);
    await press("Save a copy");
    const saves = bridge.calls.filter((c) => c.name === "artifactSave");
    expect(saves.map((c) => c.args)).toEqual([[expect.stringMatching(/^token-art_/), "full-walkthrough.webm"]]);
    expect(gets(bridge)).toHaveLength(1);
    viewer().close();
    await settle();
    expect(bridge.calls.filter((c) => c.name === "artifactRelease")).toHaveLength(1);
  });

  test("a transfer is cancelled by name; moving to another file cancels the one before it", async () => {
    const bridge = await files({ transferMs: 60_000 });
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "Open inbox-mockup.png")?.click();
    await settle();
    expect(viewer().textContent).toContain("Downloading and checking");
    await press("Cancel");
    expect(viewer().textContent).toContain("nothing was kept");
    const request = gets(bridge)[0]?.args[4];
    expect(bridge.calls.filter((c) => c.name === "artifactCancel").map((c) => c.args[0])).toEqual([request]);
    await press("Read it");
    await press("Next file");
    expect(bridge.calls.filter((c) => c.name === "artifactCancel").map((c) => c.args[0])).toContain(gets(bridge)[1]?.args[4]);
    bridge.state.transferMs = 0;
    viewer().close();
  });

  test("a file the native side let go of is fetched again once, then saved", async () => {
    const bridge = await files();
    await openFile("release-notes.pdf");
    await bridge.artifactRelease(`token-${gets(bridge)[0]?.args[3]}`);
    await press("Save a copy");
    expect(gets(bridge)).toHaveLength(2);
    expect(bridge.calls.filter((c) => c.name === "artifactSave")).toHaveLength(2);
    expect(document.body.textContent).toContain("Saved release-notes.pdf");
  });
});

describe("the agent's question", () => {
  const asking = () =>
    fakeBridge({
      jobs: [
        job({
          jobId: JOB,
          issue: 18,
          state: "running",
          reason: "awaiting-answer",
          authorized: true,
          attempts: 1,
          intervention: {
            requestId: `req-${"5".repeat(32)}`,
            kind: "question",
            state: "pending",
            text: "Which API version?",
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        }),
      ],
    });
  test("the draft is kept when the person leaves the job and comes back; Cmd+Enter sends it once", async () => {
    const bridge = asking();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB });
    await settle();
    const area = () => document.querySelector("#answer") as HTMLTextAreaElement;
    area().value = "Version 2";
    area().dispatchEvent(new Event("input"));
    await settle();
    store.go({ name: "inbox" });
    await settle();
    store.go({ name: "job", jobId: JOB });
    await settle();
    expect(area().value).toBe("Version 2");
    area().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
    area().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
    await settle();
    const sent = bridge.calls.filter((c) => c.name === "control:answer");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.args[0]).toMatchObject({ jobId: JOB, requestId: `req-${"5".repeat(32)}`, text: "Version 2" });
    expect(store.drafts[`${JOB}:req-${"5".repeat(32)}`]).toBeUndefined();
  });
});

describe("an answer whose fate is not known", () => {
  test("is not offered as unsent; sending again is the person's own choice, with the draft kept", async () => {
    const bridge = fakeBridge({
      jobs: [
        job({
          jobId: JOB,
          issue: 18,
          state: "running",
          reason: "awaiting-answer",
          authorized: true,
          attempts: 1,
          intervention: {
            requestId: `req-${"5".repeat(32)}`,
            kind: "question",
            state: "pending",
            text: "Which?",
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          },
        }),
      ],
    });
    bridge.state.fail["control:answer"] = { code: "engine-timeout", message: "no answer", detail: {} };
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB });
    await settle();
    const area = document.querySelector("#answer") as HTMLTextAreaElement;
    area.value = "Version 2";
    area.dispatchEvent(new Event("input"));
    await settle();
    const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>(".question button")].find((b) => b.textContent?.includes(text));
    button("Send answer")?.click();
    await settle();
    expect(document.querySelector(".question")?.textContent).toContain("Whether your answer arrived is not known");
    expect(document.querySelector("#answer")).toBeNull();
    expect(bridge.calls.filter((c) => c.name === "control:answer")).toHaveLength(1);
    button("Edit and send again")?.click();
    await settle();
    expect((document.querySelector("#answer") as HTMLTextAreaElement).value).toBe("Version 2");
  });
});

describe("the overview", () => {
  test("a repository's count opens Executions narrowed to it, and the narrowing can be removed", async () => {
    const bridge = fakeBridge({
      jobs: [
        job({ jobId: `job-${"1".repeat(32)}`, state: "running", authorized: true, reason: null, agent: "codex", attempts: 1 }),
        job({ jobId: `job-${"2".repeat(32)}`, state: "awaiting_authorization" }),
      ],
    });
    const { store, wrapper } = await open(bridge);
    await settle();
    expect(wrapper.text()).toContain("Codex working");
    const working = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) =>
      /1 working in example\/widgets/.test(b.getAttribute("aria-label") ?? ""),
    );
    working?.click();
    await settle();
    expect(store.route.name).toBe("jobs");
    expect(document.querySelectorAll(".job-row")).toHaveLength(1);
    [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => /Stop showing only/.test(b.getAttribute("aria-label") ?? ""))?.click();
    await settle();
    expect(document.querySelectorAll(".job-row")).toHaveLength(2);
  });
});
