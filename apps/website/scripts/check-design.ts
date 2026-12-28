/**
 * `bun scripts/check-design.ts` — the mechanical part of docs/contributing/website-frontend.md:
 *
 * - motion-token: a transition or animation duration in app/ uses a --motion-* token; a literal
 *   duration is allowed only on a line marked `motion-exception:` with its reason;
 * - reduced-motion-pair: a file that declares an `animation:` also has a prefers-reduced-motion
 *   rule for it (the adjacent disable);
 * - timers: setInterval and requestAnimationFrame are not used; setTimeout only where the file
 *   also clears it (clearTimeout), so no timer outlives its owner. One file has a frame clock,
 *   FRAME_OWNER, for the one finite movement of the homepage's scene, and cancels it;
 * - orphan-rule: every class defined in main.css is used somewhere in app/;
 * - palette: colours come from the semantic tokens in main.css (primary, neutral surfaces,
 *   success/error/warning/info) or the neutral slate scale; no raw hex colour in a component and no
 *   other Tailwind colour family, so a palette decision has one owner;
 * - no-react: the site depends on no React or JSX runtime;
 * - no-loop: nothing animates forever (`infinite`, or an iteration count above one); a loop needs
 *   a line marked `motion-exception:`;
 * - icon-owner: a capability's glyph (`CAPABILITY_ICONS` in app/utils/capabilities.ts) is named
 *   only there, so one glyph keeps one meaning; another use needs `icon-role: <reason>` on its line;
 * - icon-hidden: on the homepage composition (index.vue, MechanismFlow, WorkflowPlayground, OperationGate, DeliveryTrail) every
 *   UIcon is decorative and aria-hidden: a link or heading carries the name;
 * - ambient-scene: the homepage's one ambient scene stays narrow. Only its owner
 *   (AmbientField.vue) uses `--motion-ambient` or declares `ambient-` keyframes, and only the
 *   homepage places it; the owner is aria-hidden and takes no pointer events; each of its
 *   animations runs once, on `--motion-ambient` or `--motion-slow`; its keyframes change only
 *   opacity and transform; it has its own reduced-motion rule; it has no timer or frame loop; and
 *   it draws with CSS only: no canvas, image, filter, blend mode or random number.
 *
 * - signal: the visual grammar's one accent (`--site-signal`, `--site-code-signal`) means a live
 *   path or a binding and nothing else, so only the grammar's owners use it (SIGNAL_OWNERS), and
 *   every such file also changes weight, a border or a label for the same state (colour is never
 *   the only cue): it names `data-on`, `data-bound`, `data-reached` or `:checked` beside it.
 *
 * - scoped-global: a scoped style never writes `:global(…)` followed by more selector. Vue keeps
 *   only the `:global` part, so `:global(.dark) .x { display: none }` becomes `.dark { display:
 *   none }` and hides the whole page; an ancestor class needs no `:global` (`.dark .x`).
 *
 * Proportionate by design: it reads text, it does not parse CSS. Exit 1 with one line per problem.
 *
 * The desktop application's window imports this stylesheet and runs the same rules over its own
 * sources (apps/desktop/ui/test/design.test.ts), with its two differences passed as options: the
 * files that own a refresh timer (`timerOwners`, each must clear what it sets) and the files that
 * own the signal accent (`signalOwners`). The defaults are this site's.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface SourceFile {
  path: string;
  text: string;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

export function loadSources(root = SITE): SourceFile[] {
  return files(path.join(root, "app"))
    .filter((f) => /\.(vue|ts|css)$/.test(f))
    .map((f) => ({ path: path.relative(root, f), text: readFileSync(f, "utf8") }));
}

const LITERAL_DURATION =
  /\b(?:transition(?:-duration)?|animation(?:-duration)?)\s*:[^;{}]*\b\d+(?:\.\d+)?m?s\b/;
const TAILWIND_DURATION = /\bduration-\d+\b/;

export interface DesignOptions {
  /** Files that may run an interval timer (a data refresh, never motion); each must clear it. */
  timerOwners?: readonly string[];
  /** The visual grammar's owners, which may use the signal accent (default: this site's). */
  signalOwners?: readonly string[];
}

