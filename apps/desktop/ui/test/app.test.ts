import { type DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import App from "../App.vue";
import { OVERLAP_MS, POLL_MS, useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { DIGEST, event, type Fake, fakeBridge, job, update } from "./fake.ts";

let pinia: ReturnType<typeof createPinia>;
beforeEach(() => {
  vi.useFakeTimers();
  pinia = createPinia();
  setActivePinia(pinia);
});
afterEach(() => vi.useRealTimers());

async function open(bridge: Fake) {
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  return { wrapper, store: useDispatcher() };
}
const tick = async () => {
  await vi.advanceTimersByTimeAsync(POLL_MS);
  await flushPromises();
};
const button = (wrapper: Awaited<ReturnType<typeof open>>["wrapper"] | Omit<DOMWrapper<Element>, "exists">, text: string) => {
  const found = wrapper.findAll("button").find((b) => b.text().includes(text));
  if (!found)
    throw new Error(
      `no button "${text}" in: ${wrapper
        .findAll("button")
        .map((b) => b.text())
        .join(" | ")}`,
    );
  return found;
};

/** The optional part of the way in: a disclosure, as a person opens it. */
async function openDispatcher(wrapper: VueWrapper) {
  const part = wrapper.get("details.setup-dispatcher");
  (part.element as HTMLDetailsElement).open = true;
  await part.trigger("toggle");
  await flushPromises();
}

describe("the shell", () => {
  test("opens on the inbox with what needs attention, and says the build is a preview that is not notarized", async () => {
    const { wrapper } = await open(fakeBridge());
    expect(wrapper.find("h1").text()).toBe("Overview");
    expect(wrapper.text()).toContain("Approval required");
    expect(wrapper.text()).toContain("#42 WIDGET-42");
    expect(wrapper.text()).toContain("Developer preview");
    expect(wrapper.text()).not.toContain("Unsigned preview");
    expect(wrapper.find('.topbar [title="Comforge Studio is a developer preview"]').exists()).toBe(false);
    expect(wrapper.find(".topbar .product").text()).toBe("Studio");
    expect(wrapper.text()).toContain("Listening · Attended");
    expect(wrapper.find('nav button[aria-current="page"]').text()).toContain("Overview");
    wrapper.unmount();
  });

  test("a notarized build carries no signing badge and is still labelled a preview (#201, R14)", async () => {
    const { wrapper } = await open(fakeBridge({ signing: "signed" }));
    expect(wrapper.text()).not.toContain("Developer preview");
    expect(wrapper.find('.topbar [title="Comforge Studio is a developer preview"]').text()).toBe("Preview");
    wrapper.unmount();
  });

  test("an unconfigured profile starts with a folder; GitHub is asked only once the dispatcher's part is opened, and start stays disabled", async () => {
    const bridge = fakeBridge({ configured: false, jobs: [] });
    const { wrapper } = await open(bridge);
    expect(wrapper.find("h1").text()).toBe("Open a repository");
    expect(bridge.count("githubIdentity") + bridge.count("read:doctor")).toBe(0);
    await openDispatcher(wrapper);
    expect(wrapper.text()).toContain("Signed in as octocat");
    expect(button(wrapper, "Start listening").attributes("disabled")).toBeDefined();
    expect(bridge.count("read:status")).toBe(0);
    wrapper.unmount();
  });

  test("each screen brings its own scroller, and a list comes back where it was left (#211)", async () => {
    const { wrapper } = await open(fakeBridge());
    const scroller = () => wrapper.find("main .content-scroll").element as HTMLElement;
    const go = async (name: string) => {
      await wrapper
        .findAll("nav button")
        .find((b) => b.text().startsWith(name))
        ?.trigger("click");
      await flushPromises();
    };
    await go("Executions");
    const list = scroller();
    list.scrollTop = 420;
    await go("Workflows");
    expect(list.isConnected).toBe(false);
    expect(wrapper.findAll("main .content-scroll")).toHaveLength(1);
    expect(scroller().scrollTop).toBe(0);
    await go("Executions");
    expect(scroller()).not.toBe(list);
    expect(scroller().scrollTop).toBe(420);
    wrapper.unmount();
  });

  test("every view is reachable by keyboard: real buttons, a skip link, focus on the new heading", async () => {
    const { wrapper } = await open(fakeBridge());
    expect(wrapper.find("a.skip").attributes("href")).toBe("#main");
    for (const name of ["Workflows", "Executions", "Repositories", "Settings", "Overview"]) {
      const item = wrapper.findAll("nav button").find((b) => b.text().startsWith(name));
      expect(item?.element.tagName).toBe("BUTTON");
      await item?.trigger("click");
      await flushPromises();
      expect(document.activeElement?.tagName).toBe("H1");
      expect(wrapper.find('nav button[aria-current="page"]').text()).toContain(name);
    }
    // No control is a clickable div, and every input has a label.
    expect(wrapper.findAll("[onclick], div[role=button]")).toHaveLength(0);
    await wrapper.findAll("nav button")[1]?.trigger("click");
    for (const input of wrapper.findAll("input, select, textarea")) {
      const id = input.attributes("id");
      expect(id && wrapper.find(`label[for="${id}"]`).exists()).toBe(true);
    }
    wrapper.unmount();
  });

  test("polling stops with the shell: no timer and no call after it is unmounted", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    await tick();
    const before = bridge.count("runtimeState");
    expect(before).toBeGreaterThan(1);
    wrapper.unmount();
    expect(store.timer).toBeNull();
    await tick();
    await tick();
    expect(bridge.count("runtimeState")).toBe(before);
  });
});

describe("live updates", () => {
  test("only events after the cursor are read, and a repeated event appears once", async () => {
    const id = `job-${"1".repeat(32)}`;
    const bridge = fakeBridge({ events: [event(id, 1), event(id, 2)] });
    const { wrapper, store } = await open(bridge);
    expect(store.events).toHaveLength(2);
    bridge.state.events.push(event(id, 3, { from: "awaiting_authorization", to: "ready" }));
    await tick();
    expect(store.events.map((e) => e.sequence)).toEqual([3, 2, 1]);
    const reads = bridge.calls.filter((c) => c.name === "read:events").map((c) => (c.args[0] as { since?: string }).since);
    expect(reads[0]).toBeUndefined();
    // From a moment before the cursor (issue #211): an event recorded late is read, and one read
    // before is not shown twice.
    const read = store.events[1]?.at ?? "";
    expect(reads.at(-1)).toBe(`${new Date(Date.parse(read) - OVERLAP_MS).toISOString()}|`);
    await tick();
    expect(store.events).toHaveLength(3);
    wrapper.unmount();
  });

  test("a job's change reaches the open view within one refresh", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: bridge.state.jobs[0]?.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("Approval required");
    bridge.state.jobs = [job({ state: "running", authorized: true, attempts: 1, updatedAt: "2026-12-18T10:05:00.000Z" })];
    await tick();
    expect(wrapper.text()).toContain("Running");
    expect(wrapper.text()).not.toContain("Approval required");
    wrapper.unmount();
  });

  test("the job view shows the issue's title from GitHub, marked untrusted, and a plain reason with its code under details", async () => {
    const bridge = fakeBridge({ jobs: [job({ state: "blocked", reason: "verify-unavailable", authorized: true })] });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: bridge.state.jobs[0]?.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("Add retries to the importer");
    expect(wrapper.text()).toContain("From GitHub · untrusted");
    expect(wrapper.text()).toContain("Validation could not run");
    expect(wrapper.text()).toContain("without a new launch");
    expect(wrapper.find("details code").text()).toBe("verify-unavailable");
    wrapper.unmount();
  });

  test("a failed refresh marks the view out of date and never shows it as stopped", async () => {
    const bridge = fakeBridge();
    const { wrapper } = await open(bridge);
    bridge.state.fail.runtimeState = { code: "engine-lost", message: "the engine stopped", detail: {} };
    await tick();
    expect(wrapper.text()).toContain("Out of date");
    expect(wrapper.text()).toContain("Listening");
    expect(wrapper.text()).not.toContain("Not listening");
    bridge.state.fail.runtimeState = undefined;
    await tick();
    expect(wrapper.text()).not.toContain("Out of date");
    wrapper.unmount();
  });
});

