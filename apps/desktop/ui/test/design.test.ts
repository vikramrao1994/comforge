/**
 * The window's design rules (docs/contributing/desktop-frontend.md). The website's checker runs over
 * the window's own sources (the same rules: motion tokens only, reduced-motion pairs, no loops, the
 * palette, the signal's owners, no selector after :global), with the window's two differences as
 * options: the three files that own a data refresh interval, and the one rule that colours the
 * current lifecycle stage with the signal. Then what is the window's own: no keyframes at all,
 * every transition it names is defined, and the person's "reduce motion" collapses every token.
 */
import { describe, expect, test } from "vitest";
import { checkDesign, type SourceFile } from "../../../website/scripts/check-design.ts";
import pkg from "../../package.json";

// The window's sources as text, through the bundler (the window may import nothing from Node).
const raw = import.meta.glob(["../**/*.{vue,ts,css}", "!./**"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sources: SourceFile[] = Object.entries(raw).map(([file, text]) => ({ path: `ui/${file.replace(/^\.\.\//, "")}`, text }));
// The website's stylesheet the window imports, read the same way (no static import of CSS text).
const MAIN_CSS =
  Object.values(import.meta.glob("../../../website/app/assets/css/main.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0] ??
  "";
const text = (p: string) => sources.find((s) => s.path === p)?.text ?? "";

/** Each refreshes data (the queue, a sign-in, an update's progress) and clears its interval. */
const TIMER_OWNERS = ["ui/store.ts", "ui/feedback.ts", "ui/views/SetupView.vue", "ui/views/settings/AppUpdates.vue"];
/** The current lifecycle stage is the one live path: the signal, with weight and the word "now". */
const SIGNAL_OWNERS = ["ui/styles.css"];

describe("the window's design", () => {
  test("passes the website's rules, with the window's timer and signal owners", () => {
    expect(sources.length).toBeGreaterThan(20);
    expect(checkDesign(sources, pkg, { timerOwners: TIMER_OWNERS, signalOwners: SIGNAL_OWNERS })).toEqual([]);
  });

  test("the rules bite here too: a literal duration, a loop, a raw colour or a stray timer is refused", () => {
    const one = (p: string, t: string) => checkDesign([{ path: p, text: t }], {}, { timerOwners: TIMER_OWNERS, signalOwners: SIGNAL_OWNERS });
    expect(one("ui/x.css", ".a { transition: opacity 200ms; }")[0]).toMatch(/^motion-token/);
    expect(one("ui/x.css", ".a { animation: pulse var(--motion-base) infinite; } @media (prefers-reduced-motion: reduce) {}")[0]).toMatch(/^no-loop/);
    expect(one("ui/x.vue", ".a { color: #ff0000; }")[0]).toMatch(/^palette/);
    expect(one("ui/x.vue", "setInterval(f, 1)")[0]).toMatch(/^timers/);
    expect(one("ui/x.vue", ".a { border-color: var(--site-signal); }")[0]).toMatch(/^signal/);
  });

  test("the signal is paired with a heavier weight and a word for the same state", () => {
    const css = text("ui/styles.css");
    expect(css).toMatch(
      /\.lane-item\[data-state="current"\] \.lane-node, \.lane-item\[data-state="busy"\] \.lane-node \{ border-left-color: var\(--site-signal\)/,
    );
    expect(css).toMatch(/\.lane-name \{[^}]*font-weight: 600/);
    expect(text("ui/components/ExecutionMap.vue")).toMatch(/where the job is/);
  });

  test("nothing in the window declares keyframes or an animation: its motion is transitions on the tokens", () => {
    for (const s of sources) {
      expect([s.path, /@keyframes/.test(s.text)]).toEqual([s.path, false]);
      expect([s.path, /\banimation\s*:(?!\s*none)/.test(s.text)]).toEqual([s.path, false]);
      // No template asks for a looping utility; the stylesheet may name one only to stop it.
      if (!s.path.endsWith(".css")) expect([s.path, /\banimate-(pulse|spin|bounce|ping)\b|USkeleton/.test(s.text)]).toEqual([s.path, false]);
    }
  });

  test("every transition the window names is defined, by the website (state) or the window (view, list, panel, arrive, step, handoff)", () => {
    const css = `${MAIN_CSS}\n${text("ui/styles.css")}`;
    const names = new Set(sources.flatMap((s) => [...s.text.matchAll(/<Transition(?:Group)?\b[^>]*\bname="([a-z-]+)"/g)].map((m) => m[1] as string)));
    expect([...names].sort()).toEqual(["arrive", "handoff", "list", "panel", "state", "step", "view"]);
    for (const name of names) expect([name, css.includes(`.${name}-enter-active`)]).toEqual([name, true]);
  });

  test("the person's reduce-motion choice collapses every motion token the window uses", () => {
    const used = new Set(sources.flatMap((s) => [...s.text.matchAll(/var\((--motion-[a-z-]+)\)/g)].map((m) => m[1] as string)));
    const collapse = /:root\[data-motion="reduce"\] \{([^}]*)\}/.exec(text("ui/styles.css"))?.[1] ?? "";
    for (const token of used) if (!token.startsWith("--motion-ease")) expect([token, collapse.includes(`${token}: 0.01ms`)]).toEqual([token, true]);
    // The system preference collapses them too, once, in the website's stylesheet.
    expect(MAIN_CSS).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*:root \{ --motion-fast: 0\.01ms; --motion-base: 0\.01ms; --motion-slow: 0\.01ms/);
  });

  test("the motion vocabulary is the website's: the window defines no timing or curve of its own", () => {
    for (const s of sources) expect([s.path, /--motion-[a-z-]+\s*:(?!\s*0\.01ms)/.test(s.text)]).toEqual([s.path, false]);
    expect(MAIN_CSS).toMatch(/--motion-press: 100ms/);
    expect(MAIN_CSS).toMatch(/--motion-fast: 160ms/);
    expect(MAIN_CSS).toMatch(/--motion-base: 240ms/);
    expect(MAIN_CSS).toMatch(/--motion-slow: 520ms/);
    expect(MAIN_CSS).toMatch(/--motion-ease-standard: cubic-bezier\(0\.4, 0, 0\.2, 1\)/);
    expect(MAIN_CSS).toMatch(/--motion-ease-entrance: cubic-bezier\(0\.16, 1, 0\.3, 1\)/);
  });

  test("only opacity, transform and colour change over time: no shadow, no size, no place, nothing kept ready (#223, R2)", () => {
    const allowed = ["opacity", "transform", "color", "background-color", "border-color", "stroke", "none"];
    for (const s of sources.filter((x) => /\.(css|vue)$/.test(x.path))) {
      for (const [, value] of s.text.matchAll(/(?<![-\w])transition\s*:\s*([^;}]+)/g))
        for (const part of (value as string).split(/,(?![^(]*\))/))
          expect([s.path, allowed.includes(part.trim().split(/\s/)[0] as string), part.trim()]).toEqual([s.path, true, part.trim()]);
      expect([s.path, /will-change|transition-all/.test(s.text)]).toEqual([s.path, false]);
    }
  });

  test("the quiet time silences what a record drives, by name, and never the whole window", () => {
    const css = sources.find((s) => s.path === "ui/styles.css")?.text ?? "";
    const rules = css.split("\n").filter((line) => line.includes(":root[data-quiet]"));
    expect(rules.length).toBeGreaterThan(0);
    // A universal rule turned off a press's and a hover's own feedback until the next record changed.
    for (const rule of rules) expect(/\[data-quiet\]\s+\*|\[class\*=/.test(rule)).toBe(false);
    for (const name of ["list", "state", "panel", "arrive", "handoff"]) expect(rules.join("\n")).toContain(`.${name}-enter-active`);
  });

  test("no transition of the window makes a new state wait for the old one, or a row travel (#223, R2)", () => {
    for (const s of sources) expect([s.path, /mode="(out-in|in-out)"|-move\s*[,{]/.test(s.text)]).toEqual([s.path, false]);
  });

  test("the content security policy is exactly this, in the package and in the preview (issue #208 added media-src blob:, nothing else)", () => {
    const policy = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src blob:; font-src 'self';";
    const packaged =
      Object.values(import.meta.glob("../../src-tauri/tauri.conf.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0] ?? "";
    const preview = Object.values(import.meta.glob("../../preview.html", { query: "?raw", import: "default", eager: true }) as Record<string, string>)[0] ?? "";
    expect(packaged).toContain(
      `"${policy} connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"`,
    );
    expect(preview).toContain(`"${policy} object-src 'none'; base-uri 'none'; form-action 'none'"`);
  });
});