export function checkDesign(
  sources: SourceFile[],
  pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> },
  options: DesignOptions = {},
): string[] {
  const timerOwners = options.timerOwners ?? [];
  const problems: string[] = [];
  const css = sources.find((s) => s.path.endsWith("assets/css/main.css"));
  const others = sources.filter((s) => s !== css);

  for (const f of sources) {
    f.text.split("\n").forEach((line, i) => {
      if (line.includes("motion-exception:")) return;
      const isTokenDefinition = /--motion-[a-z-]+\s*:/.test(line);
      // A keyframe loop duration such as `1.1s linear infinite` must carry a motion-exception.
      if (
        !isTokenDefinition &&
        (LITERAL_DURATION.test(line) || TAILWIND_DURATION.test(line)) &&
        !line.includes("0.01ms")
      )
        problems.push(
          `motion-token: ${f.path}:${i + 1} uses a literal duration; use var(--motion-*) or mark motion-exception: <reason>`,
        );
    });
    if (/\banimation\s*:/.test(f.text) && !f.text.includes("prefers-reduced-motion"))
      problems.push(
        `reduced-motion-pair: ${f.path} animates without an adjacent prefers-reduced-motion rule`,
      );
    if (timerOwners.includes(f.path)) {
      if (/\brequestAnimationFrame\s*\(/.test(f.text))
        problems.push(
          `timers: ${f.path} uses requestAnimationFrame; a timer owner refreshes data, it does not animate`,
        );
      if (/\bsetInterval\s*\(/.test(f.text) && !/\bclearInterval\s*\(/.test(f.text))
        problems.push(`timers: ${f.path} sets an interval it never clears`);
    } else if (f.path === FRAME_OWNER) {
      if (!/\bcancelAnimationFrame\s*\(/.test(f.text) || /\bsetInterval\s*\(/.test(f.text))
        problems.push(`timers: ${f.path} schedules frames that it never cancels, or an interval`);
    } else if (/\bsetInterval\s*\(|\brequestAnimationFrame\s*\(/.test(f.text))
      problems.push(
        `timers: ${f.path} uses setInterval or requestAnimationFrame; schedule with a cleared setTimeout`,
      );
    if (/\bsetTimeout\s*\(/.test(f.text) && !/\bclearTimeout\s*\(/.test(f.text))
      problems.push(`timers: ${f.path} sets a timeout it never clears`);
  }

  const OTHER_FAMILY =
    /\b(?:bg|text|border|fill|stroke|from|via|to|ring|outline|decoration|accent|caret|divide|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|gray|zinc|neutral|stone|ember|graphite)-\d{2,3}\b/;
  for (const f of others) {
    f.text.split("\n").forEach((line, i) => {
      if (
        /#[0-9a-fA-F]{3,8}\b/.test(line) &&
        !/\bhref=|url\(|#[a-z-]+\b["'`]/.test(line) &&
        /(?:color|fill|stroke|background|border)[^;]*#[0-9a-fA-F]{3,8}\b|["'`]#[0-9a-fA-F]{6}["'`]/.test(
          line,
        )
      )
        problems.push(
          `palette: ${f.path}:${i + 1} uses a raw hex colour; use a semantic token from main.css`,
        );
      if (OTHER_FAMILY.test(line))
        problems.push(
          `palette: ${f.path}:${i + 1} uses a colour family outside the palette; use a semantic token or slate`,
        );
    });
  }

  if (css) {
    const defined = new Set(
      [...css.text.matchAll(/(?:^|[\s,}])\.([a-z][a-z0-9-]*)(?=[\s,{:.>[])/gm)].map(
        (m) => m[1] as string,
      ),
    );
    const used = others.map((s) => s.text).join("\n");
    for (const cls of defined) {
      const ownedByTransition =
        /^(state|reveal)-/.test(cls) &&
        (cls.startsWith("state-") ? /name="state"/.test(used) : /useReveal\(/.test(used));
      if (!ownedByTransition && !used.includes(cls))
        problems.push(`orphan-rule: .${cls} in main.css has no consumer in app/`);
    }
  }

  for (const f of sources)
    f.text.split("\n").forEach((line, i) => {
      if (line.includes("motion-exception:")) return;
      if (
        /\binfinite\b/.test(line) ||
        /animation-iteration-count\s*:\s*(?:[2-9]|\d{2,})/.test(line)
      )
        problems.push(
          `no-loop: ${f.path}:${i + 1} animates more than once; motion is finite unless the user starts it (mark motion-exception: <reason>)`,
        );
    });
  for (const f of sources.filter((s) => s.path.endsWith(".vue")))
    f.text.split("\n").forEach((line, i) => {
      if (/:global\([^)]*\)\s*[^\s,{]/.test(line))
        problems.push(
          `scoped-global: ${f.path}:${i + 1} continues a selector after :global(…); Vue drops the rest (write the ancestor class without :global)`,
        );
    });
  problems.push(...checkAmbient(sources));
  problems.push(...checkSignal(sources, options.signalOwners));
  problems.push(...checkIcons(sources));

  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  for (const name of Object.keys(deps))
    if (/^(react|react-dom|preact|@types\/react)$/.test(name) || name.includes("kern"))
      problems.push(`no-react: ${name} is a dependency`);
  return problems;
}

/** The files that draw the visual grammar's live paths and bindings (website-frontend.md#visual-grammar). */
export const SIGNAL_OWNERS = [
  "app/assets/css/main.css",
  "app/components/ClientPaths.vue",
  "app/components/AgentRelay.vue",
  "app/components/AgentSetup.vue",
  "app/components/WorkflowPlayground.vue",
];
/** The signal accent keeps one meaning: a live path or a binding, always with a non-colour cue. */
export function checkSignal(
  sources: SourceFile[],
  owners: readonly string[] = SIGNAL_OWNERS,
): string[] {
  const problems: string[] = [];
  for (const f of sources) {
    if (!/--site(?:-code)?-signal\b/.test(f.text)) continue;
    if (!owners.includes(f.path)) {
      problems.push(
        `signal: ${f.path} uses the signal accent; only the visual grammar's owners may (a live path or a binding)`,
      );
      continue;
    }
    if (f.path.endsWith(".vue") && !/data-on|data-bound|data-reached|:checked/.test(f.text))
      problems.push(
        `signal: ${f.path} colours a state with the signal but names no state (data-on, data-bound, data-reached, :checked) that also changes weight, border or label`,
      );
  }
  return problems;
}

export const ICON_REGISTRY = "app/utils/capabilities.ts";
const ICON_HIDDEN_FILES = [
  "app/pages/index.vue",
  "app/components/MechanismFlow.vue",
  "app/components/WorkflowPlayground.vue",
  "app/components/OperationGate.vue",
  "app/components/DeliveryTrail.vue",
];

/** The icon grammar (docs/contributing/website-frontend.md#icons). */
export function checkIcons(sources: SourceFile[]): string[] {
  const problems: string[] = [];
  const registry = sources.find((f) => f.path === ICON_REGISTRY);
  const glyphs = registry
    ? [
        ...registry.text.matchAll(/^\s+["']?[A-Za-z0-9_]+["']?:\s*"i-lucide-([a-z0-9-]+)",?$/gm),
      ].map((m) => m[1] as string)
    : [];
  // The site (it has pages) must have the registry; a fragment checked on its own need not.
  if (glyphs.length === 0 && sources.some((f) => f.path.startsWith("app/pages/")))
    problems.push(`icon-registry: ${ICON_REGISTRY} is missing or names no glyph`);
  for (const f of sources) {
    if (f.path === ICON_REGISTRY) continue;
    f.text.split("\n").forEach((line, i) => {
      if (/icon-role:\s*[A-Za-z]/.test(line)) return;
      // i-lucide-name, i-lucide:name or lucide:name, in any attribute or string.
      for (const g of glyphs)
        if (new RegExp(`(?<![\\w-])(?:i-lucide[-:]|lucide:)${g}(?![\\w-])`).test(line))
          problems.push(
            `icon-owner: ${f.path}:${i + 1} names the capability glyph i-lucide-${g}; use CAPABILITY_ICONS, or mark icon-role: <reason> for a control`,
          );
    });
  }
  for (const f of sources) {
    if (!ICON_HIDDEN_FILES.includes(f.path)) continue;
    // A tag up to its closing >, skipping any > inside a quoted attribute value.
    for (const m of f.text.matchAll(/<UIcon\b(?:[^>"']|"[^"]*"|'[^']*')*>/g))
      if (!/(^|\s):?aria-hidden="true"/.test(m[0]))
        problems.push(`icon-hidden: ${f.path} has a UIcon without aria-hidden="true": ${m[0]}`);
  }
  return problems;
}

/** The one file that may use requestAnimationFrame (#227, R4). */
export const FRAME_OWNER = "app/composables/useOneMovement.ts";
export const AMBIENT_OWNER = "app/components/AmbientField.vue";
export const AMBIENT_PAGE = "app/pages/index.vue";

/** The narrow ambient-scene exception (docs/contributing/website-frontend.md#ambient-scene). */
export function checkAmbient(sources: SourceFile[]): string[] {
  const problems: string[] = [];
  for (const f of sources) {
    if (f.path === AMBIENT_OWNER || f.path.endsWith("assets/css/main.css")) continue;
    if (f.text.includes("--motion-ambient"))
      problems.push(
        `ambient-scene: ${f.path} uses --motion-ambient, which only ${AMBIENT_OWNER} may use`,
      );
    if (/@keyframes\s+ambient-/.test(f.text))
      problems.push(
        `ambient-scene: ${f.path} declares ambient keyframes; a second ambient scene needs an owner decision`,
      );
    if (f.path !== AMBIENT_PAGE && /<AmbientField\b/.test(f.text))
      problems.push(`ambient-scene: ${f.path} places AmbientField; only ${AMBIENT_PAGE} may`);
  }
  const owner = sources.find((f) => f.path === AMBIENT_OWNER);
  if (!owner) return problems;
  const t = owner.text;
  if (!/aria-hidden="true"/.test(t))
    problems.push(`ambient-scene: ${AMBIENT_OWNER} is not aria-hidden`);
  if (!/pointer-events-none/.test(t))
    problems.push(`ambient-scene: ${AMBIENT_OWNER} must not take pointer events`);
  if (/\bsetTimeout\s*\(|\bsetInterval\s*\(|\brequestAnimationFrame\s*\(/.test(t))
    problems.push(
      `ambient-scene: ${AMBIENT_OWNER} schedules timers or frames; its motion is CSS only`,
    );
  if (!/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(t))
    problems.push(`ambient-scene: ${AMBIENT_OWNER} has no reduced-motion rule of its own`);
  for (const [pattern, what] of [
    [/<canvas\b|getContext\s*\(|webgl/i, "canvas or WebGL"],
    [/<img\b|<picture\b|url\(/, "an image"],
    [/(?:^|[\s;{-])filter\s*:/m, "a filter"],
    [/mix-blend-mode/, "a blend mode"],
    [/Math\.random\s*\(/, "a random number (the server and the client would disagree)"],
  ] as const)
    if (pattern.test(t))
      problems.push(
        `ambient-scene: ${AMBIENT_OWNER} uses ${what}; it draws with CSS gradients only`,
      );
  // Vue drops what follows a :global() part of a scoped selector, which would move the hero itself.
  for (let at = t.indexOf(":global("); at !== -1; at = t.indexOf(":global(", at + 1)) {
    let depth = 0;
    let end = at + ":global".length;
    for (; end < t.length; end++) {
      if (t[end] === "(") depth++;
      else if (t[end] === ")" && --depth === 0) break;
    }
    const rest = t.slice(end + 1).trimStart();
    if (!rest.startsWith("{") && !rest.startsWith(","))
      problems.push(
        `ambient-scene: "${rest.split("{")[0]?.trim()}" follows a :global() part; put the whole selector inside :global()`,
      );
  }
  for (const m of t.matchAll(/\banimation\s*:\s*([^;]+);/g)) {
    const decl = m[1] as string;
    if (decl.trim() === "none" || decl.includes("none !important")) continue;
    if (!/var\(--motion-(ambient|slow)\)/.test(decl) || !/\s1\s/.test(` ${decl} `))
      problems.push(
        `ambient-scene: "${decl.trim()}" must run once (iteration count 1) on --motion-ambient or --motion-slow`,
      );
  }
  for (const k of t.matchAll(/@keyframes\s+[\w-]+\s*\{([\s\S]*?)\n\}/g))
    for (const prop of (k[1] as string).matchAll(/([a-z-]+)\s*:/g))
      if (!["opacity", "transform"].includes(prop[1] as string))
        problems.push(
          `ambient-scene: keyframes change "${prop[1]}"; only opacity and transform may move`,
        );
  return problems;
}

if (import.meta.main) {
  const pkg = JSON.parse(readFileSync(path.join(SITE, "package.json"), "utf8"));
  const problems = checkDesign(loadSources(), pkg);
  for (const p of problems) console.error(`check-design: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(
    "check-design passed: motion tokens, reduced-motion pairs, timers, no loops, the ambient scene, the signal accent, the icon grammar, no orphan global rules, no React, no selector after :global",
  );
}