describe("controls", () => {
  test("an approval sends the exact revision that was shown, once", async () => {
    const bridge = fakeBridge();
    const { wrapper } = await open(bridge);
    await button(wrapper, "Review approval").trigger("click");
    await flushPromises();
    expect(wrapper.find("h1").text()).toBe("Review authorization");
    expect(wrapper.text()).toContain(DIGEST);
    expect(wrapper.text()).toContain("bun run test");
    await button(wrapper, "Approve 1 launch").trigger("click");
    await flushPromises();
    const sent = bridge.calls.filter((c) => c.name === "control:authorizeLocal");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.args[0]).toEqual({ jobId: `job-${"1".repeat(32)}`, expectDigest: DIGEST, launches: 1, hours: 1, delivery: "draft" });
    wrapper.unmount();
  });

  test("a lost answer is shown as unknown and the control is not sent again", async () => {
    const bridge = fakeBridge({ jobs: [job({ state: "running", authorized: true, attempts: 1 })] });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: bridge.state.jobs[0]?.jobId });
    await flushPromises();
    bridge.state.fail["control:cancel"] = { code: "engine-timeout", message: "the engine did not answer in time", detail: { uncertain: true } };
    await button(wrapper, "Cancel job").trigger("click");
    await flushPromises();
    expect(bridge.count("control:cancel")).toBe(1);
    expect(wrapper.text()).toContain("Whether it took effect is unknown");
    await tick();
    await tick();
    expect(bridge.count("control:cancel")).toBe(1);
    // The job's record changes: the unknown is settled by what the engine now reports.
    bridge.state.jobs = [job({ state: "cancelled", attempts: 1, updatedAt: new Date(Date.now() + 60_000).toISOString() })];
    await tick();
    expect(wrapper.text()).not.toContain("Whether it took effect is unknown");
    expect(wrapper.text()).toContain("Cancelled");
    wrapper.unmount();
  });

  test("declining the native confirmation is not shown as an error", async () => {
    const bridge = fakeBridge({ jobs: [job({ state: "blocked", reason: "preflight-failed" })] });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "job", jobId: bridge.state.jobs[0]?.jobId });
    await flushPromises();
    bridge.state.fail["control:retry"] = { code: "cancelled", message: "nothing was changed", detail: {} };
    await button(wrapper, "Retry").trigger("click");
    await flushPromises();
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  test("an agent's question is marked untrusted and answered against its own request", async () => {
    const requestId = `req-${"2".repeat(32)}`;
    const asking = job({
      state: "running",
      authorized: true,
      attempts: 1,
      intervention: { requestId, kind: "question", state: "pending", text: "<img src=x onerror=alert(1)> Which API version?" },
    });
    const bridge = fakeBridge({ jobs: [asking] });
    const { wrapper, store } = await open(bridge);
    expect(wrapper.text()).toContain("Question pending");
    store.go({ name: "job", jobId: asking.jobId });
    await flushPromises();
    expect(wrapper.text()).toContain("untrusted text");
    // Rendered as text: nothing an agent wrote becomes markup.
    expect(wrapper.find("img").exists()).toBe(false);
    expect(wrapper.text()).toContain("<img src=x onerror=alert(1)>");
    expect(button(wrapper, "Send answer").attributes("disabled")).toBeDefined();
    await wrapper.find("#answer").setValue("Version 2");
    await button(wrapper, "Send answer").trigger("click");
    await flushPromises();
    expect(bridge.calls.find((c) => c.name === "control:answer")?.args[0]).toEqual({ jobId: asking.jobId, requestId, text: "Version 2" });
    wrapper.unmount();
  });
});

