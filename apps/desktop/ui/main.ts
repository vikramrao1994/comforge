import { invoke } from "@tauri-apps/api/core";
import { createPinia } from "pinia";
import { createApp } from "vue";
import App from "./App.vue";
import { nativeBridge } from "./bridge.ts";
import { useBridge } from "./store.ts";
import "./styles.css";
import ui from "./ui.ts";

// The only privileged import of the window: `invoke`, wrapped once into the typed bridge.
useBridge(nativeBridge(invoke));
createApp(App).use(createPinia()).use(ui).mount("#app");
