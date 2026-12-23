// First: it listens for what fails while the rest loads.
import "./health.ts";
import { Channel, invoke } from "@tauri-apps/api/core";
import manifest from "../package.json";
import { nativeBridge } from "./bridge.ts";
import { useBridge } from "./store.ts";
import "./styles.css";
import { openWindow } from "./window.ts";

// The only privileged import of the window: `invoke` and its way back, wrapped once into the typed
// bridge.
useBridge(nativeBridge(invoke, (listener) => new Channel(listener)));
openWindow(document.getElementById("app") as HTMLElement, { version: manifest.version });
