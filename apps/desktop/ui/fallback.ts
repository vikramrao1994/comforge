/**
 * What the window shows when it cannot draw itself (issue #214). Plain elements, no component and
 * no store: nothing that just failed is needed to say so. Reloading or trying again only reads:
 * the dispatcher, its jobs and every control already sent are the native side's and are untouched.
 */
import { health } from "./health.ts";

export interface FallbackActions {
  /** Draws the window again from new reads; what the person wrote is kept. */
  again(): void;
  /** Loads the page again, on the overview. */
  reload(): void;
  /** The native redacted export; asks where to write it. */
  exportDiagnostics(): Promise<unknown>;
}

const element = (tag: string, text = "", attributes: Record<string, string> = {}) => {
  const e = document.createElement(tag);
  e.textContent = text;
  for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
  return e;
};

/** The details a person can read and copy: health.ts's allowlisted facts and the version. */
export const details = (version: string) =>
  JSON.stringify({ version, at: new Date().toISOString(), ...health() }, null, 2);

export function showFallback(root: HTMLElement, version: string, actions: FallbackActions) {
  const text = details(version);
  const said = element("p", "", { role: "status", class: "muted" });
  const button = (label: string, secondary: boolean, run: () => void | Promise<void>) => {
    const b = element("button", label, {
      type: "button",
      class: secondary ? "chip chip-secondary" : "chip chip-primary",
    });
    b.addEventListener("click", () => void run());
    return b;
  };
  const heading = element("h1", "Studio could not draw this window", { tabindex: "-1" });
  const bar = element("div", "", { class: "bar" });
  bar.append(
    button("Try again", false, actions.again),
    button("Reload interface", true, actions.reload),
    button("Copy details", true, async () => {
      try {
        await navigator.clipboard.writeText(text);
        said.textContent = "Copied.";
      } catch {
        said.textContent = "Not copied: open Error details and select the text.";
      }
    }),
    button("Export diagnostics", true, async () => {
      try {
        await actions.exportDiagnostics();
        said.textContent = "Written to the file you chose.";
      } catch {
        said.textContent = "Nothing was exported.";
      }
    }),
  );
  const more = element("details");
  more.append(element("summary", "Error details"), element("pre", text));
  const page = element("main", "", { class: "window-fallback", "data-window-fallback": "" });
  page.append(
    heading,
    element(
      "p",
      "Only this window failed. The dispatcher and its jobs keep their state, and nothing you sent is sent again.",
      { role: "alert" },
    ),
    bar,
    said,
    more,
  );
  root.replaceChildren(page);
  heading.focus();
}
