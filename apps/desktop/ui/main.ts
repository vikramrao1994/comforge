// First: it listens for what fails while the rest loads.
import "./health.ts";
import { invoke } from "@tauri-apps/api/core";
import manifest from "../package.json";
import { nativeBridge } from "./bridge.ts";
import { useBridge } from "./store.ts";
import "./styles.css";
import { openWindow } from "./window.ts";

// The only privileged import of the window: `invoke`, wrapped once into the typed bridge.
useBridge(nativeBridge(invoke));
openWindow(document.getElementById("app") as HTMLElement, { version: manifest.version });
