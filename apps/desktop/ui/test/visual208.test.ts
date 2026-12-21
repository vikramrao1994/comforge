/**
 * Issue #208 flows, mounted over the recording fake: the files of a job are listed only when the
 * Files tab opens; a file's bytes are asked for only when it is shown and only once; a withdrawn,
 * unsupported or too-large file is never fetched; corrupted or mistyped bytes are not drawn; an
 * HTML mockup puts nothing active in the window; saving is one native call. An answer's draft
 * survives leaving the job and coming back, and Cmd/Ctrl+Enter sends it once. An overview count
 * opens Executions narrowed to that repository and phase.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { beforeEach, describe, expect, test } from "vitest";
import App from "../App.vue";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { artifactSet } from "./artifactFixtures.ts";
import { type Fake, fakeBridge, job } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  pinia = createPinia();
  setActivePinia(pinia);
});
async function open(bridge: Fake) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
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
const gets = (bridge: Fake) => bridge.calls.filter((c) => c.name === "repositoryRead:artifactsGet");
const lists = (bridge: Fake) => bridge.calls.filter((c) => /repositoryRead:artifactsList/.test(c.name));
const openFile = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.getAttribute("aria-label") === `Open ${name}`);
  if (!b) throw new Error(`no file ${name}`);
  b.click();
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
    expect(document.querySelectorAll(".artifact-row")).toHaveLength(17);
    expect(gets(bridge)).toHaveLength(0);
  });

  test("an image is fetched once when shown, checked, drawn; shown again from memory", async () => {
    const bridge = delivered();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    await openFile("inbox-mockup.png");
    expect(gets(bridge)).toHaveLength(1);
    expect(viewer().open).toBe(true);
    expect(viewer().querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(viewer().textContent).toContain("Bytes match the manifest");
    viewer().close();
    await settle();
    await openFile("inbox-mockup.png");
    expect(gets(bridge)).toHaveLength(1);
  });

  test.each([
    ["old-mockup.png", /Revoked/],
    ["expired-trace.log", /retention ran out/],
    ["edited-review.md", /not trusted/],
    ["whiteboard-photo.png", /no manifest/],
    ["tour.webm", /No preview for this type/],
    ["full-trace.json", /more than this window reads/],
  ])("%s is never fetched: %s", async (name, says) => {
    const bridge = delivered();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    await openFile(name);
    expect(gets(bridge)).toHaveLength(0);
    expect(viewer().textContent).toMatch(says);
  });

  test("bytes the engine refuses, or whose type contradicts the manifest, are not drawn", async () => {
    const bridge = delivered();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    await openFile("corrupted-notes.md");
    expect(viewer().textContent).toMatch(/Not shown: .*SHA-256/);
    viewer().close();
    await settle();
    await openFile("lane.jpg");
    expect(viewer().textContent).toMatch(/Not shown: declared image\/jpeg, the bytes read as image\/png/);
    expect(viewer().querySelector("img")).toBeNull();
  });

  test("an HTML mockup is an inert outline or its source: nothing of it becomes an element", async () => {
    const bridge = delivered();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    await openFile("execution-focus-concept.html");
    const stage = viewer().querySelector(".viewer-stage") as HTMLElement;
    expect(stage.textContent).toContain("Execution focus (concept)");
    expect(stage.querySelector("script, iframe, img, svg, link, style, form, a[href]")).toBeNull();
    expect(stage.textContent).not.toMatch(/example\.invalid|alert\(/);
    [...viewer().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.trim() === "Source")?.click();
    await settle();
    expect(stage.querySelector("pre")?.textContent).toContain("<script>");
    expect(stage.querySelector("script")).toBeNull();
  });

  test("saving is one native call naming the file, never a path", async () => {
    const bridge = delivered();
    const { store } = await open(bridge);
    store.go({ name: "job", jobId: JOB, query: "files" });
    await settle();
    await openFile("release-notes.pdf");
    [...viewer().querySelectorAll("button")].find((b) => b.textContent?.includes("Save a copy"))?.click();
    await settle();
    const saves = bridge.calls.filter((c) => c.name === "artifactSave");
    expect(saves).toHaveLength(1);
    expect(saves[0]?.args.slice(1)).toEqual(["pull", 57, expect.stringMatching(/^art_/), "release-notes.pdf"]);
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
