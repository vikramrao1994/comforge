/**
 * Issue #206: the native side answers a fixed list of reads (src-tauri/src/engine.rs) and refuses any
 * other name. Readiness, capabilities and the MCP servers were read by the window from 0.1.6 on and
 * never on that list, so each was refused; every window test passed, because the fake answers all.
 * Here each name the window's sources ask for is looked up in the native lists themselves.
 */
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { describe, expect, test } from "vitest";
import App from "../App.vue";
import { useBridge, useDispatcher } from "../store.ts";
import ui from "../ui.ts";
import { fakeBridge, job } from "./fake.ts";

const text = (files: Record<string, unknown>) => Object.values(files as Record<string, string>).join("\n");
const WINDOW = text(import.meta.glob(["../**/*.{ts,vue}", "!./**", "!../preview.ts"], { query: "?raw", import: "default", eager: true }));
const NATIVE = text(import.meta.glob("../../src-tauri/src/{engine.rs,app/repositories.rs,app/controls.rs}", { query: "?raw", import: "default", eager: true }));

/** The first string argument of every call of `name`, across line breaks and type arguments. */
function asked(name: string): string[] {
  const found = new Set<string>();
  for (const at of WINDOW.matchAll(new RegExp(`\\.${name}\\b`, "g"))) {
    let i = (at.index ?? 0) + at[0].length;
    // Past the type argument, if any: its angle brackets may nest.
    if (WINDOW[i] === "<")
      for (let depth = 0; i < WINDOW.length; i += 1) {
        if (WINDOW[i] === "<") depth += 1;
        if (WINDOW[i] === ">" && WINDOW[i - 1] !== "=") depth -= 1;
        if (depth === 0) {
          i += 1;
          break;
        }
      }
    const call = (name === "repositoryRead" ? /^\(\s*[^,()]+,\s*"([A-Za-z]+)"/ : /^\(\s*"([A-Za-z]+)"/).exec(WINDOW.slice(i, i + 300));
    if (call) found.add(call[1] as string);
  }
  return [...found].sort();
}
const listed = (constant: string) =>
  [...(new RegExp(`const ${constant}: &\\[&str\\] = &\\[([^\\]]*)\\]`).exec(NATIVE)?.[1] ?? "").matchAll(/"([A-Za-z]+)"/g)].map((m) => m[1]);

describe("every read the window makes is one the native side answers", () => {
  test("dispatch reads", () => {
    expect(asked("read")).toEqual(expect.arrayContaining(["capabilities", "configRead", "events", "mcpServers", "policy", "readiness", "status"]));
    expect(asked("read").filter((m) => !listed("READ_METHODS").includes(m))).toEqual([]);
  });
  test("repository reads", () => {
    expect(asked("repositoryRead")).toEqual(expect.arrayContaining(["artifactsList", "policyRead", "repositoryDoctor"]));
    expect(asked("repositoryRead").filter((m) => !listed("READS").includes(m))).toEqual([]);
  });
});

test("an approval says when readiness was not read, and reads it again", async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const bridge = fakeBridge();
  bridge.state.fail["read:readiness"] = { code: "engine-timeout", message: "The engine did not answer in time.", detail: {} };
  useBridge(bridge);
  const wrapper = mount(App, { global: { plugins: [pinia, ui] }, attachTo: document.body });
  await flushPromises();
  useDispatcher().go({ name: "approval", jobId: job().jobId });
  await flushPromises();
  expect(wrapper.text()).toContain("Whether the required checks can run here was not read.");
  expect(wrapper.text()).toContain("The engine did not answer in time.");
  const before = bridge.count("read:readiness");
  bridge.state.fail["read:readiness"] = undefined;
  await wrapper
    .findAll("button")
    .find((b) => b.text() === "Read again")
    ?.trigger("click");
  await flushPromises();
  expect(bridge.count("read:readiness")).toBe(before + 1);
  expect(wrapper.text()).not.toContain("was not read.");
  wrapper.unmount();
});
