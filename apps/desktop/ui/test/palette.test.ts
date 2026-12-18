import { readFileSync } from "node:fs";
import path from "node:path";
import full from "@nuxt/ui/vue-plugin";
import { flushPromises } from "@vue/test-utils";
import { expect, test } from "vitest";
import { createApp, h } from "vue";

test("palette.css is exactly the colour scale Nuxt UI would inject for this theme", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const app = createApp({ render: () => h("div") }).use(full);
  app.mount(host);
  let injected = "";
  for (let i = 0; i < 50 && !injected; i += 1) {
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 20));
    injected = document.getElementById("nuxt-ui-colors")?.textContent ?? "";
  }
  app.unmount();
  const file = readFileSync(path.join(import.meta.dirname, "..", "palette.css"), "utf8");
  const committed = file.slice(file.indexOf("@layer theme")).trim();
  expect(injected.trim()).not.toBe("");
  expect(committed).toBe(injected.trim());
});
