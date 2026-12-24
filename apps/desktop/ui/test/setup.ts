/** The window's tests draw any screen at once: its code is read before the first test. */
import { loadViews } from "../views.ts";

await loadViews();