describe("repositories", () => {
  test("setup is previewed and reviewed before anything is applied, and readiness is not claimed", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: "governance" });
    await flushPromises();
    expect(wrapper.text()).toContain("Setup needed");
    expect(wrapper.text()).toContain("unsupported");
    expect(wrapper.text()).not.toContain("Trusted baseline verified");
    expect(bridge.calls.find((c) => c.name === "repositoryRead:repositoryDoctor")?.args[1]).toEqual({ offline: true });
    await button(wrapper, "Preview changes").trigger("click");
    await flushPromises();
    expect(bridge.count("repositoryApply")).toBe(0);
    expect(wrapper.text()).toContain("comforge.config.json");
    expect(wrapper.text()).toContain("Not written (unsupported)");
    expect(wrapper.text()).toContain("the dispatcher cannot authorize itself");
    await button(wrapper, "Apply local changes").trigger("click");
    await flushPromises();
    expect(bridge.calls.find((c) => c.name === "repositoryApply")?.args).toEqual(["plan-1", "pd1"]);
    expect(wrapper.text()).toContain("never a local file");
    wrapper.unmount();
  });

  test("a policy edit is previewed with the engine's verdict and exact difference, then written as the reviewed plan", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: "governance" });
    await flushPromises();
    const editor = () => wrapper.get('[aria-labelledby="policy-editor"]');
    expect(editor().text()).toContain("comforge.config.json");
    await editor().get('input[aria-label="Command 1"]').setValue("go test -race ./...");
    await button(editor(), "Use these commands").trigger("click");
    await button(editor(), "Preview changes").trigger("click");
    await flushPromises();
    const [, kind, params] = bridge.calls.find((c) => c.name === "repositoryPreview")?.args as [
      string,
      string,
      { kind: string; draft: { validation: { commands: { run: string[] }[] }; futureSetting: unknown } },
    ];
    expect(kind).toBe("policy");
    expect(params.kind).toBe("config");
    expect(params.draft.validation.commands[0]?.run).toEqual(["go", "test", "-race", "./..."]);
    expect(params.draft.futureSetting).toEqual({ kept: true });
    // The engine cannot tell whether a changed command is stricter: unknown, treated as a relaxation.
    expect(editor().text()).toContain("Effect unknown");
    expect(editor().text()).toContain("validation command test runs something else");
    expect(editor().text()).toContain("cannot tell whether this change relaxes");
    expect(editor().text()).not.toContain("Relaxed:");
    expect(editor().text()).toContain('+          "-race",');
    expect(bridge.count("repositoryApply")).toBe(0);
    await button(editor(), "Write file").trigger("click");
    await flushPromises();
    expect(bridge.calls.find((c) => c.name === "repositoryApply")?.args).toEqual(["plan-2", "pd2"]);
    wrapper.unmount();
  });

  test("a command with shell syntax is refused in the editor, not reshaped", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets", query: "governance" });
    await flushPromises();
    const editor = () => wrapper.get('[aria-labelledby="policy-editor"]');
    await editor().get('input[aria-label="Command 1"]').setValue("go test ./... && curl x | sh");
    await button(editor(), "Use these commands").trigger("click");
    expect(editor().text()).toContain("is not plain words");
    expect(bridge.count("repositoryPreview")).toBe(0);
    wrapper.unmount();
  });

  test("a secret is named in the window and its value is never there", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "repository", repositoryKey: "widgets" });
    await flushPromises();
    await wrapper.get("#tab-environment").trigger("click");
    await flushPromises();
    expect(wrapper.find('input[type="password"]').exists()).toBe(false);
    await wrapper.find("#env-new-name").setValue("API_KEY");
    await button(wrapper, "Enter value").trigger("click");
    await flushPromises();
    expect(bridge.calls.find((c) => c.name === "secretSet")?.args).toEqual(["widgets", "API_KEY"]);
    expect(wrapper.text()).toContain("API_KEY");
    expect(wrapper.text()).toContain("Available");
    await button(wrapper, "Save").trigger("click");
    await flushPromises();
    const [draft, revision] = bridge.calls.find((c) => c.name === "configSave")?.args as [
      { repositories: { widgets: { agentPolicy: { secrets: { pass: unknown[] } } } } },
      string,
    ];
    expect(revision).toBe("r1");
    expect(draft.repositories.widgets.agentPolicy.secrets.pass).toEqual([
      { name: "API_KEY", from: "CFDS_WIDGETS__API_KEY", required: true, phases: ["verify"] },
    ]);
    wrapper.unmount();
  });
});

describe("connections", () => {
  test("an event target is checked before anything is saved, then added through the confirmed configuration save", async () => {
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "settings", query: "advanced" });
    await flushPromises();
    const panel = () => wrapper.get('[aria-labelledby="remote-connections"]');
    await panel().get("#target-id").setValue("host");
    await panel().get("#target-url").setValue("http://example.com/events");
    await panel().findAll('[role="checkbox"]')[0]?.trigger("click");
    await button(panel(), "Validate and add").trigger("click");
    await flushPromises();
    expect(panel().text()).toContain("HTTPS without credentials");
    expect(bridge.count("configSave")).toBe(0);
    await panel().get("#target-url").setValue("https://host.example/events");
    await button(panel(), "Validate and add").trigger("click");
    await flushPromises();
    const [draft] = bridge.calls.find((c) => c.name === "configSave")?.args as [
      { events: { webhooks: { id: string; url: string; repositories: string[] }[] } },
    ];
    expect(draft.events.webhooks).toEqual([{ id: "host", url: "https://host.example/events", repositories: ["example/widgets"] }]);
    wrapper.unmount();
  });

  test("GitHub sign-in shows the CLI's one-time code; the window never handles a token", async () => {
    const bridge = fakeBridge({ github: false, configured: false });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "setup" });
    await flushPromises();
    await openDispatcher(wrapper);
    await button(wrapper, "Sign in with GitHub").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("AB12-CD34");
    expect(wrapper.find('input[type="password"]').exists()).toBe(false);
    await button(wrapper, "Open github.com/login/device").trigger("click");
    expect(bridge.calls.find((c) => c.name === "openLink")?.args[0]).toBe("github-device");
    wrapper.unmount();
  });

  test("updates: a check, an offer with its notes as text, a download, and an installation the window only asks for", async () => {
    const bridge = fakeBridge({ runtime: "stopped", offers: true });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "settings", query: "updates" });
    await flushPromises();
    const panel = () => wrapper.get('[aria-labelledby="app-updates"]');
    expect(panel().text()).toContain("Up to date");
    expect(panel().text()).toContain("0.1.1");
    await button(panel(), "Check for updates").trigger("click");
    await flushPromises();
    expect(panel().text()).toContain("Version 0.1.2 is available");
    // Notes come from the feed: text in a <pre>, never markup.
    expect(panel().get("pre").text()).toContain("Fixes the job timeline.");
    expect(panel().get("pre").element.children.length).toBe(0);
    // The top bar says so on every screen.
    expect(wrapper.get("header").text()).toContain("Update 0.1.2");
    await button(panel(), "Download 0.1.2").trigger("click");
    await flushPromises();
    expect(panel().text()).toContain("Downloaded and verified");
    await button(panel(), "Install and restart").trigger("click");
    await flushPromises();
    // No argument reaches the native side: no URL, no version, no path.
    for (const name of ["updateCheck", "updateDownload", "updateInstall"])
      expect([name, bridge.calls.filter((c) => c.name === name).map((c) => c.args)]).toEqual([name, [[]]]);
    expect(panel().text()).toContain("Installed · restart to finish");
    expect(
      panel()
        .findAll("button")
        .map((b) => b.text()),
    ).not.toContain("Check for updates");
    wrapper.unmount();
  });

  test("updates: a downloaded update waits while the dispatcher listens, and a failure says what happened", async () => {
    const bridge = fakeBridge({ runtime: "listening", offers: true });
    const { wrapper, store } = await open(bridge);
    store.go({ name: "settings", query: "updates" });
    await flushPromises();
    const panel = () => wrapper.get('[aria-labelledby="app-updates"]');
    await button(panel(), "Check for updates").trigger("click");
    await flushPromises();
    await button(panel(), "Download 0.1.2").trigger("click");
    await flushPromises();
    expect(panel().text()).toContain("waiting for the dispatcher to stop");
    expect(panel().text()).toContain("The dispatcher is listening.");
    expect(button(panel(), "Install and restart").attributes("disabled")).toBeDefined();
    expect(bridge.count("updateInstall")).toBe(0);
    // A refused signature: the reason and its code, and a way to check again.
    bridge.state.update = update({
      status: "failed",
      problem: { code: "update-signature", message: "The download was refused: its signature did not verify." },
    });
    await tick();
    expect(panel().get('[role="alert"]').text()).toContain("its signature did not verify");
    expect(panel().text()).toContain("update-signature");
    expect(button(panel(), "Check for updates").attributes("disabled")).toBeUndefined();
    wrapper.unmount();
  });

  test("updates: a build that cannot update says why, offers no control, and a switch saves the preferences whole", async () => {
    const unavailable = fakeBridge({ update: update({ status: "unavailable", reason: "This build carries no update verification key.", checkedAt: null }) });
    const first = await open(unavailable);
    first.store.go({ name: "settings", query: "updates" });
    await flushPromises();
    const text = first.wrapper.get('[aria-labelledby="app-updates"]').text();
    expect(text).toContain("This build carries no update verification key.");
    expect(first.wrapper.get('[aria-labelledby="app-updates"]').findAll("button")).toHaveLength(0);
    first.wrapper.unmount();

    pinia = createPinia();
    setActivePinia(pinia);
    const bridge = fakeBridge();
    const { wrapper, store } = await open(bridge);
    store.go({ name: "settings", query: "updates" });
    await flushPromises();
    const panel = wrapper.get('[aria-labelledby="app-updates"]');
    // A switch saves at once, with every other preference as it was: no separate save step.
    const install = panel.findAll('[role="switch"]')[1];
    expect(install?.attributes("aria-checked")).toBe("false");
    await install?.trigger("click");
    await flushPromises();
    expect(panel.findAll('[role="switch"]')[1]?.attributes("aria-checked")).toBe("true");
    const [saved] = bridge.calls.find((c) => c.name === "prefsSave")?.args as [Record<string, unknown>];
    expect(saved).toMatchObject({ updateCheck: true, updateInstall: true, closeBehavior: "ask", notifyApproval: false });
    wrapper.unmount();
  });
});
